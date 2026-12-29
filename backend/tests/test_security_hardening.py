"""Regression tests for all security hardening fixes (#1-#10)."""
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock, patch
import pytest
from fastapi import HTTPException

from backend.app.core.config import Settings
from backend.app.core.rate_limit import check_rate_limit, reset_rate_limits
from backend.app.core.security import create_access_token, create_refresh_token
from backend.app.models.product import Product
from backend.app.models.user import User
from backend.app.routes.voice import voice_agent_ws
from backend.app.schemas.product import ProductCatalogRead
from backend.app.services.agent_tools import tool_validate_discount
from backend.app.services.auth_service import verify_access_token_and_user
from backend.app.services.email_service import send_password_reset_email


def _make_user(db_session, email="sec_user@test.com", role="customer", is_active="Y", tv=1) -> User:
    u = User(email=email, hashed_password="x", full_name="Sec User", role=role, is_active=is_active, token_version=tv)
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    return u


def test_verify_access_token_rejects_refresh_missing_tv_mismatch_tv_and_inactive(db_session):
    user = _make_user(db_session, tv=2, is_active="Y")

    # 1. Refresh token rejected
    refresh_tok = create_refresh_token({"sub": str(user.id), "role": user.role, "tv": 2})
    with pytest.raises(HTTPException) as exc:
        verify_access_token_and_user(refresh_tok, db_session)
    assert exc.value.status_code == 401

    # 2. Missing token_version rejected
    no_tv_tok = create_access_token({"sub": str(user.id), "role": user.role})
    with pytest.raises(HTTPException) as exc2:
        verify_access_token_and_user(no_tv_tok, db_session)
    assert exc2.value.status_code == 401

    # 3. Mismatched token_version rejected
    old_tv_tok = create_access_token({"sub": str(user.id), "role": user.role, "tv": 1})
    with pytest.raises(HTTPException) as exc3:
        verify_access_token_and_user(old_tv_tok, db_session)
    assert exc3.value.status_code == 401

    # 4. Valid access token succeeds
    valid_tok = create_access_token({"sub": str(user.id), "role": user.role, "tv": 2})
    assert verify_access_token_and_user(valid_tok, db_session).id == user.id

    # 5. Inactive user rejected
    user.is_active = "N"
    db_session.commit()
    with pytest.raises(HTTPException) as exc4:
        verify_access_token_and_user(valid_tok, db_session)
    assert exc4.value.status_code == 403


def test_validate_security_settings_blocks_weak_secret_in_prod():
    s = Settings()
    s.DEBUG = False
    s.SECRET_KEY = "change-me-in-production"
    with pytest.raises(RuntimeError):
        s.validate_security_settings()

    s.SECRET_KEY = "short-key"
    with pytest.raises(RuntimeError):
        s.validate_security_settings()

    s.SECRET_KEY = "a" * 40
    s.validate_security_settings()  # should pass


def test_password_reset_log_redacts_token_by_default(tmp_path):
    log_file = tmp_path / "email.log"
    with (
        patch("backend.app.services.email_service.EMAIL_LOG_PATH", log_file),
        patch("backend.app.services.email_service.settings.DEBUG", False),
        patch("backend.app.services.email_service.settings.LOG_RESET_TOKENS", False),
        patch("backend.app.services.email_service.settings.FRONTEND_URL", "https://app.example.com"),
    ):
        send_password_reset_email("alice@example.com", "SECRET-RESET-TOKEN-999")

    content = log_file.read_text(encoding="utf-8")
    assert "SECRET-RESET-TOKEN-999" not in content
    assert "token=[REDACTED]" in content
    assert "https://app.example.com/reset-password" in content


def test_rate_limiter_enforces_sliding_window():
    reset_rate_limits()
    assert check_rate_limit("login:127.0.0.1", max_requests=2, window_seconds=60)[0] is True
    assert check_rate_limit("login:127.0.0.1", max_requests=2, window_seconds=60)[0] is True
    allowed, retry_after = check_rate_limit("login:127.0.0.1", max_requests=2, window_seconds=60)
    assert allowed is False
    assert retry_after >= 1


@pytest.mark.asyncio
async def test_ws_agent_rejects_bad_origin():
    ws = AsyncMock()
    ws.headers = {"origin": "https://evil.example.com"}
    ws.query_params = {}
    await voice_agent_ws(ws)
    ws.close.assert_awaited_once_with(code=1008)
    ws.accept.assert_not_awaited()


@pytest.mark.asyncio
async def test_ws_agent_rejects_non_customer_role():
    ws = AsyncMock()
    ws.headers = {"origin": "http://localhost:5173"}
    ws.query_params = {}
    ws.receive_json.return_value = {"type": "auth", "token": "staff-tok"}
    staff_user = MagicMock(id=2, role="staff", is_active="Y", token_version=1)
    with (
        patch("backend.app.routes.voice.verify_access_token_and_user", return_value=staff_user),
        patch("backend.app.routes.voice.SessionLocal", return_value=MagicMock()),
    ):
        await voice_agent_ws(ws)
    ws.close.assert_awaited_once_with(code=1008)


@pytest.mark.asyncio
async def test_ws_agent_rejects_oversized_audio():
    from fastapi import WebSocketDisconnect

    reset_rate_limits()
    ws = AsyncMock()
    ws.headers = {"origin": "http://localhost:5173"}
    ws.query_params = {}
    huge_b64 = "A" * (3 * 1024 * 1024)
    ws.receive_json.side_effect = [
        {"type": "auth", "token": "cust-tok"},
        {"type": "audio", "audio_base64": huge_b64},
        WebSocketDisconnect(),
    ]
    cust_user = MagicMock(id=99, role="customer", is_active="Y", token_version=1)
    with (
        patch("backend.app.routes.voice.verify_access_token_and_user", return_value=cust_user),
        patch("backend.app.routes.voice.SessionLocal", return_value=MagicMock()),
    ):
        await voice_agent_ws(ws)

    sent_messages = [call.args[0] for call in ws.send_json.call_args_list]
    assert {"type": "auth_ok"} in sent_messages
    assert any("exceeds size limit" in m.get("message", "") for m in sent_messages)


def test_product_catalog_read_hides_cost_price_and_notes():
    p = Product(id=1, name="Core", product_type="software", sales_price=Decimal("999.00"), cost_price=Decimal("123.00"), notes="secret margin", is_active=True)
    dumped = ProductCatalogRead.model_validate(p).model_dump()
    assert "cost_price" not in dumped
    assert "notes" not in dumped
    assert dumped["sales_price"] == Decimal("999.00")


def test_tool_validate_discount_hides_internal_exception_details():
    bad_db = MagicMock()
    bad_db.query.side_effect = RuntimeError("internal postgres password/schema error")
    res = tool_validate_discount("SAVE20", bad_db)
    assert res["valid"] is False
    assert "internal postgres" not in res["reason"]
    assert res["reason"] == "Could not validate discount code right now."
    bad_db.rollback.assert_called_once()
