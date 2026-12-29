"""Lightweight thread-safe in-memory sliding-window rate limiter (single-instance demo guard)."""
import threading
import time
from collections import defaultdict, deque
from fastapi import HTTPException, Request, status

_lock = threading.Lock()
_buckets: dict[str, deque[float]] = defaultdict(deque)


def check_rate_limit(key: str, max_requests: int, window_seconds: int = 60) -> tuple[bool, int]:
    """Return (allowed, retry_after_seconds) for the given sliding window key."""
    now = time.monotonic()
    cutoff = now - window_seconds
    with _lock:
        dq = _buckets[key]
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= max_requests:
            retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
            return False, retry_after
        dq.append(now)
        return True, 0


def reset_rate_limits() -> None:
    """Clear all in-memory buckets (used by unit tests)."""
    with _lock:
        _buckets.clear()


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
