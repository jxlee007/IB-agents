"""Invoice routes — including customer Pay Invoice, multi-region PDF/Receipt download."""
from datetime import date
from typing import Optional
from fastapi import APIRouter, Depends, Query, status, HTTPException, Response
from sqlalchemy.orm import Session

from backend.app.core.database import get_db
from backend.app.schemas.invoice import GenerateInvoiceRequest, InvoiceRead, InvoiceStatusUpdate
from backend.app.schemas.common import StandardResponse, ok
from backend.app.services.invoice_service import (
    generate_invoice, list_invoices, get_invoice, update_invoice_status,
)
from backend.app.services.pdf_service import render_invoice_pdf
from backend.app.services.auth_service import get_current_user, require_roles
from backend.app.models.payment import Payment
from backend.app.models.user import User

router = APIRouter(prefix="/invoices", tags=["Invoices"])


def _serialize_invoice(inv) -> InvoiceRead:
    data = InvoiceRead.model_validate(inv)
    cust = getattr(inv, "customer", None)
    if cust:
        data.customer_region = (getattr(cust, "region", None) or "IN").upper()
        data.customer_email = getattr(cust, "email", None)
        data.customer_tax_id = getattr(cust, "tax_id", None)
    return data


@router.get("", response_model=StandardResponse[list[InvoiceRead]])
def get_invoices(
    customer_id: Optional[int] = Query(None),
    status_filter: Optional[str] = Query(None, alias="status"),
    overdue_only: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role == "customer":
        customer_id = current_user.id
    invoices = list_invoices(db, customer_id=customer_id, status_filter=status_filter, overdue_only=overdue_only)
    return ok([_serialize_invoice(i) for i in invoices])


@router.post("", response_model=StandardResponse[InvoiceRead], status_code=status.HTTP_201_CREATED)
@router.post("/generate", response_model=StandardResponse[InvoiceRead], status_code=status.HTTP_201_CREATED)
def create_invoice(
    payload: GenerateInvoiceRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin", "staff")),
):
    return ok(_serialize_invoice(generate_invoice(payload, db)), "Invoice generated.")


@router.get("/{invoice_id}", response_model=StandardResponse[InvoiceRead])
def read_invoice(
    invoice_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    inv = get_invoice(invoice_id, db)
    if current_user.role == "customer" and inv.customer_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to this invoice.",
        )
    return ok(_serialize_invoice(inv))


@router.post("/{invoice_id}/pay", response_model=StandardResponse[InvoiceRead])
def pay_invoice(
    invoice_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Customer/Admin demo payment: records Payment row and atomically marks invoice paid."""
    inv = get_invoice(invoice_id, db)
    if current_user.role == "customer" and inv.customer_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to this invoice.",
        )
    if inv.status == "paid":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Invoice is already paid.",
        )
    if inv.status == "cancelled":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cancelled invoices cannot be paid.",
        )

    # Auto-confirm draft invoices so demo customers can pay in one click
    if inv.status == "draft":
        inv.status = "confirmed"
        db.flush()

    payment = Payment(
        invoice_id=inv.id,
        amount=inv.total,
        payment_date=date.today(),
        method="demo_ui",
        reference=f"DEMO-PAY-{inv.id}",
    )
    db.add(payment)
    inv.status = "paid"
    db.commit()
    db.refresh(inv)
    return ok(_serialize_invoice(inv), f"Invoice INV-{inv.id} paid and receipt ready.")


@router.get("/{invoice_id}/pdf")
def download_invoice_pdf(
    invoice_id: int,
    region: Optional[str] = Query(None, pattern="^(IN|US|EU)$"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Download invoice/paid receipt rendered as PDF in customer's region format (IN/US/EU)."""
    inv = get_invoice(invoice_id, db)
    if current_user.role == "customer" and inv.customer_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to this invoice.",
        )
    pdf_bytes = render_invoice_pdf(inv, region=region)
    prefix = "receipt" if inv.status == "paid" else "invoice"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"attachment; filename={prefix}-{inv.id}.pdf",
        },
    )


@router.patch("/{invoice_id}/status", response_model=StandardResponse[InvoiceRead])
def change_invoice_status(
    invoice_id: int,
    payload: InvoiceStatusUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin", "staff")),
):
    return ok(
        _serialize_invoice(update_invoice_status(invoice_id, payload, db)),
        "Invoice status updated.",
    )
