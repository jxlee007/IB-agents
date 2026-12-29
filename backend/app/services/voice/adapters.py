"""2-option STT and TTS adapters (Deepgram/Cartesia primary -> Sarvam fallback)."""
import base64
import struct
from typing import Optional
import httpx

from backend.app.core.config import settings
from backend.app.services.voice.router import LayerProvider, LayerRouter

_shared_client: Optional[httpx.AsyncClient] = None


def get_http_client() -> httpx.AsyncClient:
    """Return a shared keep-alive AsyncClient so STT/TTS reuse TCP/TLS connections."""
    global _shared_client
    if _shared_client is None or _shared_client.is_closed:
        _shared_client = httpx.AsyncClient(
            timeout=25.0,
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        )
    return _shared_client


async def close_http_client() -> None:
    """Gracefully close the shared AsyncClient during FastAPI shutdown."""
    global _shared_client
    if _shared_client is not None and not _shared_client.is_closed:
        await _shared_client.aclose()
    _shared_client = None


async def _deepgram_stt(audio_bytes: bytes, mime_type: str = "audio/wav") -> str:
    client = get_http_client()
    res = await client.post(
        "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true",
        headers={
            "Authorization": f"Token {settings.DEEPGRAM_API_KEY}",
            "Content-Type": mime_type,
        },
        content=audio_bytes,
    )
    res.raise_for_status()
    data = res.json()
    return data["results"]["channels"][0]["alternatives"][0]["transcript"]


async def _sarvam_stt(audio_bytes: bytes, mime_type: str = "audio/wav") -> str:
    client = get_http_client()
    res = await client.post(
        "https://api.sarvam.ai/speech-to-text",
        headers={"api-subscription-key": settings.SARVAM_API_KEY},
        files={"file": ("audio.wav", audio_bytes, mime_type)},
        data={"model": "saarika:v2.5"},
    )
    res.raise_for_status()
    return res.json().get("transcript", "")


async def _cartesia_tts(text: str) -> str:
    """Returns base64-encoded WAV audio bytes from Cartesia."""
    client = get_http_client()
    res = await client.post(
        "https://api.cartesia.ai/tts/bytes",
        headers={
            "X-API-Key": settings.CARTESIA_API_KEY,
            "Cartesia-Version": "2024-06-10",
            "Content-Type": "application/json",
        },
        json={
            "model_id": "sonic-latest",
            "transcript": text,
            "voice": {"mode": "id", "id": "a0e99841-438c-4a64-b679-ae501e7d6091"},
            "output_format": {"container": "wav", "encoding": "pcm_s16le", "sample_rate": 24000},
        },
    )
    res.raise_for_status()
    raw = bytearray(res.content)
    # Cartesia /tts/bytes returns streaming WAV headers with 0xFFFFFFFF sizes;
    # patch RIFF & data chunk sizes so browsers (Chrome/Brave/Safari) play it reliably.
    if len(raw) >= 44 and raw[:4] == b"RIFF" and raw[8:12] == b"WAVE":
        struct.pack_into("<I", raw, 4, len(raw) - 8)
        data_idx = raw.find(b"data", 12)
        if data_idx != -1 and data_idx + 8 <= len(raw):
            struct.pack_into("<I", raw, data_idx + 4, len(raw) - (data_idx + 8))
    return base64.b64encode(bytes(raw)).decode("ascii")


async def _sarvam_tts(text: str) -> str:
    """Returns base64-encoded WAV audio bytes from Sarvam Bulbul."""
    client = get_http_client()
    res = await client.post(
        "https://api.sarvam.ai/text-to-speech",
        headers={
            "api-subscription-key": settings.SARVAM_API_KEY,
            "Content-Type": "application/json",
        },
        json={
            "inputs": [text],
            "target_language_code": "en-IN",
            "model": "bulbul:v3",
        },
    )
    res.raise_for_status()
    audios = res.json().get("audios") or []
    return audios[0] if audios else ""


stt_router = LayerRouter(
    layer="stt",
    providers=[
        LayerProvider("deepgram", lambda: bool(settings.DEEPGRAM_API_KEY), _deepgram_stt),
        LayerProvider("sarvam", lambda: bool(settings.SARVAM_API_KEY), _sarvam_stt),
    ],
    cooldown_seconds=settings.VOICE_COOLDOWN_SECONDS,
)

tts_router = LayerRouter(
    layer="tts",
    providers=[
        LayerProvider("cartesia", lambda: bool(settings.CARTESIA_API_KEY), _cartesia_tts),
        LayerProvider("sarvam", lambda: bool(settings.SARVAM_API_KEY), _sarvam_tts),
    ],
    cooldown_seconds=settings.VOICE_COOLDOWN_SECONDS,
)
