"""Tests for independent per-layer 2-option voice fallback router."""
import pytest
from backend.app.services.voice.router import LayerProvider, LayerRouter


@pytest.mark.asyncio
async def test_primary_fails_switches_to_fallback_and_cools_down():
    calls = []

    async def bad_primary(x):
        calls.append("primary")
        raise RuntimeError("429 quota exceeded")

    async def good_fallback(x):
        calls.append("fallback")
        return f"ok:{x}"

    router = LayerRouter(
        layer="tts",
        providers=[
            LayerProvider("cartesia", lambda: True, bad_primary),
            LayerProvider("sarvam", lambda: True, good_fallback),
        ],
        cooldown_seconds=60,
    )

    r1 = await router.execute("hello")
    assert r1["provider"] == "sarvam"
    assert r1["fallback_used"] is True
    assert r1["result"] == "ok:hello"
    assert calls == ["primary", "fallback"]

    # Next call skips cooling-down primary directly
    calls.clear()
    r2 = await router.execute("world")
    assert r2["provider"] == "sarvam"
    assert r2["fallback_used"] is True
    assert calls == ["fallback"]


@pytest.mark.asyncio
async def test_skips_unconfigured_primary():
    async def unused(x):
        raise AssertionError("Should not be called")

    async def fallback(x):
        return f"transcript:{x}"

    router = LayerRouter(
        layer="stt",
        providers=[
            LayerProvider("deepgram", lambda: False, unused),
            LayerProvider("sarvam", lambda: True, fallback),
        ],
    )

    res = await router.execute("clip")
    assert res["provider"] == "sarvam"
    assert res["fallback_used"] is True
    assert res["result"] == "transcript:clip"
