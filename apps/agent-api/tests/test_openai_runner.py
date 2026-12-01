"""OpenAICompatibleRunner against a mocked OpenAI-compatible gateway (no network)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from app.agent.base import RunContext, drive
from app.agent.openai_runner import OpenAICompatibleRunner
from app.core.event_store import STATUS_AWAITING_ACTION, STATUS_COMPLETED, InMemoryEventStore
from app.schemas.events import ActionRequest

CONFIG = {"api_key": "test-key", "base_url": "https://llm.test/v1", "model": "mock-model"}


def sse(*chunks: dict[str, Any]) -> str:
    return "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"


def delta(**fields: Any) -> dict[str, Any]:
    return {"choices": [{"delta": fields}]}


def tool_call(call_id: str, name: str, args: str) -> dict[str, Any]:
    return {
        "choices": [
            {
                "delta": {
                    "tool_calls": [
                        {"index": 0, "id": call_id, "function": {"name": name, "arguments": args}}
                    ]
                }
            }
        ]
    }


def context(message_id: str, **extra: Any) -> RunContext:
    return RunContext(
        session_id="s", message_id=message_id, prompt="Show me revenue", llm_config=CONFIG, **extra
    )


class Gateway:
    """Records requests and replays canned SSE responses in order."""

    def __init__(self, *responses: str) -> None:
        self.responses = list(responses)
        self.requests: list[dict[str, Any]] = []
        self.headers: list[httpx.Headers] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(json.loads(request.content))
        self.headers.append(request.headers)
        return httpx.Response(
            200,
            text=self.responses[len(self.requests) - 1],
            headers={"content-type": "text/event-stream"},
        )

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self.handler))


def events_of(buffer: Any, start: int = 0) -> list[dict[str, Any]]:
    return [json.loads(f.split("data: ", 1)[1]) for f in list(buffer.frames)[start:]]


async def run(
    handler: Callable[[httpx.Request], httpx.Response], ctx: RunContext, store: InMemoryEventStore
) -> Any:
    buffer = store.get_or_create(ctx.message_id)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    await drive(OpenAICompatibleRunner(buffer, ctx, client=client))
    return buffer


async def test_react_loop_streams_text_executes_tools_and_finishes() -> None:
    gateway = Gateway(
        sse(
            delta(reasoning_content="Need data. "),
            tool_call("call_1", "query_revenue", '{"metric":"revenue","period":"last 6 quarters"}'),
        ),
        sse(delta(content="Revenue "), delta(content="is up **35%**.")),
    )
    store = InMemoryEventStore()
    buffer = await run(gateway.handler, context("msg_1"), store)

    events = events_of(buffer)
    assert [e["type"] for e in events] == [
        "thinking_delta",
        "tool_start",
        "tool_result",
        "text_delta",
        "text_delta",
        "done",
    ]
    assert events[0]["payload"]["delta"] == "Need data. "
    assert events[1]["payload"] == {
        "tool_call_id": "call_1",
        "tool_name": "query_revenue",
        "args": {"metric": "revenue", "period": "last 6 quarters"},
    }
    assert len(events[2]["payload"]["result"]["points"]) == 6
    assert events[-1]["payload"]["reason"] == "completed"
    assert buffer.status == STATUS_COMPLETED

    first = gateway.requests[0]
    assert first["model"] == "mock-model"
    assert first["stream"] is True
    assert [t["function"]["name"] for t in first["tools"]] == [
        "query_revenue",
        "search_docs",
        "delete_production_cache",
    ]
    assert first["messages"][0] == {"role": "system", "content": first["messages"][0]["content"]}
    assert first["messages"][-1] == {"role": "user", "content": "Show me revenue"}
    assert gateway.headers[0]["authorization"] == "Bearer test-key"
    assert gateway.headers[0]["content-type"] == "application/json"


async def test_destructive_tool_pauses_and_resumes_in_place() -> None:
    gateway = Gateway(
        sse(tool_call("call_del", "delete_production_cache", '{"cache_key":"edge:html"}')),
        sse(delta(content="Cache cleared.")),
    )
    store = InMemoryEventStore()
    ctx = context("msg_2")
    buffer = await run(gateway.handler, ctx, store)

    first = events_of(buffer)
    assert [e["type"] for e in first] == ["tool_start", "ui_component", "done"]
    assert first[1]["payload"]["componentName"] == "ActionConfirmCard"
    assert first[1]["payload"]["toolCallId"] == "call_del"
    assert first[1]["payload"]["argsPreview"] == {"cache_key": "edge:html"}
    assert first[-1]["payload"]["reason"] == "awaiting_action"
    assert buffer.status == STATUS_AWAITING_ACTION
    assert buffer.awaiting is not None and buffer.awaiting.tool_name == "delete_production_cache"

    # Approve: a new runner continues from the stored transcript with increasing ids.
    buffer.closed = False
    resume_ctx = RunContext(
        session_id="s",
        message_id="msg_2",
        prompt="",
        llm_config=CONFIG,
        action=ActionRequest(
            session_id="s",
            message_id="msg_2",
            tool_call_id="call_del",
            decision="approve",
        ),
        awaiting=buffer.awaiting,
        run_state=buffer.run_state,
    )
    await run(gateway.handler, resume_ctx, store)

    resumed = events_of(buffer, start=3)
    assert [e["type"] for e in resumed] == ["tool_result", "text_delta", "done"]
    assert [e["event_id"] for e in resumed] == ["4", "5", "6"]
    assert resumed[0]["payload"]["result"]["flushed_keys"] == 1284

    second = gateway.requests[1]["messages"]
    assert second[-2]["role"] == "assistant" and second[-2]["tool_calls"][0]["id"] == "call_del"
    assert second[-1]["role"] == "tool" and second[-1]["tool_call_id"] == "call_del"


async def test_rejection_feeds_the_tool_result_back_and_continues() -> None:
    gateway = Gateway(
        sse(tool_call("call_del", "delete_production_cache", '{"cache_key":"x"}')),
        sse(delta(content="OK, skipped.")),
    )
    store = InMemoryEventStore()
    buffer = await run(gateway.handler, context("msg_3"), store)
    buffer.closed = False
    await run(
        gateway.handler,
        RunContext(
            session_id="s",
            message_id="msg_3",
            prompt="",
            llm_config=CONFIG,
            action=ActionRequest(
                session_id="s",
                message_id="msg_3",
                tool_call_id="call_del",
                decision="reject",
            ),
            awaiting=buffer.awaiting,
            run_state=buffer.run_state,
        ),
        store,
    )
    resumed = events_of(buffer, start=3)
    assert resumed[0]["type"] == "tool_result"
    assert resumed[0]["payload"]["is_error"] is True
    assert resumed[0]["payload"]["result"]["code"] == "rejected_by_user"
    assert gateway.requests[1]["messages"][-1]["is_error"] is True


async def test_gateway_errors_surface_as_error_events() -> None:
    store = InMemoryEventStore()
    buffer = await run(lambda r: httpx.Response(429, text="slow down"), context("msg_4"), store)
    events = events_of(buffer)
    assert events[-1]["payload"]["code"] == "RATE_LIMITED"
    assert events[-1]["payload"]["recoverable"] is False

    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("boom", request=request)

    buffer = await run(broken, context("msg_5"), store)
    assert events_of(buffer)[-1]["payload"]["code"] == "UPSTREAM_ERROR"


@pytest.mark.parametrize("status", [400, 401, 500])
async def test_http_error_statuses_map_to_upstream_error(status: int) -> None:
    store = InMemoryEventStore()
    buffer = await run(
        lambda r: httpx.Response(status, text="bad"), context(f"msg_{status}"), store
    )
    assert events_of(buffer)[-1]["payload"]["code"] == "UPSTREAM_ERROR"


async def test_missing_credentials_is_an_internal_error() -> None:
    store = InMemoryEventStore()
    ctx = RunContext(session_id="s", message_id="msg_6", prompt="x", llm_config=None)
    buffer = await run(lambda r: httpx.Response(500), ctx, store)
    assert events_of(buffer)[-1]["payload"]["code"] == "INTERNAL_ERROR"


async def test_history_is_forwarded_as_prior_turns() -> None:
    gateway = Gateway(sse(delta(content="ok")))
    store = InMemoryEventStore()
    from app.schemas.events import HistoryItem

    ctx = context(
        "msg_7",
        history=[
            HistoryItem(role="user", content="earlier question"),
            HistoryItem(role="assistant", content="earlier answer"),
        ],
    )
    await run(gateway.handler, ctx, store)
    roles = [m["role"] for m in gateway.requests[0]["messages"]]
    assert roles == ["system", "user", "assistant", "user"]


def test_default_client_is_created_when_none_is_injected() -> None:
    buffer = InMemoryEventStore().get_or_create("msg_8")
    runner = OpenAICompatibleRunner(buffer, context("msg_8"), timeout=7.0)
    assert runner._client is None and runner._timeout == 7.0
    assert asyncio.get_event_loop_policy() is not None
