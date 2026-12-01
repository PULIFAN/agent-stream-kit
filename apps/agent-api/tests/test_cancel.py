"""Explicit cancel must kill the producer immediately (not let it run to completion)."""

from __future__ import annotations

import asyncio
import time

import httpx

from tests.conftest import STREAM_BODY, fast_settings


async def _stream_in_background(client: httpx.AsyncClient, body: dict) -> asyncio.Task:
    """Start reading a stream in a background task (ASGITransport buffers until close)."""

    async def run() -> str:
        text = ""
        async with client.stream("POST", "/api/v1/agent/stream", json=body) as response:
            async for chunk in response.aiter_text():
                text += chunk
        return text

    return asyncio.create_task(run())


async def test_cancel_stops_the_producer_within_100ms(make_app) -> None:
    async with make_app(fast_settings(mock_delay_scale=1.0)) as (client, app):
        body = {**STREAM_BODY, "message_id": "msg_cancel", "scenario_id": "markdown-stress"}
        reader = await _stream_in_background(client, body)

        # Wait for the producer task to come up (poll the store).
        producer: asyncio.Task | None = None
        for _ in range(200):
            buffer = app.state.store.get("msg_cancel")
            if buffer is not None and buffer.producer is not None:
                producer = buffer.producer
                break
            await asyncio.sleep(0.005)
        assert producer is not None
        assert not producer.done()

        started = time.perf_counter()
        response = await client.post("/api/v1/agent/cancel", json={"message_id": "msg_cancel"})
        for _ in range(200):
            if producer.done():
                break
            await asyncio.sleep(0.001)
        elapsed = time.perf_counter() - started

        assert response.status_code == 200
        assert response.json() == {"cancelled": True}
        assert producer.cancelled()
        assert elapsed < 0.1
        assert app.state.store.get("msg_cancel") is None

        # The connected consumer sees the stream close right away.
        text = await asyncio.wait_for(reader, timeout=1.0)
        events = text.count("data:")
        assert events < 35  # the producer did not run to completion


async def test_cancel_unknown_message_is_idempotent(client: httpx.AsyncClient) -> None:
    response = await client.post("/api/v1/agent/cancel", json={"message_id": "msg_nope"})
    assert response.status_code == 200
    assert response.json() == {"cancelled": False}


async def test_finished_producer_reports_not_cancelled(client: httpx.AsyncClient) -> None:
    from tests.conftest import read_stream

    await read_stream(client, STREAM_BODY)
    response = await client.post(
        "/api/v1/agent/cancel", json={"message_id": STREAM_BODY["message_id"]}
    )
    assert response.json() == {"cancelled": False}
