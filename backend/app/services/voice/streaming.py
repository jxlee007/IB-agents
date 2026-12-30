"""WebSocket streaming adapters for Cartesia TTS and Deepgram STT.

Zero extra packages required — uses already-installed `websockets` (14.x).
Shares cooldown state with REST `stt_router` / `tts_router` so fallbacks stay unified.
"""
import asyncio
import base64
import json
import logging
import time
import uuid
from collections import OrderedDict
from typing import AsyncIterator, Awaitable, Callable, Optional
from urllib.parse import urlencode

import websockets

from backend.app.core.config import settings

logger = logging.getLogger(__name__)

CARTESIA_WS_URL = "wss://api.cartesia.ai/tts/websocket"
CARTESIA_VERSION = "2024-06-10"
CARTESIA_VOICE_ID = "a0e99841-438c-4a64-b679-ae501e7d6091"
CARTESIA_SAMPLE_RATE = 24000

DEEPGRAM_WS_URL = "wss://api.deepgram.com/v1/listen"
DEEPGRAM_SAMPLE_RATE = 16000

# Bounded LRU in-memory cache for repeated short phrases (saves Cartesia free-tier chars)
_MAX_CACHE_ENTRIES = 32
_MAX_CACHE_TEXT_LEN = 120
_static_tts_cache: OrderedDict[str, bytes] = OrderedDict()


def _cache_put(key: str, value: bytes) -> None:
    if not key or not value:
        return
    if key in _static_tts_cache:
        _static_tts_cache.move_to_end(key)
    _static_tts_cache[key] = value
    while len(_static_tts_cache) > _MAX_CACHE_ENTRIES:
        _static_tts_cache.popitem(last=False)


def _cache_key(text: str) -> str:
    return " ".join((text or "").strip().lower().split())


async def stream_cartesia_tts(text: str) -> AsyncIterator[bytes]:
    """Yield raw PCM16 (24kHz mono) audio bytes as Cartesia generates them."""
    normalized = _cache_key(text)
    if normalized and normalized in _static_tts_cache:
        _static_tts_cache.move_to_end(normalized)
        cached = _static_tts_cache[normalized]
        # Yield cached audio immediately in ~0.1s slices (4800 bytes @ 24kHz PCM16)
        chunk_size = 4800
        for i in range(0, len(cached), chunk_size):
            yield cached[i : i + chunk_size]
        return

    qs = urlencode(
        {
            "api_key": settings.CARTESIA_API_KEY,
            "cartesia_version": CARTESIA_VERSION,
        }
    )
    url = f"{CARTESIA_WS_URL}?{qs}"
    payload = {
        "context_id": f"ib-{uuid.uuid4().hex[:12]}",
        "model_id": "sonic-latest",
        "transcript": text,
        "voice": {"mode": "id", "id": CARTESIA_VOICE_ID},
        "output_format": {
            "container": "raw",
            "encoding": "pcm_s16le",
            "sample_rate": CARTESIA_SAMPLE_RATE,
        },
        "continue": False,
    }

    collected = bytearray() if (normalized and len(text) <= _MAX_CACHE_TEXT_LEN) else None
    async with websockets.connect(url, open_timeout=10, close_timeout=3, max_size=4 * 1024 * 1024) as ws:
        await ws.send(json.dumps(payload))
        while True:
            raw_msg = await asyncio.wait_for(ws.recv(), timeout=15)
            if isinstance(raw_msg, bytes):
                if collected is not None:
                    collected.extend(raw_msg)
                yield raw_msg
                continue
            msg = json.loads(raw_msg)
            if msg.get("type") == "error" or msg.get("error"):
                raise RuntimeError(f"Cartesia WS error: {msg.get('error') or msg.get('message')}")
            audio_b64 = msg.get("data")
            if audio_b64:
                chunk = base64.b64decode(audio_b64)
                if collected is not None:
                    collected.extend(chunk)
                yield chunk
            if msg.get("done"):
                break

    if collected and normalized:
        _cache_put(normalized, bytes(collected))


