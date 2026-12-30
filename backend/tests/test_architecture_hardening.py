"""Unit tests for Phase 1-5 architecture hardening (LRU cache, router contract, rate-limit seam, jobs CLI)."""
from unittest.mock import MagicMock

from backend.app.core.rate_limit import InMemoryRateLimitBackend, set_rate_limit_backend, check_rate_limit, reset_rate_limits
from backend.app.main import app
from backend.app.services.voice import streaming


def test_tts_cache_evicts_lru_instead_of_freezing():
    streaming._static_tts_cache.clear()
    try:
        for i in range(streaming._MAX_CACHE_ENTRIES):
            streaming._cache_put(f"phrase-{i}", b"x" * 10)
        # Touch oldest entry so phrase-1 becomes the least recently used
        streaming._cache_put("phrase-0", b"x" * 10)
        # Insert one more — should evict phrase-1, keeping phrase-0 and new entry
        streaming._cache_put("phrase-new", b"y" * 10)

        assert len(streaming._static_tts_cache) == streaming._MAX_CACHE_ENTRIES
        assert "phrase-0" in streaming._static_tts_cache
        assert "phrase-new" in streaming._static_tts_cache
        assert "phrase-1" not in streaming._static_tts_cache
    finally:
        streaming._static_tts_cache.clear()


def test_variants_router_standardized_under_api_prefix():
    paths = {route.path for route in app.routes}
    assert "/api/products/attributes" in paths
    assert "/api/products/{product_id}/variants" in paths


def test_rate_limit_backend_seam_swappable():
    original = InMemoryRateLimitBackend()
    custom = MagicMock()
    custom.check_and_increment.return_value = (False, 42)
    try:
        set_rate_limit_backend(custom)
        allowed, retry_after = check_rate_limit("k", max_requests=1, window_seconds=60)
        assert (allowed, retry_after) == (False, 42)
        custom.check_and_increment.assert_called_once()
        reset_rate_limits()
        custom.reset.assert_called_once()
    finally:
        set_rate_limit_backend(original)
