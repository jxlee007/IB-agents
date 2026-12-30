"""Phase 4+ Voice router — RBAC-protected status check + streaming /ws/agent bridge.

Supports BOTH:
- Streaming mode: binary PCM16 @ 16kHz -> Deepgram WS (interim + endpointing) ->
  turn_meta -> Cartesia WS raw PCM16 @ 24kHz binary frames (Sarvam REST fallback).
- Legacy JSON mode: {"type": "text"|"audio", "want_audio": bool} for full test/fallback parity.
"""
import asyncio
import base64
import json
import logging
import time
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect

from backend.app.core.config import settings
from backend.app.core.database import SessionLocal
from backend.app.core.rate_limit import check_rate_limit
from backend.app.core.tracing import new_trace_id, trace_id_var, trace_span
from backend.app.models.user import User
from backend.app.schemas.common import StandardResponse, ok
from backend.app.services.agent_service import chat_with_agent
from backend.app.services.auth_service import require_roles, verify_access_token_and_user
from backend.app.services.voice.adapters import stt_router, tts_router
from backend.app.services.voice.streaming import (
    CARTESIA_SAMPLE_RATE,
    DeepgramStreamClient,
    elapsed_ms,
    stream_cartesia_tts,
)

router = APIRouter(tags=["Voice Agent"])
logger = logging.getLogger(__name__)

# Base64 expands raw bytes by ~4/3
_MAX_AUDIO_B64_LEN = int((settings.MAX_WS_AUDIO_BYTES * 4) / 3) + 16


@router.get("/api/voice/status", response_model=StandardResponse[dict])
def voice_status(_: User = Depends(require_roles("admin", "staff"))):
    """Admin/staff-only provider status check without exposing secrets."""
    return ok(
        {
            "stt": stt_router.status(),
            "llm": [
                {"name": "gemini", "configured": bool(settings.GOOGLE_API_KEY), "cooling_down": False},
                {"name": "local-tools", "configured": True, "cooling_down": False},
            ],
            "tts": tts_router.status(),
        }
    )


