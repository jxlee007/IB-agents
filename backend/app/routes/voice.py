"""Phase 4 Voice router — RBAC-protected status check + hardened /ws/agent bridge."""
import base64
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

router = APIRouter(tags=["Voice Agent"])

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
    """Hardened WebSocket bridge:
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

        session_id = None
        while True:
            msg = await websocket.receive_json()
            if not isinstance(msg, dict):
                continue

            allowed, retry_after = check_rate_limit(f"ws_agent:{user.id}", max_requests=15, window_seconds=60)
            if not allowed:
                await websocket.send_json(
                    {"type": "error", "message": f"Rate limit exceeded. Try again in {retry_after}s."}
                )
                continue

            turn_trace_id = new_trace_id(msg.get("trace_id"))
            trace_token = trace_id_var.set(turn_trace_id)
            try:
                msg_type = msg.get("type", "text")
                stt_provider = None
                stt_res = None

                if msg_type == "audio":
                    audio_b64 = msg.get("audio_base64", "")
                    if not isinstance(audio_b64, str) or len(audio_b64) > _MAX_AUDIO_B64_LEN:
                        await websocket.send_json({"type": "error", "message": "Audio payload exceeds size limit."})
                        continue
                    try:
                        audio_bytes = base64.b64decode(audio_b64, validate=True)
                    except Exception:
                        await websocket.send_json({"type": "error", "message": "Invalid base64 audio payload."})
                        continue
                    if len(audio_bytes) > settings.MAX_WS_AUDIO_BYTES:
                        await websocket.send_json({"type": "error", "message": "Audio payload exceeds size limit."})
                        continue
                    mime_type = msg.get("mime_type", "audio/wav")
                    with trace_span("voice.stt", mime_type=mime_type):
                        stt_res = await stt_router.execute(audio_bytes, mime_type)
                    user_text = stt_res["result"]
                    stt_provider = stt_res["provider"]
                else:
                    user_text = (msg.get("text") or "").strip()

                if not user_text:
                    continue

                with trace_span("voice.agent_turn", user_id=user.id, msg_type=msg_type):
                    result = chat_with_agent(user_text, user, db, session_id=session_id)
                session_id = result["session_id"]
                reply_text = result["assistant_message"].content
                spoken_reply = result.get("spoken_reply") or reply_text[:160]

                audio_out = None
                tts_provider = None
                tts_fallback_used = False
                if msg.get("want_audio", True):
                    try:
                        with trace_span("voice.tts", chars=len(spoken_reply)):
                            tts_res = await tts_router.execute(spoken_reply)
                        audio_out = tts_res["result"]
                        tts_provider = tts_res["provider"]
                        tts_fallback_used = bool(tts_res.get("fallback_used"))
                    except RuntimeError:
                        audio_out = None

                await websocket.send_json(
                    {
                        "type": "turn",
                        "trace_id": turn_trace_id,
                        "session_id": session_id,
                        "transcript": user_text,
                        "reply": reply_text,
                        "spoken_reply": spoken_reply,
                        "tool_calls": [
                            {"tool_name": tc["tool_name"], "summary": tc["summary"]}
                            for tc in (result.get("tool_calls") or [])
                        ],
                        "audio_base64": audio_out,
                        "providers": {
                            "stt": stt_provider,
                            "llm": result["mode"],
                            "tts": tts_provider,
                        },
                        "fallback_used": {
                            "stt": bool(stt_res.get("fallback_used")) if stt_res else False,
                            "tts": tts_fallback_used,
                        },
                    }
                )
            finally:
                trace_id_var.reset(trace_token)
    except WebSocketDisconnect:
        pass
    finally:
        db.close()
