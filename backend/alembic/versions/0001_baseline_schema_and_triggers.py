"""Baseline schema and PostgreSQL immutability trigger.

Revision ID: 0001_baseline
Revises:
Create Date: 2026-12-30
"""
from typing import Sequence, Union

from alembic import op

from backend.app.core.database import Base
from backend.app.models import (  # noqa: F401
    user,
    product,
    plan,
    subscription,
    invoice,
    payment,
    discount,
    password_reset,
    quotation_template,
    variant,
    agent,
    audit,
)

revision: str = "0001_baseline"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    Base.metadata.create_all(bind=bind)

    if bind.dialect.name == "postgresql":
        op.execute(
            """
            CREATE OR REPLACE FUNCTION protect_paid_invoices()
            RETURNS TRIGGER AS $$
            BEGIN
                IF OLD.status = 'paid' THEN
                    RAISE EXCEPTION 'Database Violation: Invoices in paid status are immutable and cannot be updated or deleted.';
                END IF;
                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;
            """
        )
        op.execute("DROP TRIGGER IF EXISTS trg_protect_paid_invoices ON invoices;")
        op.execute(
            """
            CREATE TRIGGER trg_protect_paid_invoices
            BEFORE UPDATE OR DELETE ON invoices
            FOR EACH ROW EXECUTE FUNCTION protect_paid_invoices();
            """
        )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("DROP TRIGGER IF EXISTS trg_protect_paid_invoices ON invoices;")
        op.execute("DROP FUNCTION IF EXISTS protect_paid_invoices();")
    Base.metadata.drop_all(bind=bind)
