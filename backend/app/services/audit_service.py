"""Audit Agent service — deterministic Maker-Checker billing verification."""
import json
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Optional
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from backend.app.core.tracing import trace_span
from backend.app.models.audit import AuditFlag
from backend.app.models.discount import DiscountRule
from backend.app.models.invoice import Invoice
from backend.app.models.subscription import Subscription
from backend.app.models.user import User


def _create_flag_if_missing(
    db: Session,
    entity_type: str,
    entity_id: int,
    rule_code: str,
    severity: str,
    summary: str,
    evidence: dict,
) -> bool:
    """Idempotently records an open audit flag (avoids duplicate spam on rescans)."""
    existing = (
        db.query(AuditFlag)
        .filter(
            AuditFlag.entity_type == entity_type,
            AuditFlag.entity_id == entity_id,
            AuditFlag.rule_code == rule_code,
            AuditFlag.status == "open",
        )
        .first()
    )
    if existing:
        return False

    flag = AuditFlag(
        entity_type=entity_type,
        entity_id=entity_id,
        rule_code=rule_code,
        severity=severity,
        summary=summary,
        evidence_json=json.dumps(evidence, default=str),
        status="open",
    )
    db.add(flag)
    return True


def run_audit_scan(db: Session, today: Optional[date] = None) -> dict:
    """Runs deterministic billing integrity checks across invoices, subscriptions, and discounts."""
    check_date = today or date.today()
    with trace_span("audit.scan", check_date=str(check_date)):
        return _run_audit_scan_impl(db, check_date)


def _run_audit_scan_impl(db: Session, check_date: date) -> dict:
    new_flags = 0

    invoices = db.query(Invoice).all()
    subscriptions = db.query(Subscription).all()
    discounts = db.query(DiscountRule).all()

    # 1. Overdue unpaid invoices (confirmed past due_date)
    for inv in invoices:
        if inv.status == "confirmed" and inv.due_date and inv.due_date < check_date:
            if _create_flag_if_missing(
                db,
                entity_type="invoice",
                entity_id=inv.id,
                rule_code="OVERDUE_UNPAID_INVOICE",
                severity="high",
                summary=f"Invoice #{inv.id} is confirmed and overdue (due {inv.due_date}).",
                evidence={
                    "invoice_id": inv.id,
                    "subscription_id": inv.subscription_id,
                    "due_date": str(inv.due_date),
                    "total": str(inv.total),
                },
            ):
                new_flags += 1

        # 2. Invoice total math integrity check
        expected_total = Decimal(str(inv.subtotal or 0)) + Decimal(str(inv.tax_amount or 0))
        actual_total = Decimal(str(inv.total or 0))
        if abs(expected_total - actual_total) > Decimal("0.01"):
            if _create_flag_if_missing(
                db,
                entity_type="invoice",
                entity_id=inv.id,
                rule_code="INVOICE_TOTAL_MISMATCH",
                severity="critical",
                summary=f"Invoice #{inv.id} total ({actual_total}) != subtotal + tax ({expected_total}).",
                evidence={
                    "invoice_id": inv.id,
                    "subtotal": str(inv.subtotal),
                    "tax_amount": str(inv.tax_amount),
                    "total": str(inv.total),
                    "expected_total": str(expected_total),
                },
            ):
                new_flags += 1

    # 3. Discount rule limit overrun or expired-but-active check
    for rule in discounts:
        if rule.usage_limit is not None and rule.times_used > rule.usage_limit:
            if _create_flag_if_missing(
                db,
                entity_type="discount",
                entity_id=rule.id,
                rule_code="DISCOUNT_LIMIT_EXCEEDED",
                severity="critical",
                summary=f"Discount '{rule.code}' exceeded usage limit ({rule.times_used}/{rule.usage_limit}).",
                evidence={
                    "code": rule.code,
                    "times_used": rule.times_used,
                    "usage_limit": rule.usage_limit,
                },
            ):
                new_flags += 1

        if rule.is_active and rule.valid_to and rule.valid_to < check_date:
            if _create_flag_if_missing(
                db,
                entity_type="discount",
                entity_id=rule.id,
                rule_code="EXPIRED_DISCOUNT_ACTIVE",
                severity="medium",
                summary=f"Discount '{rule.code}' expired on {rule.valid_to} but is still active.",
                evidence={
                    "code": rule.code,
                    "valid_to": str(rule.valid_to),
                    "is_active": rule.is_active,
                },
            ):
                new_flags += 1

    # 4. Active subscription past expiry date on non-renewable plan
    for sub in subscriptions:
        plan = sub.plan
        can_renew = getattr(plan, "can_renew", True) if plan else True
        if sub.status == "active" and not can_renew and sub.expiry_date and sub.expiry_date < check_date:
            if _create_flag_if_missing(
                db,
                entity_type="subscription",
                entity_id=sub.id,
                rule_code="EXPIRED_SUBSCRIPTION_ACTIVE",
                severity="high",
                summary=f"Subscription {sub.number} is active past expiry {sub.expiry_date} (non-renewable).",
                evidence={
                    "subscription_id": sub.id,
                    "number": sub.number,
                    "expiry_date": str(sub.expiry_date),
                },
            ):
                new_flags += 1

    db.commit()

    open_total = db.query(AuditFlag).filter(AuditFlag.status == "open").count()
    return {
        "scanned_invoices": len(invoices),
        "scanned_subscriptions": len(subscriptions),
        "scanned_discounts": len(discounts),
        "new_flags_created": new_flags,
        "open_flags_total": open_total,
    }


