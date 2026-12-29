"""Data-conflicting scenarios: uniqueness, FK RESTRICT, triggers, CheckConstraints, state machine, RBAC."""
from datetime import date, timedelta
from decimal import Decimal
import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from backend.app.models.discount import DiscountRule
from backend.app.models.invoice import Invoice
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription
from backend.app.models.user import User
from backend.app.models.variant import ProductVariant
from backend.app.services.agent_service import chat_with_agent, get_session_for_user
from backend.app.services.agent_tools import tool_validate_discount
from backend.app.services.audit_service import run_audit_scan
from backend.app.schemas.invoice import InvoiceStatusUpdate
from backend.app.schemas.subscription import SubscriptionStatusUpdate
from backend.app.services.invoice_service import update_invoice_status
from backend.app.services.subscription_service import update_subscription_status


def _base_entities(db_session):
    today = date.today()
    u1 = User(email="conflict_u1@test.com", hashed_password="x", full_name="U1", role="customer")
    u2 = User(email="conflict_u2@test.com", hashed_password="x", full_name="U2", role="customer")
    p = Product(name="Conflict Suite", product_type="software", sales_price=Decimal("500.00"), cost_price=Decimal("100.00"))
    db_session.add_all([u1, u2, p])
    db_session.flush()
    pl = Plan(product_id=p.id, name="Conflict Monthly", price=Decimal("500.00"), billing_period="monthly")
    db_session.add(pl)
    db_session.flush()
    sub = Subscription(number="SUB-CONFLICT-1", customer_id=u1.id, plan_id=pl.id, start_date=today, status="active")
    db_session.add(sub)
    db_session.commit()
    return u1, u2, p, pl, sub


def test_conflict_double_billing_unique_period_key(db_session):
    u1, _, _, _, sub = _base_entities(db_session)
    db_session.add(
        Invoice(subscription_id=sub.id, customer_id=u1.id, billing_period_key="2026-12", subtotal=Decimal("100"), tax_amount=Decimal("18"), total=Decimal("118"), status="draft")
    )
    db_session.commit()

    db_session.add(
        Invoice(subscription_id=sub.id, customer_id=u1.id, billing_period_key="2026-12", subtotal=Decimal("100"), tax_amount=Decimal("18"), total=Decimal("118"), status="draft")
    )
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_conflict_unique_email_sku_discount_code(db_session):
    _, _, p, _, _ = _base_entities(db_session)

    # Duplicate email
    db_session.add(User(email="conflict_u1@test.com", hashed_password="x", full_name="Dup", role="customer"))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Duplicate SKU
    db_session.add(ProductVariant(product_id=p.id, sku="DUP-SKU", name="V1", price_delta=Decimal("0")))
    db_session.commit()
    db_session.add(ProductVariant(product_id=p.id, sku="DUP-SKU", name="V2", price_delta=Decimal("10")))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Duplicate discount code
    today = date.today()
    db_session.add(DiscountRule(code="DUPCODE", name="D1", rule_type="percent", discount_value=Decimal("10"), valid_from=today, valid_to=today + timedelta(days=5)))
    db_session.commit()
    db_session.add(DiscountRule(code="DUPCODE", name="D2", rule_type="percent", discount_value=Decimal("15"), valid_from=today, valid_to=today + timedelta(days=5)))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_conflict_fk_restrict_blocks_referenced_delete(db_session):
    _, _, p, pl, _ = _base_entities(db_session)
    with pytest.raises(IntegrityError):
        db_session.delete(p)
        db_session.commit()
    db_session.rollback()

    with pytest.raises(IntegrityError):
        db_session.delete(pl)
        db_session.commit()
    db_session.rollback()


