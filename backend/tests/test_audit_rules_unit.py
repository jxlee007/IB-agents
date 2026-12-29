"""Unit tests covering ALL 5 Audit Agent rules, idempotency, and flag status lifecycle."""
from datetime import date, timedelta
from decimal import Decimal

from backend.app.models.discount import DiscountRule
from backend.app.models.invoice import Invoice
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription
from backend.app.models.user import User
from backend.app.services.audit_service import (
    list_audit_flags,
    run_audit_scan,
    update_audit_flag_status,
)


def _seed_all_five_anomalies(db_session):
    today = date.today()
    staff = User(email="staff_audit@test.com", hashed_password="x", full_name="Staff", role="staff")
    customer = User(email="cust_audit@test.com", hashed_password="x", full_name="Customer", role="customer")
    prod = Product(name="Audit Core", product_type="software", sales_price=Decimal("1000.00"), cost_price=Decimal("200.00"))
    db_session.add_all([staff, customer, prod])
    db_session.flush()

    renewable_plan = Plan(product_id=prod.id, name="Renewable Monthly", price=Decimal("1000.00"), billing_period="monthly", can_renew=True)
    nonrenew_plan = Plan(product_id=prod.id, name="Legacy Fixed", price=Decimal("1000.00"), billing_period="yearly", can_renew=False)
    db_session.add_all([renewable_plan, nonrenew_plan])
    db_session.flush()

    sub_ok = Subscription(number="SUB-OK", customer_id=customer.id, plan_id=renewable_plan.id, start_date=today - timedelta(days=60), status="active")
    # Rule 5: EXPIRED_SUBSCRIPTION_ACTIVE
    sub_exp = Subscription(
        number="SUB-EXP",
        customer_id=customer.id,
        plan_id=nonrenew_plan.id,
        start_date=today - timedelta(days=400),
        expiry_date=today - timedelta(days=10),
        status="active",
    )
    db_session.add_all([sub_ok, sub_exp])
    db_session.flush()

    # Rule 1: OVERDUE_UNPAID_INVOICE
    inv_overdue = Invoice(
        subscription_id=sub_ok.id,
        customer_id=customer.id,
        billing_period_key="2026-08",
        subtotal=Decimal("500.00"),
        tax_amount=Decimal("90.00"),
        total=Decimal("590.00"),
        due_date=today - timedelta(days=7),
        status="confirmed",
    )
    # Rule 2: INVOICE_TOTAL_MISMATCH
    inv_mismatch = Invoice(
        subscription_id=sub_ok.id,
        customer_id=customer.id,
        billing_period_key="2026-09",
        subtotal=Decimal("1000.00"),
        tax_amount=Decimal("180.00"),
        total=Decimal("1100.00"),
        due_date=today + timedelta(days=15),
        status="confirmed",
    )
    # Rule 3: DISCOUNT_LIMIT_EXCEEDED
    disc_over = DiscountRule(
        code="OVER10",
        name="Over Limit",
        rule_type="percent",
        discount_value=Decimal("10.00"),
        valid_from=today - timedelta(days=10),
        valid_to=today + timedelta(days=20),
        usage_limit=5,
        times_used=8,
        is_active=True,
    )
    # Rule 4: EXPIRED_DISCOUNT_ACTIVE
    disc_exp = DiscountRule(
        code="EXP15",
        name="Expired Active",
        rule_type="percent",
        discount_value=Decimal("15.00"),
        valid_from=today - timedelta(days=90),
        valid_to=today - timedelta(days=5),
        usage_limit=100,
        times_used=2,
        is_active=True,
    )
    db_session.add_all([inv_overdue, inv_mismatch, disc_over, disc_exp])
    db_session.commit()
    return staff


def test_audit_scan_detects_all_five_rules_idempotently(db_session):
    staff = _seed_all_five_anomalies(db_session)

    first_scan = run_audit_scan(db_session)
    assert first_scan["new_flags_created"] == 5
    assert first_scan["open_flags_total"] == 5

    codes = {f.rule_code for f in list_audit_flags(db_session, status_filter="open")}
    assert codes == {
        "OVERDUE_UNPAID_INVOICE",
        "INVOICE_TOTAL_MISMATCH",
        "DISCOUNT_LIMIT_EXCEEDED",
        "EXPIRED_DISCOUNT_ACTIVE",
        "EXPIRED_SUBSCRIPTION_ACTIVE",
    }

    # Rescan must create 0 duplicate flags
    second_scan = run_audit_scan(db_session)
    assert second_scan["new_flags_created"] == 0
    assert second_scan["open_flags_total"] == 5

    # Staff must provide a non-empty reason when resolving or dismissing
    import pytest
    from fastapi import HTTPException
    from backend.app.services.audit_service import serialize_audit_flag

    open_flags = list_audit_flags(db_session, status_filter="open")
    with pytest.raises(HTTPException) as exc:
        update_audit_flag_status(open_flags[0].id, "resolved", staff.id, db_session, reason="   ")
    assert exc.value.status_code == 422

    # Staff resolves one flag and dismisses another with reasons
    resolved = update_audit_flag_status(open_flags[0].id, "resolved", staff.id, db_session, reason="Adjusted tax calculation and notified customer.")
    assert resolved.status == "resolved"
    assert resolved.resolved_by == staff.id
    assert resolved.resolution_reason == "Adjusted tax calculation and notified customer."
    serialized = serialize_audit_flag(resolved)
    assert serialized["resolved_by_name"] == "Staff"
    assert serialized["resolved_by_email"] == "staff_audit@test.com"

    dismissed = update_audit_flag_status(open_flags[1].id, "dismissed", staff.id, db_session, reason="False positive during demo window.")
    assert dismissed.status == "dismissed"
    assert dismissed.resolved_by == staff.id
    assert dismissed.resolution_reason == "False positive during demo window."

    assert len(list_audit_flags(db_session, status_filter="open")) == 3
