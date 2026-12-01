"""Shared fixtures: an app with fast mock pacing driven through httpx's ASGI transport.

The lifespan context is entered manually because ``httpx.ASGITransport`` does not
run ASGI lifespan events on its own.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest

from app.core.config import Settings
from app.main import create_app


def fast_settings(**overrides: Any) -> Settings:
    base = dict(
        mock_delay_scale=0.001,
        grace_seconds=0.5,
        completed_ttl_seconds=0.5,
        awaiting_ttl_seconds=2.0,
        heartbeat_seconds=0.05,
    )
    base.update(overrides)
    return Settings(**base)


def parse_sse(text: str) -> list[dict[str, Any]]:
    """Parse raw SSE text into events, skipping heartbeat comments."""
    events: list[dict[str, Any]] = []
    for block in text.replace("\r\n", "\n").split("\n\n"):
        data_lines = [line[5:].lstrip() for line in block.split("\n") if line.startswith("data:")]
        if data_lines:
            events.append(json.loads("\n".join(data_lines)))
    return events


@pytest.fixture
def make_app():
    """Create an app bound to the given settings and enter its lifespan."""

    @asynccontextmanager
    async def _make(settings: Settings) -> AsyncIterator[tuple[httpx.AsyncClient, Any]]:
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(
                transport=transport, base_url="http://testserver"
            ) as client:
                yield client, app

    return _make


@pytest.fixture
async def app_bundle(make_app) -> AsyncIterator[tuple[httpx.AsyncClient, Any]]:
    async with make_app(fast_settings()) as bundle:
        yield bundle


@pytest.fixture
async def client(app_bundle) -> AsyncIterator[httpx.AsyncClient]:
    client, _ = app_bundle
    yield client


STREAM_BODY = {
    "session_id": "sess_01",
    "message_id": "msg_01",
    "prompt": "Analyze Q3 revenue",
    "scenario_id": "metrics-chart",
    "history": [],
}


async def read_stream(
    client: httpx.AsyncClient, body: dict[str, Any], headers: dict[str, str] | None = None
) -> tuple[httpx.Response, list[dict[str, Any]]]:
    async with client.stream(
        "POST", "/api/v1/agent/stream", json=body, headers=headers
    ) as response:
        text = ""
        async for chunk in response.aiter_text():
            text += chunk
    return response, parse_sse(text)
