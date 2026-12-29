"""AuditFlag model for the Maker-Checker Audit Agent."""
from sqlalchemy import Column, String, Integer, Text, DateTime, ForeignKey, CheckConstraint
from sqlalchemy.orm import relationship
from backend.app.core.database import Base
from backend.app.models.base import IDMixin, TimestampMixin


class AuditFlag(IDMixin, TimestampMixin, Base):
    """A persisted anomaly or policy violation discovered by the Audit Agent."""

    __tablename__ = "audit_flags"
    __table_args__ = (
        CheckConstraint(
            "entity_type IN ('subscription', 'invoice', 'discount', 'agent_action')",
            name="ck_audit_flag_entity_type",
        ),
        CheckConstraint(
            "severity IN ('low', 'medium', 'high', 'critical')",
            name="ck_audit_flag_severity",
        ),
        CheckConstraint(
            "status IN ('open', 'resolved', 'dismissed')",
            name="ck_audit_flag_status",
        ),
    )

    entity_type = Column(String(32), nullable=False, index=True)
    entity_id = Column(Integer, nullable=False, index=True)
    rule_code = Column(String(64), nullable=False, index=True)
    severity = Column(String(16), nullable=False, default="medium")
    summary = Column(Text, nullable=False)
    evidence_json = Column(Text, nullable=True)
    status = Column(String(16), nullable=False, default="open", index=True)
    resolved_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    resolution_reason = Column(Text, nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)

    resolver = relationship("User", foreign_keys=[resolved_by], lazy="joined")
