"""Runtime configuration. Every value can be overridden through environment variables.

Secrets (`internal_secret`, `openai_api_key`) are read from the environment only and are
never logged or echoed back to clients.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


def _float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, default))
    except ValueError:
        return default


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


@dataclass
class Settings:
    app_name: str = "Agent Stream Kit API"
    version: str = "0.1.0"

    # CORS is only relevant when the browser talks to FastAPI directly (development).
    allowed_origins: list[str] = field(
        default_factory=lambda: _csv(
            os.getenv("AGENT_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
        )
    )

    # Multiplier applied to every mock delay. Tests set this close to zero.
    mock_delay_scale: float = field(default_factory=lambda: _float("AGENT_MOCK_DELAY_SCALE", 1.0))

    # Lifecycle of a message buffer.
    grace_seconds: float = field(default_factory=lambda: _float("AGENT_GRACE_SECONDS", 30.0))
    completed_ttl_seconds: float = field(
        default_factory=lambda: _float("AGENT_COMPLETED_TTL_SECONDS", 60.0)
    )
    # A human may take minutes to approve an action; keep the awaiting state alive longer.
    awaiting_ttl_seconds: float = field(
        default_factory=lambda: _float("AGENT_AWAITING_TTL_SECONDS", 600.0)
    )
    max_frames_per_message: int = field(default_factory=lambda: _int("AGENT_MAX_FRAMES", 1000))
    heartbeat_seconds: float = field(
        default_factory=lambda: _float("AGENT_HEARTBEAT_SECONDS", 15.0)
    )

    # Optional shared secret between the BFF and this service.
    internal_secret: str | None = field(
        default_factory=lambda: os.getenv("AGENT_INTERNAL_SECRET") or None
    )

    # Server-side default LLM credentials (used when the browser does not send BYOK headers).
    openai_api_key: str | None = field(default_factory=lambda: os.getenv("OPENAI_API_KEY") or None)
    openai_base_url: str = field(
        default_factory=lambda: os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
    )
    openai_model: str = field(default_factory=lambda: os.getenv("OPENAI_MODEL", "gpt-4o-mini"))

    # HTTP timeout for a single upstream LLM request.
    llm_timeout_seconds: float = field(
        default_factory=lambda: _float("AGENT_LLM_TIMEOUT_SECONDS", 120.0)
    )


settings = Settings()
