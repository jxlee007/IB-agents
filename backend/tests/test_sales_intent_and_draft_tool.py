"""Unit tests for tightened sales intent regexes, product hints, and draft subscription tool."""
from decimal import Decimal
from unittest.mock import patch

from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription
from backend.app.models.user import User
from backend.app.services.agent_service import _extract_product_hint, _run_rule_based_tools
from backend.app.services.agent_tools import tool_create_draft_subscription


def _seed_whatsapp_and_customer(db_session):
    user = User(
        full_name="Demo Buyer",
        email="demo-buyer-intent@example.com",
        hashed_password="hashed-test-password",
        role="customer",
        is_active="Y",
        token_version=1,
    )
    db_session.add(user)
    prod = Product(name="WhatsApp Invoice Bot", product_type="addon", sales_price=Decimal("1999.00"), is_active=True)
    db_session.add(prod)
    db_session.flush()
    plan = Plan(
        name="WhatsApp Invoice Bot Monthly",
        product_id=prod.id,
        price=Decimal("1999.00"),
        billing_period="monthly",
        is_active=True,
    )
    db_session.add(plan)
    db_session.commit()
    return user, prod, plan


def test_product_hint_matches_whatsapp_invoice_bot():
    assert _extract_product_hint("i would like whatsapp invoice bot") == "whatsapp invoice bot"
    assert _extract_product_hint("i want whatsapp invoice bought") == "whatsapp invoice"


def test_bill_monthly_and_whatsapp_do_not_trigger_list_invoices(db_session):
    user, _, _ = _seed_whatsapp_and_customer(db_session)
    with patch("backend.app.services.agent_service.tool_list_invoices") as mock_inv:
        _, _, tcs1, _ = _run_rule_based_tools("I am a solo person, and I would like to bill monthly.", user, db_session)
        _, _, tcs2, _ = _run_rule_based_tools("I would like to have WhatsApp invoice bot.", user, db_session)
    mock_inv.assert_not_called()
    assert not any(tc["tool_name"] == "list_invoices" for tc in tcs1 + tcs2)


def test_subscribe_intent_does_not_dump_existing_subscriptions(db_session):
    user, _, _ = _seed_whatsapp_and_customer(db_session)
    with patch("backend.app.services.agent_service.tool_list_subscriptions") as mock_subs:
        _run_rule_based_tools("Yep, I would like to subscribe for WhatsApp Invoice Bot.", user, db_session)
    mock_subs.assert_not_called()


def test_create_draft_subscription_writes_real_draft_row(db_session):
    user, _, _ = _seed_whatsapp_and_customer(db_session)
    res = tool_create_draft_subscription(
        user=user,
        db=db_session,
        product_query="whatsapp invoice bot",
        billing_period="monthly",
        quantity=1,
    )
    assert res["ok"] is True
    assert res["status"] == "draft"
    assert res["number"].startswith("SUB-")

    row = db_session.query(Subscription).filter(Subscription.id == res["subscription_id"]).first()
    assert row is not None
    assert row.status == "draft"
    assert row.customer_id == user.id


def test_end_to_end_agent_rule_creates_draft_subscription(db_session):
    user, _, _ = _seed_whatsapp_and_customer(db_session)
    visual, spoken, tool_calls, _ = _run_rule_based_tools(
        "Create a draft subscription for WhatsApp Invoice Bot monthly",
        user,
        db_session,
    )
    assert any(tc["tool_name"] == "create_draft_subscription" for tc in tool_calls)
    assert "DRAFT" in visual
    assert "draft subscription" in spoken.lower()
