"""Stream endpoint: fresh runs, Last-Event-ID replay, expiry and the network-drop showcase."""

from __future__ import annotations

import asyncio
from typing import Any

import httpx

from tests.conftest import STREAM_BODY, fast_settings, parse_sse, read_stream


async def test_healthz(client: httpx.AsyncClient) -> None:
    response = await client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_fresh_stream_has_contiguous_ids_and_terminal_event(
    client: httpx.AsyncClient,
) -> None:
    response, events = await read_stream(client, STREAM_BODY)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["cache-control"] == "no-cache, no-transform"
    assert response.headers["x-accel-buffering"] == "no"

    ids = [int(e["event_id"]) for e in events]
    assert ids == list(range(1, len(events) + 1))
    types = [e["type"] for e in events]
    assert types[0] == "thinking_delta"
    assert {"tool_start", "tool_result", "ui_component", "text_delta"} <= set(types)
    assert types[-1] == "done"
    assert events[-1]["payload"]["reason"] == "completed"
    chart = next(e for e in events if e["type"] == "ui_component")
    assert chart["payload"]["componentName"] == "ChartCard"


async def test_last_event_id_replays_exactly_after_the_cursor(client: httpx.AsyncClient) -> None:
    _, first = await read_stream(client, STREAM_BODY)
    _, resumed = await read_stream(client, STREAM_BODY, {"Last-Event-ID": "5"})
    assert [e["event_id"] for e in resumed] == [e["event_id"] for e in first[5:]]
    assert resumed[0]["event_id"] == "6"
    assert resumed == first[5:]


async def test_last_event_id_at_the_tail_yields_nothing(client: httpx.AsyncClient) -> None:
    _, first = await read_stream(client, STREAM_BODY)
    tail = first[-1]["event_id"]
    response, resumed = await read_stream(client, STREAM_BODY, {"Last-Event-ID": tail})
    assert response.status_code == 200
    assert resumed == []


async def test_expired_buffer_returns_resumption_expired(client: httpx.AsyncClient) -> None:
    response, events = await read_stream(client, STREAM_BODY, {"Last-Event-ID": "12"})
    assert response.status_code == 200
    assert len(events) == 1
    assert events[0]["type"] == "error"
    assert events[0]["payload"]["code"] == "RESUMPTION_EXPIRED"
    assert events[0]["payload"]["recoverable"] is False
    assert events[0]["event_id"] == "13"


async def test_invalid_last_event_id_is_rejected(client: httpx.AsyncClient) -> None:
    response = await client.post(
        "/api/v1/agent/stream", json=STREAM_BODY, headers={"Last-Event-ID": "abc"}
    )
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_LAST_EVENT_ID"


async def test_cursor_older_than_the_ring_buffer_is_expired(make_app) -> None:
    async with make_app(fast_settings(max_frames_per_message=5)) as (client, _):
        _, first = await read_stream(client, STREAM_BODY)
        assert len(first) > 5
        _, gap = await read_stream(client, STREAM_BODY, {"Last-Event-ID": "3"})
        assert gap[0]["payload"]["code"] == "RESUMPTION_EXPIRED"
        _, replay = await read_stream(client, STREAM_BODY, {"Last-Event-ID": "6"})
        assert [int(e["event_id"]) for e in replay] == list(range(7, len(first) + 1))


async def test_network_drop_resumes_from_13_to_35_without_gaps_or_duplicates(
    client: httpx.AsyncClient,
) -> None:
    body = {**STREAM_BODY, "message_id": "msg_drop", "scenario_id": "network-drop"}
    response, first = await read_stream(client, body)
    assert response.status_code == 200
    assert [int(e["event_id"]) for e in first] == list(range(1, 13))  # dropped at #12

    _, resumed = await read_stream(client, body, {"Last-Event-ID": "12"})
    assert [int(e["event_id"]) for e in resumed] == list(range(13, 36))
    assert resumed[-1]["type"] == "done"
    text = "".join(e["payload"]["delta"] for e in first + resumed if e["type"] == "text_delta")
    assert "Last-Event-ID" in text
    assert "duplicated" in text


async def test_orphaned_producer_is_cancelled_after_the_grace_period(make_app) -> None:
    settings = fast_settings(mock_delay_scale=0.5, grace_seconds=0.05)
    async with make_app(settings) as (client, app):
        body = {**STREAM_BODY, "message_id": "msg_orphan", "scenario_id": "network-drop"}
        await read_stream(client, body)  # response drops at #12, producer keeps running
        buffer = app.state.store.get("msg_orphan")
        assert buffer is not None
        assert buffer.producer is not None and not buffer.producer.done()
        assert buffer.idle_since is not None

        await asyncio.sleep(1.5)  # cleanup loop ticks every second
        assert app.state.store.get("msg_orphan") is None
        assert buffer.producer.cancelled() or buffer.producer.done()


async def test_internal_secret_is_enforced_when_configured(make_app) -> None:
    async with make_app(fast_settings(internal_secret="s3cret")) as (client, _):
        denied = await client.post("/api/v1/agent/stream", json=STREAM_BODY)
        assert denied.status_code == 401
        _, events = await read_stream(client, STREAM_BODY, {"X-Internal-Secret": "s3cret"})
        assert events[-1]["type"] == "done"


async def test_protocol_schema_endpoint(client: httpx.AsyncClient) -> None:
    schema = (await client.get("/api/v1/agent/protocol/schema")).json()
    names = {d.get("title") for d in schema["$defs"].values()}
    assert {"ThinkingDeltaEvent", "UIComponentEvent", "DoneEvent", "ErrorEvent"} <= names


def test_parse_sse_helper() -> None:
    events: list[dict[str, Any]] = parse_sse('id: 1\nevent: message\ndata: {"a":1}\n\n: ping\n\n')
    assert events == [{"a": 1}]
