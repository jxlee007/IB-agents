"""Independent per-layer fallback router with circuit-breaker cooldown."""
import logging
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

logger = logging.getLogger(__name__)


@dataclass
class LayerProvider:
    name: str
    is_configured: Callable[[], bool]
    call: Callable[..., Awaitable[Any]]


class LayerRouter:
    """Routes a single layer (STT or TTS) through 2 ordered providers with per-provider cooldown."""

    def __init__(self, layer: str, providers: list[LayerProvider], cooldown_seconds: int = 60):
        self.layer = layer
        self.providers = providers
        self.cooldown_seconds = cooldown_seconds
        self._cooldown_until: dict[str, float] = {}

    def status(self) -> list[dict[str, Any]]:
        now = time.monotonic()
        return [
            {
                "name": p.name,
                "configured": p.is_configured(),
                "cooling_down": self._cooldown_until.get(p.name, 0.0) > now,
            }
            for p in self.providers
        ]

    def is_available(self, name: str) -> bool:
        """Return True if the named provider is configured and not cooling down."""
        now = time.monotonic()
        for provider in self.providers:
            if provider.name == name:
                return provider.is_configured() and self._cooldown_until.get(name, 0.0) <= now
        return False

    def record_failure(self, name: str, exc: Exception) -> None:
        """Put a provider into cooldown after a streaming or REST failure."""
        self._cooldown_until[name] = time.monotonic() + self.cooldown_seconds
        logger.warning(
            "[%s] %s failed, cooling down %ss: %s",
            self.layer,
            name,
            self.cooldown_seconds,
            exc,
        )

    async def execute(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        """Try providers in order, skipping unconfigured or cooling-down ones independently."""
        now = time.monotonic()
        errors: list[str] = []

        for idx, provider in enumerate(self.providers):
            if not provider.is_configured():
                errors.append(f"{provider.name}: not configured")
                continue
            if self._cooldown_until.get(provider.name, 0.0) > now:
                errors.append(f"{provider.name}: cooling down")
                continue
            try:
                result = await provider.call(*args, **kwargs)
                return {
                    "layer": self.layer,
                    "provider": provider.name,
                    "fallback_used": idx > 0,
                    "result": result,
                }
            except Exception as exc:
                self._cooldown_until[provider.name] = time.monotonic() + self.cooldown_seconds
                logger.warning("[%s] %s failed, cooling down %ss: %s", self.layer, provider.name, self.cooldown_seconds, exc)
                errors.append(f"{provider.name}: {exc}")

        raise RuntimeError(f"All {self.layer} providers unavailable ({'; '.join(errors)})")
