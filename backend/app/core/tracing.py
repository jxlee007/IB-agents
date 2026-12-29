"""Lightweight structured logging and system tracing via ContextVar trace IDs."""
import logging
import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator, Optional

trace_id_var: ContextVar[str] = ContextVar("trace_id", default="-")
logger = logging.getLogger("ib.trace")


class TraceContextFilter(logging.Filter):
    """Injects the current ContextVar trace_id into every log record."""

    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "trace_id"):
            record.trace_id = trace_id_var.get()
        return True


def new_trace_id(existing: Optional[str] = None) -> str:
    """Reuse a safe caller-supplied X-Trace-ID or generate a compact hex ID."""
    if existing:
        cleaned = existing.strip()[:64]
        if cleaned:
            return cleaned
    return uuid.uuid4().hex[:16]


def current_trace_id() -> str:
    return trace_id_var.get()


def configure_logging(level: str = "INFO") -> None:
    """Configure root logger with trace_id formatting and TraceContextFilter (idempotent)."""
    resolved = getattr(logging, (level or "INFO").upper(), logging.INFO)
    root = logging.getLogger()
    root.setLevel(resolved)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] [trace=%(trace_id)s] %(name)s: %(message)s")
    filt = TraceContextFilter()

    if not root.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(fmt)
        handler.addFilter(filt)
        root.addHandler(handler)
    else:
        for handler in root.handlers:
            handler.setFormatter(fmt)
            if not any(isinstance(f, TraceContextFilter) for f in handler.filters):
                handler.addFilter(filt)


def _format_attrs(attrs: dict[str, Any]) -> str:
    if not attrs:
        return ""
    safe_parts = []
    for k, v in attrs.items():
        lk = k.lower()
        if any(secret in lk for secret in ("password", "token", "secret", "api_key", "authorization")):
            safe_parts.append(f"{k}=[REDACTED]")
        else:
            safe_parts.append(f"{k}={v}")
    return " " + " ".join(safe_parts)


@contextmanager
def trace_span(name: str, verbose: Optional[bool] = None, **attrs: Any) -> Iterator[dict[str, Any]]:
    """Context manager recording start, completion, duration_ms, and errors for a named span."""
    if verbose is None:
        from backend.app.core.config import settings
        verbose = settings.VERBOSE_TRACING

    start = time.perf_counter()
    span_info: dict[str, Any] = {"span": name, "trace_id": current_trace_id(), "attrs": dict(attrs)}
    attr_str = _format_attrs(attrs)
    logger.debug("SPAN START %s%s", name, attr_str)
    try:
        yield span_info
    except Exception as exc:
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        span_info["duration_ms"] = round(elapsed_ms, 2)
        span_info["error"] = type(exc).__name__
        logger.warning(
            "SPAN FAIL %s duration_ms=%.2f error=%s%s",
            name,
            elapsed_ms,
            type(exc).__name__,
            attr_str,
        )
        raise
    else:
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        span_info["duration_ms"] = round(elapsed_ms, 2)
        level = logging.INFO if verbose else logging.DEBUG
        logger.log(level, "SPAN END %s duration_ms=%.2f%s", name, elapsed_ms, attr_str)
