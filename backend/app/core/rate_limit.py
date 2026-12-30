"""Thread-safe sliding-window rate limiter with pluggable backend seam (in-memory default)."""
import threading
import time
from collections import defaultdict, deque
from typing import Protocol
from fastapi import HTTPException, Request, status


class RateLimitBackend(Protocol):
    """Interface allowing a drop-in Redis implementation for multi-worker HA."""

    def check_and_increment(self, key: str, max_requests: int, window_seconds: int) -> tuple[bool, int]:
        ...

    def reset(self) -> None:
        ...


class InMemoryRateLimitBackend:
    """Single-process thread-safe sliding-window backend."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check_and_increment(self, key: str, max_requests: int, window_seconds: int = 60) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            dq = self._buckets[key]
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= max_requests:
                retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
                return False, retry_after
            dq.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


_backend: RateLimitBackend = InMemoryRateLimitBackend()


def set_rate_limit_backend(backend: RateLimitBackend) -> None:
    """Swap the active rate-limit backend (e.g., Redis in multi-worker deployments)."""
    global _backend
    _backend = backend


def check_rate_limit(key: str, max_requests: int, window_seconds: int = 60) -> tuple[bool, int]:
    """Return (allowed, retry_after_seconds) for the given sliding window key."""
    return _backend.check_and_increment(key, max_requests=max_requests, window_seconds=window_seconds)


def reset_rate_limits() -> None:
    """Clear all rate-limit buckets (used by unit tests)."""
    _backend.reset()


def rate_limit(scope: str, max_requests: int, window_seconds: int = 60):
    """FastAPI dependency factory enforcing per-IP sliding-window rate limits."""
    def _dependency(request: Request) -> None:
        client_ip = request.client.host if request.client else "unknown"
        key = f"{scope}:{client_ip}"
        allowed, retry_after = check_rate_limit(key, max_requests=max_requests, window_seconds=window_seconds)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please slow down and try again.",
                headers={"Retry-After": str(retry_after)},
            )
    return _dependency
