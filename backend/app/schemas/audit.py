"""Pydantic schemas for the Audit Agent (Maker-Checker)."""
from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict, Field


class AuditFlagRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    entity_type: str
    entity_id: int
    rule_code: str
    severity: str
    summary: str
    evidence_json: Optional[str] = None
    status: str
    resolved_by: Optional[int] = None
    resolved_by_name: Optional[str] = None
    resolved_by_email: Optional[str] = None
    resolution_reason: Optional[str] = None
    resolved_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class AuditFlagUpdate(BaseModel):
    status: str = Field(..., pattern="^(resolved|dismissed|open)$")
    reason: Optional[str] = Field(None, max_length=2000)


class AuditRunResponse(BaseModel):
    scanned_invoices: int
    scanned_subscriptions: int
    scanned_discounts: int
    new_flags_created: int
    open_flags_total: int
