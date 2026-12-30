"""Standalone CLI worker for billing and maker-checker audit cycles.

Decouples scheduled jobs from FastAPI/Uvicorn workers and uses a PostgreSQL
advisory lock so overlapping cron/container invocations never double-execute.

Usage:
    python -m backend.scripts.run_jobs billing
    python -m backend.scripts.run_jobs audit
    python -m backend.scripts.run_jobs all
"""
import argparse
import logging
import sys
from contextlib import contextmanager

from sqlalchemy import text

from backend.app.core.config import settings
from backend.app.core.database import SessionLocal
from backend.app.core.tracing import configure_logging
from backend.app.services.audit_service import run_audit_scan
from backend.app.services.scheduler_service import run_billing_cycle

logger = logging.getLogger(__name__)

# Stable 64-bit integer key for IB Agents scheduled job mutual exclusion
_ADVISORY_LOCK_KEY = 4_815_162_342


@contextmanager
def advisory_lock(db, key: int = _ADVISORY_LOCK_KEY):
    """Acquire a non-blocking Postgres advisory lock (no-op on SQLite dev/tests)."""
    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    if not is_pg:
        yield True
        return
    acquired = bool(db.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": key}).scalar())
    try:
        yield acquired
    finally:
        if acquired:
            try:
                db.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": key})
            except Exception as exc:
                logger.warning("Could not release advisory lock %s: %s", key, exc)


def main(argv: list[str] | None = None) -> int:
    configure_logging(settings.LOG_LEVEL)
    parser = argparse.ArgumentParser(description="Run IB Agents background jobs safely.")
    parser.add_argument("job", choices=("billing", "audit", "all"), help="Job to execute")
    args = parser.parse_args(argv)

    db = SessionLocal()
    try:
        with advisory_lock(db) as acquired:
            if not acquired:
                logger.info("Another worker already holds advisory lock %s — skipping %s.", _ADVISORY_LOCK_KEY, args.job)
                return 0

            if args.job in ("billing", "all"):
                summary = run_billing_cycle(db)
                logger.info("Billing cycle complete: %s", summary)

            if args.job in ("audit", "all"):
                summary = run_audit_scan(db)
                logger.info("Audit scan complete: %s", summary)
        return 0
    except Exception:
        logger.exception("Job '%s' failed.", args.job)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
