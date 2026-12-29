"""Zero-credit unit tests for Cartesia WS TTS streaming, Deepgram WS STT streaming, and WS /ws/agent."""
import base64
import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from backend.app.routes.voice import voice_agent_ws
from backend.app.services.voice import streaming
from backend.app.services.voice.router import LayerProvider, LayerRouter


@pytest.mark.asyncio
async def test_stream_cartesia_tts_yields_raw_chunks_and_caches():
    chunk1 = b"\x01\x02" * 100
    chunk2 = b"\x03\x04" * 100
    streaming._static_tts_cache.clear()

    fake_ws = AsyncMock()
    fake_ws.recv.side_effect = [
        json.dumps({"data": base64.b64encode(chunk1).decode("ascii"), "done": False}),
        json.dumps({"data": base64.b64encode(chunk2).decode("ascii"), "done": True}),
    ]
    fake_ctx = AsyncMock()
    fake_ctx.__aenter__.return_value = fake_ws
    fake_ctx.__aexit__.return_value = False

    with (
        patch.object(streaming.settings, "CARTESIA_API_KEY", "test-key"),
        patch("backend.app.services.voice.streaming.websockets.connect", return_value=fake_ctx) as mock_connect,
    ):
        out = [c async for c in streaming.stream_cartesia_tts("Hello from IB Agents.")]
        assert b"".join(out) == chunk1 + chunk2
        assert mock_connect.call_count == 1

        # Second call hits in-memory static cache without opening a new WS
        cached_out = [c async for c in streaming.stream_cartesia_tts("hello from ib agents.")]
        assert b"".join(cached_out) == chunk1 + chunk2
        assert mock_connect.call_count == 1

    streaming._static_tts_cache.clear()


@pytest.mark.asyncio
async def test_layer_router_cooldown_helpers():
    router = LayerRouter(
        layer="tts",
        providers=[
            LayerProvider("cartesia", lambda: True, AsyncMock()),
            LayerProvider("sarvam", lambda: True, AsyncMock()),
        ],
        cooldown_seconds=60,
    )
    assert router.is_available("cartesia") is True
    router.record_failure("cartesia", RuntimeError("ws error"))
    assert router.is_available("cartesia") is False
    assert router.is_available("sarvam") is True


@pytest.mark.asyncio
async def test_ws_agent_streams_turn_meta_before_tts_binary_frames():
    from fastapi import WebSocketDisconnect

    ws = AsyncMock()
    ws.headers = {}
    ws.query_params = {"token": "valid-access-token"}
    ws.receive.side_effect = [
        {"type": "websocket.receive", "text": json.dumps({"type": "text", "text": "Hi", "want_audio": True})},
        {"type": "websocket.disconnect"},
    ]
    ws.receive_json.side_effect = None

    fake_user = MagicMock(id=7, role="customer", is_active="Y", token_version=1)
    fake_db = MagicMock()
    fake_result = {
        "session_id": 99,
        "assistant_message": MagicMock(content="Hello! Which goal matters most?"),
        "spoken_reply": "Hello! Which goal matters most?",
        "tool_calls": [],
        "mode": "local-tools",
    }

    async def _fake_stream(text: str):
        yield b"\x10\x20" * 50
        yield b"\x30\x40" * 50

    with (
        patch("backend.app.routes.voice.verify_access_token_and_user", return_value=fake_user),
        patch("backend.app.routes.voice.SessionLocal", return_value=fake_db),
        patch("backend.app.routes.voice.chat_with_agent", return_value=fake_result),
        patch("backend.app.routes.voice.tts_router.is_available", return_value=True),
        patch("backend.app.routes.voice.stream_cartesia_tts", side_effect=_fake_stream),
    ):
        await voice_agent_ws(ws)

    json_types = [c.args[0]["type"] for c in ws.send_json.await_args_list]
    assert json_types == ["transcript", "turn_meta", "tts_start", "tts_done"]
    assert ws.send_bytes.await_count == 2
    assert fake_db.close.call_count == 2


@pytest.mark.asyncio
async def test_ws_agent_falls_back_to_sarvam_rest_when_cartesia_ws_fails():
    ws = AsyncMock()
    ws.headers = {}
    ws.query_params = {"token": "valid-access-token"}
    ws.receive.side_effect = [
        {"type": "websocket.receive", "text": json.dumps({"type": "text", "text": "Hi", "want_audio": True})},
        {"type": "websocket.disconnect"},
    ]
    ws.receive_json.side_effect = None

    fake_user = MagicMock(id=7, role="customer", is_active="Y", token_version=1)
    fake_db = MagicMock()
    fake_result = {
        "session_id": 100,
        "assistant_message": MagicMock(content="Hello!"),
        "spoken_reply": "Hello!",
        "tool_calls": [],
        "mode": "local-tools",
    }

    async def _failing_stream(text: str):
        if False:
            yield b""
        raise RuntimeError("Cartesia down")

    with (
        patch("backend.app.routes.voice.verify_access_token_and_user", return_value=fake_user),
        patch("backend.app.routes.voice.SessionLocal", return_value=fake_db),
        patch("backend.app.routes.voice.chat_with_agent", return_value=fake_result),
        patch("backend.app.routes.voice.tts_router.is_available", return_value=True),
        patch("backend.app.routes.voice.tts_router.record_failure") as mock_fail,
        patch("backend.app.routes.voice.stream_cartesia_tts", side_effect=_failing_stream),
        patch(
            "backend.app.routes.voice.tts_router.execute",
            new_callable=AsyncMock,
            return_value={"provider": "sarvam", "result": "UklGRg==", "fallback_used": True},
        ),
    ):
        await voice_agent_ws(ws)

    mock_fail.assert_called_once()
    json_types = [c.args[0]["type"] for c in ws.send_json.await_args_list]
    assert "turn_audio" in json_types
    turn_audio_msg = [c.args[0] for c in ws.send_json.await_args_list if c.args[0]["type"] == "turn_audio"][0]
    assert turn_audio_msg["provider"] == "sarvam"
    assert turn_audio_msg["fallback_used"] is True
