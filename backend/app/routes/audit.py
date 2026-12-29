"""Audit Agent router — Maker-Checker flags, scan triggers, and admin-only read-only DB Viewer."""
from typing import Any, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.schemas.audit import AuditFlagRead, AuditFlagUpdate, AuditRunResponse
from backend.app.schemas.common import StandardResponse, ok
from backend.app.services.audit_service import (
    list_audit_flags,
    list_customer_audit_flags,
    run_audit_scan,
    serialize_audit_flag,
    update_audit_flag_status,
)
from backend.app.services.auth_service import require_roles

router = APIRouter(prefix="/audit", tags=["Audit Agent"])

# Explicit read-only whitelist for Admin DB Viewer (never expose password_reset_tokens or secret columns)
DB_VIEWER_TABLES: dict[str, list[str]] = {
    "products": ["id", "name", "product_type", "sales_price", "cost_price", "is_active", "created_at"],
    "plans": ["id", "product_id", "name", "price", "billing_period", "can_pause", "can_renew", "is_active"],
    "product_variants": ["id", "product_id", "sku", "name", "price_delta", "is_active"],
    "subscriptions": ["id", "number", "customer_id", "plan_id", "status", "start_date", "expiry_date"],
    "subscription_lines": ["id", "subscription_id", "product_id", "variant_id", "quantity", "unit_price", "amount"],
    "invoices": ["id", "subscription_id", "customer_id", "billing_period_key", "subtotal", "tax_amount", "total", "due_date", "status"],
    "invoice_lines": ["id", "invoice_id", "product_id", "description", "quantity", "unit_price", "discount_amount", "amount"],
    "payments": ["id", "invoice_id", "amount", "payment_date", "method", "reference"],
    "discount_rules": ["id", "code", "name", "rule_type", "discount_value", "times_used", "usage_limit", "valid_to", "is_active"],
    "users": ["id", "email", "full_name", "role", "is_active", "created_at"],
    "agent_sessions": ["id", "user_id", "channel", "status", "title", "created_at"],
    "agent_messages": ["id", "session_id", "role", "tool_name", "content", "created_at"],
    "audit_flags": ["id", "entity_type", "entity_id", "rule_code", "severity", "summary", "status", "resolved_by", "resolution_reason", "resolved_at", "created_at"],
}


@router.get("/flags", response_model=StandardResponse[list[AuditFlagRead]])
def get_flags(
    status_filter: Optional[str] = Query(None, alias="status"),
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin", "staff")),
):
    return ok([AuditFlagRead(**serialize_audit_flag(f)) for f in list_audit_flags(db, status_filter=status_filter)])


@router.get("/my-flags", response_model=StandardResponse[list[AuditFlagRead]])
def get_my_flags(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("customer")),
):
    """Customer-scoped audit flag resolutions for their own invoices and subscriptions."""
    return ok([AuditFlagRead(**serialize_audit_flag(f)) for f in list_customer_audit_flags(user.id, db)])


@router.post("/run", response_model=StandardResponse[AuditRunResponse])
def trigger_audit_scan(
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin", "staff")),
):
    summary = run_audit_scan(db)
    return ok(AuditRunResponse(**summary), "Audit scan completed.")


@router.patch("/flags/{flag_id}", response_model=StandardResponse[AuditFlagRead])
def patch_flag(
    flag_id: int,
    payload: AuditFlagUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "staff")),
):
    flag = update_audit_flag_status(flag_id, payload.status, user.id, db, reason=payload.reason)
    return ok(AuditFlagRead(**serialize_audit_flag(flag)), "Audit flag updated.")


@router.get("/db/tables", response_model=StandardResponse[list[dict[str, Any]]])
def list_db_tables(
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
):
    """Admin-only read-only table list with live row counts (whitelisted tables only)."""
    items: list[dict[str, Any]] = []
    for table_name in DB_VIEWER_TABLES:
        try:
            count = db.execute(text(f"SELECT COUNT(*) FROM {table_name}")).scalar() or 0
        except Exception:
            count = 0
        items.append({"name": table_name, "count": int(count)})
    return ok(items)


@router.get("/db/tables/{table_name}", response_model=StandardResponse[dict[str, Any]])
def read_db_table(
    table_name: str,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
):
    """Admin-only read-only rows for a whitelisted table (sensitive columns excluded)."""
    if table_name not in DB_VIEWER_TABLES:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Table '{table_name}' is not accessible in DB Viewer.",
        )

    columns = DB_VIEWER_TABLES[table_name]
    col_sql = ", ".join(columns)
    total = int(db.execute(text(f"SELECT COUNT(*) FROM {table_name}")).scalar() or 0)
    rows_raw = db.execute(
        text(f"SELECT {col_sql} FROM {table_name} ORDER BY id DESC LIMIT :limit OFFSET :offset"),
        {"limit": limit, "offset": offset},
    ).fetchall()

    rows = [
        {col: (str(val) if val is not None else None) for col, val in zip(columns, r)}
        for r in rows_raw
    ]
    return ok(
        {
            "table": table_name,
            "columns": columns,
            "rows": rows,
            "total": total,
            "limit": limit,
            "offset": offset,
        }
    )