def list_audit_flags(db: Session, status_filter: Optional[str] = None) -> list[AuditFlag]:
    query = db.query(AuditFlag)
    if status_filter:
        query = query.filter(AuditFlag.status == status_filter)
    return query.order_by(AuditFlag.id.desc()).all()


def list_customer_audit_flags(customer_id: int, db: Session) -> list[AuditFlag]:
    """Return audit flags scoped strictly to invoices/subscriptions owned by this customer."""
    inv_ids = [r[0] for r in db.query(Invoice.id).filter(Invoice.customer_id == customer_id).all()]
    sub_ids = [r[0] for r in db.query(Subscription.id).filter(Subscription.customer_id == customer_id).all()]
    flags: list[AuditFlag] = []
    if inv_ids:
        flags.extend(
            db.query(AuditFlag)
            .filter(AuditFlag.entity_type == "invoice", AuditFlag.entity_id.in_(inv_ids))
            .all()
        )
    if sub_ids:
        flags.extend(
            db.query(AuditFlag)
            .filter(AuditFlag.entity_type == "subscription", AuditFlag.entity_id.in_(sub_ids))
            .all()
        )
    flags.sort(key=lambda f: f.id, reverse=True)
    return flags


def serialize_audit_flag(flag: AuditFlag) -> dict:
    resolver = getattr(flag, "resolver", None)
    return {
        "id": flag.id,
        "entity_type": flag.entity_type,
        "entity_id": flag.entity_id,
        "rule_code": flag.rule_code,
        "severity": flag.severity,
        "summary": flag.summary,
        "evidence_json": flag.evidence_json,
        "status": flag.status,
        "resolved_by": flag.resolved_by,
        "resolved_by_name": resolver.full_name if resolver else None,
        "resolved_by_email": resolver.email if resolver else None,
        "resolution_reason": flag.resolution_reason,
        "resolved_at": flag.resolved_at,
        "created_at": flag.created_at,
        "updated_at": flag.updated_at,
    }


def update_audit_flag_status(
    flag_id: int,
    new_status: str,
    resolver_id: int,
    db: Session,
    reason: Optional[str] = None,
) -> AuditFlag:
    flag = db.query(AuditFlag).filter(AuditFlag.id == flag_id).first()
    if not flag:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Audit flag {flag_id} not found.",
        )
    if new_status in ("resolved", "dismissed"):
        cleaned_reason = (reason or "").strip()
        if not cleaned_reason:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="A reason is required when resolving or dismissing an audit flag.",
            )
        flag.status = new_status
        flag.resolved_by = resolver_id
        flag.resolution_reason = cleaned_reason
        flag.resolved_at = datetime.now(timezone.utc)
    else:
        flag.status = new_status
        flag.resolved_by = None
        flag.resolution_reason = None
        flag.resolved_at = None
    db.commit()
    db.refresh(flag)
    return flag
