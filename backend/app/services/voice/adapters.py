"""2-option STT and TTS adapters (Deepgram/Cartesia primary -> Sarvam fallback)."""
import base64
import httpx

from backend.app.core.config import settings
from backend.app.services.voice.router import LayerProvider, LayerRouter


async def _deepgram_stt(audio_bytes: bytes, mime_type: str = "audio/wav") -> str:
    async with httpx.AsyncClient(timeout=20.0) as client:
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
    async with httpx.AsyncClient(timeout=25.0) as client:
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
    async with httpx.AsyncClient(timeout=25.0) as client:
        res = await client.post(
            "https://api.cartesia.ai/tts/bytes",
            headers={
                "X-API-Key": settings.CARTESIA_API_KEY,
                "Cartesia-Version": "2024-06-10",
                "Content-Type": "application/json",
            },
            json={
                "model_id": "sonic-2",
                "transcript": text,
                "voice": {"mode": "id", "id": "a0e99841-438c-4a64-b679-ae501e7d6091"},
                "output_format": {"container": "wav", "encoding": "pcm_s16le", "sample_rate": 24000},
            },
        )
        res.raise_for_status()
        return base64.b64encode(res.content).decode("ascii")


async def _sarvam_tts(text: str) -> str:
    """Returns base64-encoded WAV audio bytes from Sarvam Bulbul."""
    async with httpx.AsyncClient(timeout=25.0) as client:
        res = await client.post(
            "https://api.sarvam.ai/text-to-speech",
            headers={
                "api-subscription-key": settings.SARVAM_API_KEY,
                "Content-Type": "application/json",
            },
            json={
                "inputs": [text],
                "target_language_code": "en-IN",
                "model": "bulbul:v2",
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