class DeepgramStreamClient:
    """Persistent per-session Deepgram Nova-3 streaming STT client."""

    def __init__(
        self,
        on_interim: Callable[[str], Awaitable[None]],
        on_final: Callable[[str], Awaitable[None]],
        on_error: Optional[Callable[[Exception], Awaitable[None]]] = None,
        endpointing_ms: int = 350,
    ):
        self.on_interim = on_interim
        self.on_final = on_final
        self.on_error = on_error
        self.endpointing_ms = endpointing_ms
        self._ws = None
        self._reader_task: Optional[asyncio.Task] = None
        self._keepalive_task: Optional[asyncio.Task] = None
        self._closed = False
        self._last_activity = time.monotonic()
        self._buffer: list[str] = []

    @property
    def is_open(self) -> bool:
        return self._ws is not None and not self._closed

    async def start(self) -> None:
        qs = urlencode(
            {
                "model": "nova-3",
                "encoding": "linear16",
                "sample_rate": str(DEEPGRAM_SAMPLE_RATE),
                "channels": "1",
                "smart_format": "true",
                "interim_results": "true",
                "endpointing": str(self.endpointing_ms),
                "utterance_end_ms": "1000",
            }
        )
        url = f"{DEEPGRAM_WS_URL}?{qs}"
        self._ws = await websockets.connect(
            url,
            additional_headers={"Authorization": f"Token {settings.DEEPGRAM_API_KEY}"},
            open_timeout=10,
            close_timeout=3,
        )
        self._closed = False
        self._last_activity = time.monotonic()
        self._buffer.clear()
        self._reader_task = asyncio.create_task(self._read_loop())
        self._keepalive_task = asyncio.create_task(self._keepalive_loop())
        logger.debug("DeepgramStreamClient connected (nova-3, linear16 %dHz)", DEEPGRAM_SAMPLE_RATE)

    async def send_audio(self, pcm_bytes: bytes) -> None:
        if not self._ws or self._closed or not pcm_bytes:
            return
        self._last_activity = time.monotonic()
        await self._ws.send(pcm_bytes)

    async def _keepalive_loop(self) -> None:
        """Send Deepgram KeepAlive every ~5s when idle (prevents NET0001 10s disconnects)."""
        try:
            while not self._closed and self._ws is not None:
                await asyncio.sleep(4.5)
                if self._closed or self._ws is None:
                    break
                if time.monotonic() - self._last_activity >= 4.0:
                    try:
                        await self._ws.send(json.dumps({"type": "KeepAlive"}))
                        self._last_activity = time.monotonic()
                    except Exception:
                        break
        except asyncio.CancelledError:
            return

    async def _flush_buffer(self) -> None:
        full_text = " ".join(part for part in self._buffer if part).strip()
        self._buffer.clear()
        if full_text:
            await self.on_final(full_text)

    async def _read_loop(self) -> None:
        try:
            async for raw_msg in self._ws:
                if not isinstance(raw_msg, str):
                    continue
                msg = json.loads(raw_msg)
                mtype = msg.get("type")
                if mtype == "UtteranceEnd":
                    if self._buffer:
                        await self._flush_buffer()
                    continue
                if mtype != "Results":
                    continue
                alts = (msg.get("channel") or {}).get("alternatives") or []
                transcript = (alts[0].get("transcript") if alts else "") or ""
                is_final = bool(msg.get("is_final"))
                speech_final = bool(msg.get("speech_final"))

                if is_final:
                    if transcript.strip():
                        self._buffer.append(transcript.strip())
                    if speech_final and self._buffer:
                        await self._flush_buffer()
                    elif self._buffer:
                        await self.on_interim(" ".join(self._buffer))
                elif transcript.strip():
                    combined = " ".join(self._buffer + [transcript.strip()])
                    await self.on_interim(combined)
        except asyncio.CancelledError:
            return
        except Exception as exc:
            if not self._closed and self.on_error:
                await self.on_error(exc)
        finally:
            self._closed = True

    async def close(self) -> None:
        if self._closed and self._ws is None:
            return
        self._closed = True
        if self._keepalive_task is not None and not self._keepalive_task.done():
            self._keepalive_task.cancel()
            try:
                await self._keepalive_task
            except (asyncio.CancelledError, Exception):
                pass
            self._keepalive_task = None
        if self._ws is not None:
            try:
                await self._ws.send(json.dumps({"type": "CloseStream"}))
            except Exception:
                pass
            try:
                await self._ws.close()
            except Exception:
                pass
            self._ws = None
        if self._reader_task is not None and not self._reader_task.done():
            self._reader_task.cancel()
            try:
                await self._reader_task
            except (asyncio.CancelledError, Exception):
                pass
            self._reader_task = None
        self._buffer.clear()


def elapsed_ms(t0: float) -> float:
    return (time.perf_counter() - t0) * 1000.0
