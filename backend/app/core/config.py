"""Application Configuration Module."""
import os
from pathlib import Path
from dotenv import load_dotenv

# Base directory for the backend
BASE_DIR = Path(__file__).resolve().parent.parent.parent

# Load .env file (local backend/.env, plus Render Secret File fallback if present)
load_dotenv(BASE_DIR / ".env")
load_dotenv(Path("/etc/secrets/.env"), override=False)


class Settings:
    """Core application settings."""

    APP_NAME: str = os.getenv("APP_NAME", "Subscription Management System")
    DEBUG: bool = os.getenv("DEBUG", "True").lower() in ("true", "1", "yes")
    LOG_LEVEL: str = os.getenv("LOG_LEVEL", "INFO").upper()
    VERBOSE_TRACING: bool = os.getenv("VERBOSE_TRACING", "False").lower() in ("true", "1", "yes")
    HOST: str = os.getenv("HOST", "0.0.0.0")
    PORT: int = int(os.getenv("PORT", "8000"))

    # PostgreSQL connection string
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        "postgresql://postgres:postgres@localhost:5432/oh_db",
    )

    # JWT settings
    SECRET_KEY: str = os.getenv("SECRET_KEY", "change-me-in-production")
    TOKEN_EXPIRE_MINUTES: int = int(os.getenv("TOKEN_EXPIRE_MINUTES", "15"))
    REFRESH_TOKEN_EXPIRE_DAYS: int = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "7"))
    ALGORITHM: str = "HS256"
    COOKIE_SECURE: bool = os.getenv("COOKIE_SECURE", "False").lower() in ("true", "1", "yes")
    ENABLE_SCHEDULER: bool = os.getenv("ENABLE_SCHEDULER", "False").lower() in ("true", "1", "yes")
    FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
    LOG_RESET_TOKENS: bool = os.getenv("LOG_RESET_TOKENS", "False").lower() in ("true", "1", "yes")
    MAX_WS_AUDIO_BYTES: int = int(os.getenv("MAX_WS_AUDIO_BYTES", str(2 * 1024 * 1024)))
    VOICE_TURN_TIMEOUT_SECONDS: int = int(os.getenv("VOICE_TURN_TIMEOUT_SECONDS", "30"))
    AUTO_CREATE_TABLES: bool = os.getenv("AUTO_CREATE_TABLES", "True").lower() in ("true", "1", "yes")

    # AI / Agent settings (optional; keys live only in backend/.env)
    GOOGLE_API_KEY: str = os.getenv("GOOGLE_API_KEY", "")
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    LANGFUSE_SECRET_KEY: str = os.getenv("LANGFUSE_SECRET_KEY", "")
    LANGFUSE_PUBLIC_KEY: str = os.getenv("LANGFUSE_PUBLIC_KEY", "")
    LANGFUSE_HOST: str = os.getenv("LANGFUSE_HOST", "https://cloud.langfuse.com")

    # Phase 4 Voice / Audio settings (2-option fallback per layer; keys live only in backend/.env)
    DEEPGRAM_API_KEY: str = os.getenv("DEEPGRAM_API_KEY", "")
    CARTESIA_API_KEY: str = os.getenv("CARTESIA_API_KEY", "")
    SARVAM_API_KEY: str = os.getenv("SARVAM_API_KEY", "")
    VOICE_COOLDOWN_SECONDS: int = int(os.getenv("VOICE_COOLDOWN_SECONDS", "60"))

    # CORS Origins allowed (comma-separated in env)
    CORS_ORIGINS: list[str] = [
        o.strip()
        for o in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000",
        ).split(",")
        if o.strip()
    ]


    def validate_security_settings(self) -> None:
        """Fail fast in production when SECRET_KEY is missing, default, or too short."""
        if not self.DEBUG:
            if not self.SECRET_KEY or self.SECRET_KEY == "change-me-in-production" or len(self.SECRET_KEY) < 32:
                raise RuntimeError(
                    "Insecure SECRET_KEY configuration for production (DEBUG=False). "
                    "Set a strong random SECRET_KEY (>= 32 chars) in environment."
                )


settings = Settings()
