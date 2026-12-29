"""SIT (System Integration Test): Catalog -> IB Agent Quote -> Billing -> RBAC -> Audit -> Paid Trigger."""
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
from backend.app.services.agent_tools import tool_list_invoices, tool_list_subscriptions
from backend.app.services.audit_service import list_audit_flags, run_audit_scan, update_audit_flag_status


def test_sit_end_to_end_billing_agent_audit_lifecycle(db_session):
    today = date.today()

    # 1. Seed roles + catalog + regional variant + valid promo
    staff = User(email="sit_staff@test.com", hashed_password="x", full_name="SIT Staff", role="staff")
    cust_a = User(email="sit_a@test.com", hashed_password="x", full_name="Customer A", role="customer")
    cust_b = User(email="sit_b@test.com", hashed_password="x", full_name="Customer B", role="customer")
    prod = Product(name="IB Billing Core", product_type="software", sales_price=Decimal("999.00"), cost_price=Decimal("300.00"))
    db_session.add_all([staff, cust_a, cust_b, prod])
    db_session.flush()

    plan = Plan(product_id=prod.id, name="IB Billing Core Yearly", price=Decimal("9990.00"), billing_period="yearly")
    variant_us = ProductVariant(product_id=prod.id, sku="IBC-US", name="IB Billing Core — US", price_delta=Decimal("250.00"))
    promo = DiscountRule(
        code="SAVE20",
        name="Launch 20%",
        rule_type="percent",
        discount_value=Decimal("20.00"),
        valid_from=today - timedelta(days=5),
        valid_to=today + timedelta(days=30),
        usage_limit=50,
        times_used=1,
        is_active=True,
    )
    db_session.add_all([plan, variant_us, promo])
    db_session.commit()

    # 2. Customer A asks IB Sales Agent for a deterministic quote
    reply = chat_with_agent("Quote IB Billing Core yearly US discount SAVE20", cust_a, db_session)
    assert any(tc["tool_name"] == "calculate_quote" for tc in reply["tool_calls"])
    quote = next(tc["data"] for tc in reply["tool_calls"] if tc["tool_name"] == "calculate_quote")
    # (9990 + 250) = 10240; 20% discount = 2048; taxable = 8192; 18% tax = 1474.56; total = 9666.56
    assert quote["total"] == 9666.56
    assert "9,666" in reply["spoken_reply"] or "9,667" in reply["spoken_reply"]

    # 3. Cross-user RBAC isolation: Customer B cannot access Customer A's session
    with pytest.raises(HTTPException) as exc:
        get_session_for_user(reply["session_id"], cust_b, db_session)
    assert exc.value.status_code == 403

    # 4. Customer A subscription + overdue invoice + paid invoice
    sub_a = Subscription(number="SUB-SIT-A", customer_id=cust_a.id, plan_id=plan.id, start_date=today - timedelta(days=30), status="active")
    db_session.add(sub_a)
    db_session.flush()

    inv_overdue = Invoice(
        subscription_id=sub_a.id,
        customer_id=cust_a.id,
        billing_period_key="2026-10",
        subtotal=Decimal("1000.00"),
        tax_amount=Decimal("180.00"),
        total=Decimal("1180.00"),
        due_date=today - timedelta(days=3),
        status="confirmed",
    )
    inv_paid = Invoice(
        subscription_id=sub_a.id,
        customer_id=cust_a.id,
        billing_period_key="2026-09",
        subtotal=Decimal("1000.00"),
        tax_amount=Decimal("180.00"),
        total=Decimal("1180.00"),
        due_date=today - timedelta(days=30),
        status="paid",
    )
    db_session.add_all([inv_overdue, inv_paid])
    db_session.commit()

    # Customer B tool calls return empty scoped lists
    assert tool_list_subscriptions(cust_b, db_session) == []
    assert tool_list_invoices(cust_b, db_session) == []
    assert len(tool_list_subscriptions(cust_a, db_session)) == 1

    # 5. Staff runs Audit Scan -> detects overdue -> resolves
    scan = run_audit_scan(db_session)
    assert scan["new_flags_created"] == 1
    flag = list_audit_flags(db_session, status_filter="open")[0]
    assert flag.rule_code == "OVERDUE_UNPAID_INVOICE"
    updated = update_audit_flag_status(flag.id, "resolved", staff.id, db_session, reason="Follow-up sent; payment scheduled.")
    assert updated.resolved_by == staff.id
    assert updated.resolution_reason == "Follow-up sent; payment scheduled."

    # 6. Paid invoice immutability trigger blocks tampering
    with pytest.raises(IntegrityError):
        db_session.execute(text("UPDATE invoices SET total = 0 WHERE id = :id"), {"id": inv_paid.id})
        db_session.commit()
    db_session.rollback()
