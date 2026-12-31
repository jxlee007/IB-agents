"""Tests for multi-region PDF receipts, 3-slot agent default region, and customer pay/cancel."""
from datetime import date, timedelta
from decimal import Decimal
import io
import pypdf

from backend.app.core.security import create_access_token, hash_password
from backend.app.models.invoice import Invoice, InvoiceLine
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription
from backend.app.models.user import User
from backend.app.services.agent_service import _extract_sales_slots, _next_slot_question
from backend.app.services.pdf_service import render_invoice_pdf


def _make_user(db, email: str, region: str = "IN", tax_id: str | None = None, role: str = "customer"):
    user = User(
        email=email,
        hashed_password=hash_password("Demo@1234"),
        full_name=email,
        role=role,
        region=region,
        tax_id=tax_id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token({"sub": str(user.id), "role": role, "tv": user.token_version})
    return user, {"Authorization": f"Bearer {token}"}


def _seed_invoice(db, customer: User, status: str = "confirmed") -> tuple[Subscription, Invoice]:
    product = Product(name="Cloud Suite", product_type="software", sales_price=Decimal("100.00"), cost_price=Decimal("20.00"))
    db.add(product)
    db.commit()
    db.refresh(product)

    plan = Plan(product_id=product.id, name="Suite Monthly", price=Decimal("100.00"), billing_period="monthly")
    db.add(plan)
    db.commit()
    db.refresh(plan)

    sub = Subscription(
        number=f"SUB-{customer.id}-REG",
        customer_id=customer.id,
        plan_id=plan.id,
        start_date=date.today() - timedelta(days=10),
        status="active",
    )
    db.add(sub)
    db.commit()
    db.refresh(sub)

    inv = Invoice(
        subscription_id=sub.id,
        customer_id=customer.id,
        billing_period_key="2026-12",
        subtotal=Decimal("100.00"),
        tax_amount=Decimal("20.00"),
        total=Decimal("120.00"),
        due_date=date.today() + timedelta(days=10),
        status=status,
    )
    db.add(inv)
    db.flush()
    db.add(
        InvoiceLine(
            invoice_id=inv.id,
            product_id=product.id,
            description="Suite Monthly",
            quantity=1,
            unit_price=Decimal("100.00"),
            tax_rate=Decimal("20.00"),
            discount_amount=Decimal("0.00"),
            net_amount=Decimal("100.00"),
            tax_amount=Decimal("20.00"),
            amount=Decimal("120.00"),
        )
    )
    db.commit()
    db.refresh(inv)
    return sub, inv


def _pdf_text(pdf_bytes: bytes) -> str:
    reader = pypdf.PdfReader(io.BytesIO(pdf_bytes))
    return "\n".join(page.extract_text() or "" for page in reader.pages)


def test_agent_skips_region_question_when_user_region_is_set():
    slots = _extract_sales_slots([], "I need audit tools", default_region="EU")
    assert slots["region"] == "EU"
    next_slot, _, _ = _next_slot_question(slots)
    assert next_slot == "period"  # skipped region!

    # Explicit verbal override still works
    slots_override = _extract_sales_slots([], "for our US office", default_region="EU")
    assert slots_override["region"] == "US"


def test_customer_pay_invoice_and_cancel_subscription_persist(db_session):
    import pytest
    from fastapi import HTTPException
    from backend.app.routes.invoices import pay_invoice
    from backend.app.routes.subscriptions import cancel_subscription

    cust, _ = _make_user(db_session, "eu.buyer@demo.local", region="EU", tax_id="DE123456789")
    other, _ = _make_user(db_session, "other.buyer@demo.local", region="US", tax_id="12-3456789")
    sub, inv = _seed_invoice(db_session, cust, status="confirmed")

    # Other customer blocked (403)
    with pytest.raises(HTTPException) as exc:
        pay_invoice(inv.id, db=db_session, current_user=other)
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        cancel_subscription(sub.id, db=db_session, current_user=other)
    assert exc.value.status_code == 403

    # Owner pays invoice -> persists PAID
    pay_res = pay_invoice(inv.id, db=db_session, current_user=cust)
    assert pay_res["data"].status == "paid"
    assert pay_res["data"].customer_region == "EU"

    # Double-pay blocked with 409
    with pytest.raises(HTTPException) as exc:
        pay_invoice(inv.id, db=db_session, current_user=cust)
    assert exc.value.status_code == 409

    # Owner cancels subscription -> persists CLOSED
    cancel_res = cancel_subscription(sub.id, db=db_session, current_user=cust)
    assert cancel_res["data"].status == "closed"
    with pytest.raises(HTTPException) as exc:
        cancel_subscription(sub.id, db=db_session, current_user=cust)
    assert exc.value.status_code == 409


def test_multi_region_pdf_receipts(db_session):
    in_user, _ = _make_user(db_session, "in.pdf@demo.local", region="IN", tax_id="27AABCU9603R1ZM")
    us_user, _ = _make_user(db_session, "us.pdf@demo.local", region="US", tax_id="12-3456789")
    eu_user, _ = _make_user(db_session, "eu.pdf@demo.local", region="EU", tax_id="DE999888777")

    _, inv_in = _seed_invoice(db_session, in_user, status="paid")
    _, inv_us = _seed_invoice(db_session, us_user, status="paid")
    _, inv_eu = _seed_invoice(db_session, eu_user, status="confirmed")

    txt_in = _pdf_text(render_invoice_pdf(inv_in))
    assert "PAID RECEIPT" in txt_in and "GSTIN" in txt_in and "27AABCU9603R1ZM" in txt_in

    txt_us = _pdf_text(render_invoice_pdf(inv_us))
    assert "PAID RECEIPT" in txt_us and "EIN" in txt_us and "Sales Tax" in txt_us

    txt_eu = _pdf_text(render_invoice_pdf(inv_eu))
    assert "INVOICE" in txt_eu and "VAT ID" in txt_eu and "DE999888777" in txt_eu
