"""Tests for verbose logging, TraceContextFilter, X-Trace-ID generation, and trace_span."""
import logging
import pytest

from backend.app.core.tracing import (
    TraceContextFilter,
    _format_attrs,
    current_trace_id,
    new_trace_id,
    trace_id_var,
    trace_span,
)


def test_new_trace_id_reuses_or_generates():
    assert new_trace_id("demo-trace-123") == "demo-trace-123"
    generated = new_trace_id()
    assert len(generated) == 16
    assert generated != new_trace_id()


def test_trace_context_filter_injects_trace_id():
    tok = trace_id_var.set("req-abc-99")
    try:
        record = logging.LogRecord("test", logging.INFO, __file__, 1, "hello", (), None)
        assert TraceContextFilter().filter(record) is True
        assert record.trace_id == "req-abc-99"
    finally:
        trace_id_var.reset(tok)


def test_trace_span_records_duration_and_propagates_id(caplog):
    tok = trace_id_var.set("span-trace-42")
    try:
        with caplog.at_level(logging.INFO, logger="ib.trace"):
            with trace_span("agent.quote", verbose=True, region="US", api_key="secret123") as info:
                assert info["trace_id"] == "span-trace-42"
                assert current_trace_id() == "span-trace-42"
            assert info["duration_ms"] >= 0
        assert any("SPAN END agent.quote" in r.message for r in caplog.records)
        assert any("api_key=[REDACTED]" in r.message for r in caplog.records)
        assert all("secret123" not in r.message for r in caplog.records)
    finally:
        trace_id_var.reset(tok)


def test_trace_span_logs_error_and_reraises(caplog):
    with caplog.at_level(logging.WARNING, logger="ib.trace"):
        with pytest.raises(ValueError, match="boom"):
            with trace_span("audit.check", verbose=True):
                raise ValueError("boom")
    assert any("SPAN FAIL audit.check" in r.message and "ValueError" in r.message for r in caplog.records)


def test_format_attrs_redacts_sensitive_keys():
    formatted = _format_attrs({"user_id": 7, "password": "pw", "token": "jwt", "secret": "s"})
    assert "user_id=7" in formatted
    assert "password=[REDACTED]" in formatted
    assert "token=[REDACTED]" in formatted
    assert "secret=[REDACTED]" in formatted