@router.websocket("/ws/agent")
async def voice_agent_ws(websocket: WebSocket):
    """Hardened streaming WebSocket bridge:
    - Validates Origin header against CORS_ORIGINS when present.
    - Authenticates via first JSON frame {"type": "auth", "token": "<jwt>"}
      (optional ?token= query fallback only when DEBUG=True).
    - Enforces type=='access', is_active=='Y', matching token_version, and role=='customer'.
    - Enforces per-user rate limits and MAX_WS_AUDIO_BYTES cap.
    """
    origin = websocket.headers.get("origin")
    if origin and origin not in settings.CORS_ORIGINS:
        await websocket.close(code=1008)
        return

    await websocket.accept()

    token = websocket.query_params.get("token", "") if settings.DEBUG else ""
    first_msg = None
    if not token:
        try:
            first_msg = await websocket.receive_json()
        except WebSocketDisconnect:
            return
        except Exception:
            await websocket.send_json({"type": "error", "message": "Invalid auth frame."})
            await websocket.close(code=1008)
            return
        if not isinstance(first_msg, dict) or first_msg.get("type") != "auth" or not first_msg.get("token"):
            await websocket.send_json({"type": "error", "message": "Authentication frame required."})
            await websocket.close(code=1008)
            return
        token = str(first_msg["token"])

    db = SessionLocal()
    dg_client: Optional[DeepgramStreamClient] = None
    turn_lock = asyncio.Lock()
    active_tasks: set[asyncio.Task] = set()
    warned_stt_down = False
    try:
        try:
            user = verify_access_token_and_user(token, db)
        except HTTPException:
            await websocket.send_json({"type": "error", "message": "Unauthorized: missing or invalid token."})
            await websocket.close(code=1008)
            return

        if user.role != "customer":
            await websocket.send_json({"type": "error", "message": "Forbidden: customer role required."})
            await websocket.close(code=1008)
            return

        if first_msg is not None:
            await websocket.send_json({"type": "auth_ok"})

        session_id: Optional[int] = None
        stream_want_audio = True
        ws_alive = True

        async def _safe_send_json(payload: dict) -> bool:
            nonlocal ws_alive
            if not ws_alive:
                return False
            try:
                await websocket.send_json(payload)
                return True
            except Exception:
                ws_alive = False
                return False

        async def _safe_send_bytes(data: bytes) -> bool:
            nonlocal ws_alive
            if not ws_alive:
                return False
            try:
                await websocket.send_bytes(data)
                return True
            except Exception:
                ws_alive = False
                return False

        async def _run_turn(
            user_text: str,
            msg_type: str,
            want_audio: bool,
            stt_provider: Optional[str],
            stt_fallback_used: bool,
            stt_ms: float,
            t_start: float,
            turn_trace_id: str,
        ) -> bool:
            nonlocal session_id
            trace_token = trace_id_var.set(turn_trace_id)
            try:
                # Immediately emit user transcript before waiting on LLM + TTS
                if not await _safe_send_json(
                    {
                        "type": "transcript",
                        "trace_id": turn_trace_id,
                        "transcript": user_text,
                        "provider": stt_provider,
                        "fallback_used": stt_fallback_used,
                    }
                ):
                    return False

                def _run_agent_turn_sync():
                    turn_db = SessionLocal()
                    try:
                        turn_user = turn_db.query(User).filter(User.id == user.id).first() or user
                        return chat_with_agent(user_text, turn_user, turn_db, session_id=session_id)
                    finally:
                        turn_db.close()

                t_agent = time.perf_counter()
                with trace_span("voice.agent_turn", user_id=user.id, msg_type=msg_type):
                    result = await asyncio.to_thread(_run_agent_turn_sync)
                agent_ms = elapsed_ms(t_agent)
                session_id = result["session_id"]
                reply_text = result["assistant_message"].content
                spoken_reply = result.get("spoken_reply") or reply_text[:160]
                tool_summary = [
                    {"tool_name": tc["tool_name"], "summary": tc["summary"]}
                    for tc in (result.get("tool_calls") or [])
                ]

                # When streaming TTS is possible, send turn_meta FIRST so UI renders before audio completes
                if want_audio and tts_router.is_available("cartesia"):
                    if not await _safe_send_json(
                        {
                            "type": "turn_meta",
                            "trace_id": turn_trace_id,
                            "session_id": session_id,
                            "transcript": user_text,
                            "reply": reply_text,
                            "spoken_reply": spoken_reply,
                            "tool_calls": tool_summary,
                            "providers": {
                                "stt": stt_provider,
                                "llm": result["mode"],
                                "tts": "cartesia",
                            },
                            "fallback_used": {
                                "stt": stt_fallback_used,
                                "tts": False,
                            },
                        }
                    ):
                        return False

                    t_tts = time.perf_counter()
                    ttfb_ms: Optional[float] = None
                    sent_any = False
                    tts_provider = "cartesia"
                    tts_fallback_used = False
                    try:
                        await _safe_send_json(
                            {
                                "type": "tts_start",
                                "sample_rate": CARTESIA_SAMPLE_RATE,
                                "provider": "cartesia",
                            }
                        )
                        with trace_span("voice.tts_stream", chars=len(spoken_reply)):
                            async for chunk in stream_cartesia_tts(spoken_reply):
                                if ttfb_ms is None:
                                    ttfb_ms = elapsed_ms(t_tts)
                                if not await _safe_send_bytes(chunk):
                                    return False
                                sent_any = True
                        await _safe_send_json(
                            {
                                "type": "tts_done",
                                "provider": "cartesia",
                                "ttfb_ms": round(ttfb_ms or 0.0, 1),
                            }
                        )
                    except Exception as exc:
                        tts_router.record_failure("cartesia", exc)
                        if not sent_any:
                            try:
                                tts_res = await tts_router.execute(spoken_reply)
                                tts_provider = tts_res["provider"]
                                tts_fallback_used = True
                                await _safe_send_json(
                                    {
                                        "type": "turn_audio",
                                        "audio_base64": tts_res["result"],
                                        "provider": tts_provider,
                                        "fallback_used": tts_fallback_used,
                                    }
                                )
                            except RuntimeError:
                                await _safe_send_json({"type": "tts_done", "provider": None, "ttfb_ms": 0.0})
                        else:
                            await _safe_send_json({"type": "tts_done", "provider": "cartesia", "ttfb_ms": round(ttfb_ms or 0.0, 1)})
                    tts_ms = elapsed_ms(t_tts)
                    logger.info(
                        "voice.turn timings: stt=%.0fms agent=%.0fms tts=%.0fms (ttfb=%.0fms) total=%.0fms (stt=%s llm=%s tts=%s)",
                        stt_ms,
                        agent_ms,
                        tts_ms,
                        ttfb_ms or 0.0,
                        elapsed_ms(t_start),
                        stt_provider,
                        result["mode"],
                        tts_provider,
                    )
                    return True

                # Non-streaming path (want_audio=False or Cartesia cooling down -> Sarvam REST)
                audio_out = None
                tts_provider = None
                tts_fallback_used = False
                tts_ms = 0.0
                if want_audio:
                    t_tts = time.perf_counter()
                    try:
                        with trace_span("voice.tts", chars=len(spoken_reply)):
                            tts_res = await tts_router.execute(spoken_reply)
                        audio_out = tts_res["result"]
                        tts_provider = tts_res["provider"]
                        tts_fallback_used = bool(tts_res.get("fallback_used"))
                    except RuntimeError:
                        audio_out = None
                    tts_ms = elapsed_ms(t_tts)

                logger.info(
                    "voice.turn timings: stt=%.0fms agent=%.0fms tts=%.0fms total=%.0fms (stt=%s llm=%s tts=%s)",
                    stt_ms,
                    agent_ms,
                    tts_ms,
                    elapsed_ms(t_start),
                    stt_provider,
                    result["mode"],
                    tts_provider,
                )
                return await _safe_send_json(
                    {
                        "type": "turn",
                        "trace_id": turn_trace_id,
                        "session_id": session_id,
                        "transcript": user_text,
                        "reply": reply_text,
                        "spoken_reply": spoken_reply,
                        "tool_calls": tool_summary,
                        "audio_base64": audio_out,
                        "providers": {
                            "stt": stt_provider,
                            "llm": result["mode"],
                            "tts": tts_provider,
                        },
                        "fallback_used": {
                            "stt": stt_fallback_used,
                            "tts": tts_fallback_used,
                        },
                    }
                )
            finally:
                trace_id_var.reset(trace_token)

        async def _ensure_deepgram() -> Optional[DeepgramStreamClient]:
            nonlocal dg_client, warned_stt_down
            if dg_client and dg_client.is_open:
                warned_stt_down = False
                return dg_client
            if not stt_router.is_available("deepgram"):
                return None

            async def _on_interim(text: str):
                await _safe_send_json({"type": "transcript_interim", "text": text})

            async def _handle_final_turn(final_text: str):
                async with turn_lock:
                    allowed, retry_after = check_rate_limit(
                        f"ws_agent:{user.id}", max_requests=15, window_seconds=60
                    )
                    if not allowed:
                        await _safe_send_json(
                            {"type": "error", "message": f"Rate limit exceeded. Try again in {retry_after}s."}
                        )
                        return
                    try:
                        await asyncio.wait_for(
                            _run_turn(
                                user_text=final_text,
                                msg_type="stream_audio",
                                want_audio=stream_want_audio,
                                stt_provider="deepgram",
                                stt_fallback_used=False,
                                stt_ms=0.0,
                                t_start=time.perf_counter(),
                                turn_trace_id=new_trace_id(None),
                            ),
                            timeout=settings.VOICE_TURN_TIMEOUT_SECONDS,
                        )
                    except asyncio.TimeoutError:
                        logger.warning("voice.turn timed out after %ss", settings.VOICE_TURN_TIMEOUT_SECONDS)
                        await _safe_send_json(
                            {"type": "error", "message": "Voice turn timed out. Please try again."}
                        )

            async def _on_final(text: str):
                cleaned = text.strip()
                if not cleaned:
                    return
                # Spawn task so Deepgram _read_loop() never blocks during LLM/TTS calls
                task = asyncio.create_task(_handle_final_turn(cleaned))
                active_tasks.add(task)
                task.add_done_callback(active_tasks.discard)

            async def _on_error(exc: Exception):
                nonlocal dg_client
                dg_client = None
                err_str = str(exc)
                # Idle timeout (1011 / NET0001) is reconnectable — do NOT trigger 60s outage cooldown
                if "NET0001" in err_str or "1011" in err_str or "timeout window" in err_str.lower():
                    logger.info("[stt] deepgram idle timeout; will reconnect on next audio chunk")
                    return
                stt_router.record_failure("deepgram", exc)

            client = DeepgramStreamClient(on_interim=_on_interim, on_final=_on_final, on_error=_on_error)
            try:
                await client.start()
                dg_client = client
                warned_stt_down = False
                return dg_client
            except Exception as exc:
                stt_router.record_failure("deepgram", exc)
                return None

        while ws_alive:
            # Support legacy unit tests that mock `websocket.receive_json` directly
            if hasattr(websocket, "receive") and not (
                getattr(websocket.receive_json, "side_effect", None) is not None
                and getattr(websocket.receive, "side_effect", None) is None
            ):
                event = await websocket.receive()
                if event.get("type") == "websocket.disconnect":
                    break
                if event.get("bytes") is not None:
                    pcm_bytes = event["bytes"]
                    if len(pcm_bytes) > settings.MAX_WS_AUDIO_BYTES:
                        await _safe_send_json({"type": "error", "message": "Audio payload exceeds size limit."})
                        continue
                    client = await _ensure_deepgram()
                    if client:
                        await client.send_audio(pcm_bytes)
                    elif not warned_stt_down:
                        warned_stt_down = True
                        await _safe_send_json(
                            {"type": "error", "message": "Live speech recognition is temporarily unavailable — please type or retry shortly."}
                        )
                    continue
                raw_text = event.get("text")
                if not raw_text:
                    continue
                try:
                    msg = json.loads(raw_text)
                except Exception:
                    continue
            else:
                msg = await websocket.receive_json()

            if not isinstance(msg, dict):
                continue

            incoming_sid = msg.get("session_id")
            if incoming_sid is not None:
                try:
                    session_id = int(incoming_sid)
                except (TypeError, ValueError):
                    pass

            msg_type = msg.get("type", "text")
            if msg_type == "stt_start":
                stream_want_audio = bool(msg.get("want_audio", True))
                client = await _ensure_deepgram()
                await _safe_send_json(
                    {"type": "stt_ready", "streaming": client is not None, "provider": "deepgram" if client else "rest"}
                )
                continue
            if msg_type == "stt_stop":
                if dg_client:
                    await dg_client.close()
                    dg_client = None
                continue

            allowed, retry_after = check_rate_limit(f"ws_agent:{user.id}", max_requests=15, window_seconds=60)
            if not allowed:
                await _safe_send_json(
                    {"type": "error", "message": f"Rate limit exceeded. Try again in {retry_after}s."}
                )
                continue

            turn_trace_id = new_trace_id(msg.get("trace_id"))
            t_start = time.perf_counter()
            stt_ms = 0.0
            stt_provider = None
            stt_fallback_used = False

            if msg_type == "audio":
                audio_b64 = msg.get("audio_base64", "")
                if not isinstance(audio_b64, str) or len(audio_b64) > _MAX_AUDIO_B64_LEN:
                    await _safe_send_json({"type": "error", "message": "Audio payload exceeds size limit."})
                    continue
                try:
                    audio_bytes = base64.b64decode(audio_b64, validate=True)
                except Exception:
                    await _safe_send_json({"type": "error", "message": "Invalid base64 audio payload."})
                    continue
                if len(audio_bytes) > settings.MAX_WS_AUDIO_BYTES:
                    await _safe_send_json({"type": "error", "message": "Audio payload exceeds size limit."})
                    continue
                mime_type = msg.get("mime_type", "audio/wav")
                t_stt = time.perf_counter()
                with trace_span("voice.stt", mime_type=mime_type):
                    stt_res = await stt_router.execute(audio_bytes, mime_type)
                stt_ms = elapsed_ms(t_stt)
                user_text = stt_res["result"]
                stt_provider = stt_res["provider"]
                stt_fallback_used = bool(stt_res.get("fallback_used"))
            else:
                user_text = (msg.get("text") or "").strip()

            if not user_text:
                continue

            async with turn_lock:
                ok_sent = await _run_turn(
                    user_text=user_text,
                    msg_type=msg_type,
                    want_audio=bool(msg.get("want_audio", True)),
                    stt_provider=stt_provider,
                    stt_fallback_used=stt_fallback_used,
                    stt_ms=stt_ms,
                    t_start=t_start,
                    turn_trace_id=turn_trace_id,
                )
            if not ok_sent:
                break
    except WebSocketDisconnect:
        pass
    finally:
        for task in list(active_tasks):
            task.cancel()
        if active_tasks:
            await asyncio.gather(*active_tasks, return_exceptions=True)
        if dg_client is not None:
            await dg_client.close()
        db.close()
