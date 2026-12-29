"""Tier 1 zero-token tests: mocked httpx adapters, WS /ws/agent, quote math, and spoken-vs-visual split."""
import base64
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from backend.app.models.discount import DiscountRule
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.variant import ProductVariant
from backend.app.routes.voice import voice_agent_ws
from backend.app.services.agent_service import MAX_SPOKEN_CHARS, _make_spoken_summary
from backend.app.services.agent_tools import tool_calculate_quote, tool_list_catalog
from backend.app.services.voice import adapters


def _make_response(status_code: int, json_data=None, content: bytes = b""):
    req = httpx.Request("POST", "https://example.test/api")
    if json_data is not None:
        return httpx.Response(status_code, json=json_data, request=req)
    return httpx.Response(status_code, content=content, request=req)


@pytest.mark.asyncio
async def test_deepgram_stt_handles_429_500_timeout():
    for exc_or_resp in (
        _make_response(429, {"error": "rate limited"}),
        _make_response(500, {"error": "server error"}),
    ):
        mock_client = AsyncMock()
        mock_client.post.return_value = exc_or_resp
        mock_client.__aenter__.return_value = mock_client
        with patch.object(adapters.httpx, "AsyncClient", return_value=mock_client):
            with pytest.raises(httpx.HTTPStatusError):
                await adapters._deepgram_stt(b"audio-bytes", "audio/wav")

    mock_timeout = AsyncMock()
    mock_timeout.post.side_effect = httpx.TimeoutException("timed out")
    mock_timeout.__aenter__.return_value = mock_timeout
    with patch.object(adapters.httpx, "AsyncClient", return_value=mock_timeout):
        with pytest.raises(httpx.TimeoutException):
            await adapters._deepgram_stt(b"audio-bytes", "audio/wav")


@pytest.mark.asyncio
async def test_sarvam_tts_empty_audio_returns_empty_string():
    mock_client = AsyncMock()
    mock_client.post.return_value = _make_response(200, {"audios": []})
    mock_client.__aenter__.return_value = mock_client
    with patch.object(adapters.httpx, "AsyncClient", return_value=mock_client):
        result = await adapters._sarvam_tts("hello world")
    assert result == ""


@pytest.mark.asyncio
async def test_cartesia_tts_encodes_wav_base64():
    raw_wav = b"RIFFdemo"
    mock_client = AsyncMock()
    mock_client.post.return_value = _make_response(200, content=raw_wav)
    mock_client.__aenter__.return_value = mock_client
    with patch.object(adapters.httpx, "AsyncClient", return_value=mock_client):
        result = await adapters._cartesia_tts("hello")
    assert base64.b64decode(result) == raw_wav


@pytest.mark.asyncio
async def test_ws_agent_rejects_bad_jwt_with_1008():
    ws = AsyncMock()
    ws.headers = {}
    ws.query_params = {"token": "invalid.jwt.token"}
    await voice_agent_ws(ws)
    ws.accept.assert_awaited_once()
    ws.send_json.assert_awaited_once()
    sent = ws.send_json.call_args.args[0]
    assert sent["type"] == "error"
    ws.close.assert_awaited_once_with(code=1008)


@pytest.mark.asyncio
async def test_ws_agent_want_audio_false_skips_tts():
    from fastapi import WebSocketDisconnect

    ws = AsyncMock()
    ws.headers = {}
    ws.query_params = {"token": "valid-access-token"}
    ws.receive_json.side_effect = [
        {"type": "text", "text": "List plans", "want_audio": False},
        WebSocketDisconnect(),
    ]

    fake_user = MagicMock(id=7, role="customer", is_active="Y", token_version=1)
    fake_db = MagicMock()

    fake_result = {
        "session_id": 42,
        "assistant_message": MagicMock(content="Full visual table of plans."),
        "spoken_reply": "I found 2 active plans on screen.",
        "tool_calls": [{"tool_name": "list_catalog", "summary": "2 plans", "data": {}}],
        "mode": "local-tools",
    }

    with (
        patch("backend.app.routes.voice.verify_access_token_and_user", return_value=fake_user),
        patch("backend.app.routes.voice.SessionLocal", return_value=fake_db),
        patch("backend.app.routes.voice.chat_with_agent", return_value=fake_result),
        patch("backend.app.routes.voice.tts_router.execute", new_callable=AsyncMock) as mock_tts,
    ):
        await voice_agent_ws(ws)

    mock_tts.assert_not_awaited()
    assert ws.send_json.await_count == 2
    assert ws.send_json.await_args_list[0].args[0]["type"] == "transcript"
    assert ws.send_json.await_args_list[1].args[0]["type"] == "turn"
    payload = ws.send_json.call_args.args[0]
    assert payload["type"] == "turn"
    assert payload["session_id"] == 42
    assert payload["audio_base64"] is None
    assert payload["spoken_reply"] == "I found 2 active plans on screen."
    assert payload["providers"]["tts"] is None
    assert fake_db.close.call_count == 2


def test_spoken_summary_truncates_to_budget():
    long_text = "### Heading\n- First sentence here. Second sentence follows. " + ("Extra details " * 30)
    spoken = _make_spoken_summary(long_text)
    assert len(spoken) <= MAX_SPOKEN_CHARS
    assert "###" not in spoken


def test_calculate_quote_exact_decimal_math(db_session):
    prod = Product(name="Test Quote Suite", product_type="software", sales_price=Decimal("1000.00"), cost_price=Decimal("200.00"), is_active=True)
    db_session.add(prod)
    db_session.flush()

    plan = Plan(product_id=prod.id, name="Test Quote Suite Yearly", price=Decimal("1000.00"), billing_period="yearly", is_active=True)
    var = ProductVariant(product_id=prod.id, sku="TQS-US", name="Test Quote Suite — US", price_delta=Decimal("250.00"), is_active=True)
    disc = DiscountRule(
        code="QTEST20",
        name="20% Quote Test",
        rule_type="percent",
        discount_value=Decimal("20.00"),
        applies_to="subscription",
        valid_from=date.today() - timedelta(days=1),
        valid_to=date.today() + timedelta(days=10),
        usage_limit=50,
        times_used=0,
        is_active=True,
    )
    db_session.add_all([plan, var, disc])
    db_session.commit()

    # (1000 + 250) * 2 = 2500 subtotal; 20% discount = 500; taxable = 2000; 18% tax = 360; total = 2360
    quote = tool_calculate_quote(
        db_session,
        product_query="test quote suite",
        billing_period="yearly",
        region="US",
        discount_code="QTEST20",
        quantity=2,
    )
    assert quote["ok"] is True
    assert quote["subtotal"] == 2500.0
    assert quote["discount_amount"] == 500.0
    assert quote["tax_amount"] == 360.0
    assert quote["total"] == 2360.0

    filtered = tool_list_catalog(db_session, product_query="test quote suite", billing_period="yearly", region="US")
    assert len(filtered["products"]) == 1
    assert len(filtered["plans"]) == 1
    assert len(filtered["variants"]) == 1
    assert filtered["variants"][0]["sku"] == "TQS-US"