def test_conflict_paid_invoice_update_and_delete_blocked_by_trigger(db_session):
    u1, _, _, _, sub = _base_entities(db_session)
    inv = Invoice(subscription_id=sub.id, customer_id=u1.id, billing_period_key="2026-07", subtotal=Decimal("200"), tax_amount=Decimal("36"), total=Decimal("236"), status="paid")
    db_session.add(inv)
    db_session.commit()

    with pytest.raises(IntegrityError):
        db_session.execute(text("UPDATE invoices SET subtotal = 999 WHERE id = :id"), {"id": inv.id})
        db_session.commit()
    db_session.rollback()

    with pytest.raises(IntegrityError):
        db_session.execute(text("DELETE FROM invoices WHERE id = :id"), {"id": inv.id})
        db_session.commit()
    db_session.rollback()


def test_conflict_invalid_state_transitions_raise_409(db_session):
    u1, _, _, _, sub = _base_entities(db_session)

    # active -> draft is illegal for subscription (409 Conflict)
    with pytest.raises(HTTPException) as exc:
        update_subscription_status(sub.id, SubscriptionStatusUpdate(status="draft"), db_session)
    assert exc.value.status_code == 409

    # paid -> cancelled (409 Conflict) and paid -> draft (400 Bad Request) are illegal for invoice
    inv = Invoice(subscription_id=sub.id, customer_id=u1.id, billing_period_key="2026-06", subtotal=Decimal("100"), tax_amount=Decimal("18"), total=Decimal("118"), status="paid")
    db_session.add(inv)
    db_session.commit()
    with pytest.raises(HTTPException) as exc2:
        update_invoice_status(inv.id, InvoiceStatusUpdate(status="cancelled"), db_session)
    assert exc2.value.status_code == 409
    with pytest.raises(HTTPException) as exc3:
        update_invoice_status(inv.id, InvoiceStatusUpdate(status="draft"), db_session)
    assert exc3.value.status_code == 400


def test_conflict_discount_expired_and_over_limit(db_session):
    today = date.today()
    db_session.add(
        DiscountRule(
            code="EXPIREDX",
            name="Expired",
            rule_type="percent",
            discount_value=Decimal("10"),
            valid_from=today - timedelta(days=30),
            valid_to=today - timedelta(days=1),
            is_active=True,
        )
    )
    db_session.add(
        DiscountRule(
            code="MAXEDX",
            name="Maxed",
            rule_type="percent",
            discount_value=Decimal("10"),
            valid_from=today - timedelta(days=5),
            valid_to=today + timedelta(days=10),
            usage_limit=2,
            times_used=2,
            is_active=True,
        )
    )
    db_session.commit()

    assert tool_validate_discount("EXPIREDX", db_session)["valid"] is False
    assert tool_validate_discount("MAXEDX", db_session)["valid"] is False


def test_conflict_check_constraints_reject_bad_rows(db_session):
    today = date.today()
    # percent > 100
    db_session.add(DiscountRule(code="BADPCT", name="Bad", rule_type="percent", discount_value=Decimal("150"), valid_from=today, valid_to=today + timedelta(days=5)))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # invalid billing_period
    _, _, p, _, _ = _base_entities(db_session)
    db_session.add(Plan(product_id=p.id, name="Bad Period", price=Decimal("10"), billing_period="century"))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_conflict_audit_idempotency_and_cross_user_403(db_session):
    u1, u2, _, _, sub = _base_entities(db_session)
    db_session.add(
        Invoice(
            subscription_id=sub.id,
            customer_id=u1.id,
            billing_period_key="2026-05",
            subtotal=Decimal("100"),
            tax_amount=Decimal("18"),
            total=Decimal("118"),
            due_date=date.today() - timedelta(days=10),
            status="confirmed",
        )
    )
    db_session.commit()

    assert run_audit_scan(db_session)["new_flags_created"] == 1
    assert run_audit_scan(db_session)["new_flags_created"] == 0

    sess = chat_with_agent("List plans", u1, db_session)
    with pytest.raises(HTTPException) as exc:
        get_session_for_user(sess["session_id"], u2, db_session)
    assert exc.value.status_code == 403
