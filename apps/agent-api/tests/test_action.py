"""Human-in-the-loop: the stream closes on awaiting_action and continues in place after /action."""

from __future__ import annotations

import asyncio

import httpx

from tests.conftest import STREAM_BODY, fast_settings, read_stream

HITL_BODY = {**STREAM_BODY, "message_id": "msg_hitl", "scenario_id": "hitl-confirm"}


def action_body(tool_call_id: str = "call_delete_cache", decision: str = "approve") -> dict:
    return {
        "session_id": "sess_01",
        "message_id": "msg_hitl",
        "tool_call_id": tool_call_id,
        "decision": decision,
    }


async def _read_action(client: httpx.AsyncClient, body: dict):
    async with client.stream("POST", "/api/v1/agent/action", json=body) as response:
        assert response.headers["content-type"].startswith("text/event-stream")
        text = ""
        async for chunk in response.aiter_text():
            text += chunk
    from tests.conftest import parse_sse

    return response, parse_sse(text)


async def test_hitl_scenario_ends_with_awaiting_action(client: httpx.AsyncClient) -> None:
    _, events = await read_stream(client, HITL_BODY)
    types = [e["type"] for e in events]
    assert types == ["thinking_delta", "thinking_delta", "tool_start", "ui_component", "done"]
    assert events[-1]["payload"]["reason"] == "awaiting_action"
    card = events[3]["payload"]
    assert card["componentName"] == "ActionConfirmCard"
    assert card["toolCallId"] == "call_delete_cache"
    assert card["severity"] == "high"


async def test_action_approval_continues_the_same_message_with_increasing_ids(
    client: httpx.AsyncClient,
) -> None:
    _, first = await read_stream(client, HITL_BODY)
    assert first[-1]["event_id"] == "5"

    response, resumed = await _read_action(client, action_body())
    assert response.status_code == 200
    types = [e["type"] for e in resumed]
    assert types == ["tool_result", "text_delta", "text_delta", "done"]
    assert [e["event_id"] for e in resumed] == ["6", "7", "8", "9"]
    assert all(e["message_id"] == "msg_hitl" for e in resumed)
    assert resumed[0]["payload"]["tool_call_id"] == "call_delete_cache"
    assert resumed[0]["payload"].get("is_error") is None
    assert resumed[-1]["payload"]["reason"] == "completed"


async def test_duplicate_action_returns_409(client: httpx.AsyncClient) -> None:
    await read_stream(client, HITL_BODY)
    await _read_action(client, action_body())
    response = await client.post("/api/v1/agent/action", json=action_body())
    assert response.status_code == 409
    assert response.json()["code"] == "ALREADY_DECIDED"


async def test_rejection_emits_rejected_tool_result(client: httpx.AsyncClient) -> None:
    await read_stream(client, HITL_BODY)
    _, resumed = await _read_action(client, action_body(decision="reject"))
    assert resumed[0]["type"] == "tool_result"
    assert resumed[0]["payload"]["is_error"] is True
    assert resumed[0]["payload"]["result"]["code"] == "rejected_by_user"
    assert resumed[-1]["type"] == "done"
    text = "".join(e["payload"]["delta"] for e in resumed if e["type"] == "text_delta")
    assert "not" in text


async def test_action_mismatch_and_unknown_message(client: httpx.AsyncClient) -> None:
    await read_stream(client, HITL_BODY)
    wrong = await client.post("/api/v1/agent/action", json=action_body(tool_call_id="call_other"))
    assert wrong.status_code == 409
    assert wrong.json()["code"] == "TOOL_CALL_MISMATCH"

    unknown = await client.post(
        "/api/v1/agent/action", json={**action_body(), "message_id": "msg_ghost"}
    )
    assert unknown.status_code == 410
    assert unknown.json()["code"] == "RESUMPTION_EXPIRED"


async def test_awaiting_buffer_survives_longer_than_completed_ttl(make_app) -> None:
    async with make_app(fast_settings(completed_ttl_seconds=0.05, awaiting_ttl_seconds=10.0)) as (
        client,
        app,
    ):
        await read_stream(client, HITL_BODY)
        await asyncio.sleep(1.3)
        assert app.state.store.get("msg_hitl") is not None
        await read_stream(
            client, {**STREAM_BODY, "message_id": "msg_done", "scenario_id": "metrics-chart"}
        )
        await asyncio.sleep(1.3)
        assert app.state.store.get("msg_done") is None
        _, resumed = await _read_action(client, action_body())
        assert resumed[-1]["type"] == "done"


async def test_action_on_completed_message_is_rejected(client: httpx.AsyncClient) -> None:
    await read_stream(client, STREAM_BODY)
    body = {**action_body(), "message_id": "msg_01", "tool_call_id": "call_any"}
    response = await client.post("/api/v1/agent/action", json=body)
    assert response.status_code == 409
    assert response.json()["code"] == "NOT_AWAITING_ACTION"
