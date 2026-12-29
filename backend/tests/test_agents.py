"""Unit tests for IB Agent (Selling Agent) and Audit Agent (Maker-Checker)."""
from datetime import date, timedelta
from decimal import Decimal
import pytest
from fastapi import HTTPException

from backend.app.models.invoice import Invoice
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription
from backend.app.models.user import User
from backend.app.services.agent_service import chat_with_agent, get_session_for_user
from backend.app.services.audit_service import (
    list_audit_flags,
    run_audit_scan,
    update_audit_flag_status,
)


def _seed_user(db_session, email: str, role: str = "customer") -> User:
    user = User(email=email, hashed_password="x", full_name=email, role=role)
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


def test_ib_agent_chat_persists_session_and_tools(db_session):
    customer = _seed_user(db_session, "agent_cust@test.com", "customer")
    product = Product(name="Cloud Storage", product_type="service", sales_price=Decimal("999.00"), cost_price=Decimal("200.00"))
    db_session.add(product)
    db_session.commit()
    db_session.refresh(product)

    plan = Plan(product_id=product.id, name="Pro Monthly", price=Decimal("999.00"), billing_period="monthly")
    db_session.add(plan)
    db_session.commit()

    result = chat_with_agent("List plans", customer, db_session)
    assert result["session_id"] > 0
    assert any(tc["tool_name"] == "list_catalog" for tc in result["tool_calls"])
    assert "Pro Monthly" in result["assistant_message"].content

    session = get_session_for_user(result["session_id"], customer, db_session)
    roles = [m.role for m in session.messages]
    assert "user" in roles and "assistant" in roles and "tool" in roles


def test_ib_agent_blocks_cross_user_session_access(db_session):
    owner = _seed_user(db_session, "owner@test.com", "customer")
    other = _seed_user(db_session, "other@test.com", "customer")

    result = chat_with_agent("List plans", owner, db_session)
    with pytest.raises(HTTPException) as exc:
        get_session_for_user(result["session_id"], other, db_session)
    assert exc.value.status_code == 403


def test_audit_agent_detects_overdue_and_is_idempotent(db_session):
    admin = _seed_user(db_session, "audit_admin@test.com", "admin")
    customer = _seed_user(db_session, "auditee@test.com", "customer")
    product = Product(name="Audit Suite", product_type="software", sales_price=Decimal("500.00"), cost_price=Decimal("100.00"))
    db_session.add(product)
    db_session.commit()
    db_session.refresh(product)

    plan = Plan(product_id=product.id, name="Suite Monthly", price=Decimal("500.00"), billing_period="monthly")
    db_session.add(plan)
    db_session.commit()
    db_session.refresh(plan)

    sub = Subscription(
        number="SUB-AUDIT-001",
        customer_id=customer.id,
        plan_id=plan.id,
        start_date=date.today() - timedelta(days=40),
        status="active",
    )
    db_session.add(sub)
    db_session.commit()
    db_session.refresh(sub)

    overdue_inv = Invoice(
        subscription_id=sub.id,
        customer_id=customer.id,
        billing_period_key="2026-01",
        subtotal=Decimal("500.00"),
        tax_amount=Decimal("90.00"),
        total=Decimal("590.00"),
        due_date=date.today() - timedelta(days=5),
        status="confirmed",
    )
    db_session.add(overdue_inv)
    db_session.commit()

    r1 = run_audit_scan(db_session)
    assert r1["new_flags_created"] == 1

    # Idempotent rescan: no duplicate open flag
    r2 = run_audit_scan(db_session)
    assert r2["new_flags_created"] == 0

    flags = list_audit_flags(db_session, status_filter="open")
    assert len(flags) == 1
    assert flags[0].rule_code == "OVERDUE_UNPAID_INVOICE"

    resolved = update_audit_flag_status(flags[0].id, "resolved", admin.id, db_session, reason="Customer paid offline via wire.")
    assert resolved.status == "resolved"
    assert resolved.resolved_by == admin.id
    assert resolved.resolution_reason == "Customer paid offline via wire."
    assert resolved.resolved_at is not None
