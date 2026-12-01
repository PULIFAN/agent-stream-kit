"""OpenAICompatibleRunner: a real ReAct loop against any OpenAI-compatible chat endpoint.

Works with keys supplied either server-side (``OPENAI_API_KEY``) or by the
browser through BYOK headers. The key only ever lives in the request headers
and in memory; it is never logged.
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from typing import TYPE_CHECKING, Any

import httpx

from app.agent.base import AgentError, BaseAgentRunner
from app.agent.tools import execute_tool, parse_args, requires_confirmation, tool_definitions
from app.core.event_store import AwaitingAction
from app.schemas.events import (
    ActionConfirmCardPayload,
    DoneEvent,
    DonePayload,
    ErrorCode,
    EventDraft,
    TextDeltaEvent,
    TextDeltaPayload,
    ThinkingDeltaEvent,
    ThinkingDeltaPayload,
    ToolResultEvent,
    ToolResultPayload,
    ToolStartEvent,
    ToolStartPayload,
    UIComponentEvent,
    rejected_result,
)

if TYPE_CHECKING:
    from app.agent.base import RunContext
    from app.core.event_store import EventBuffer

logger = logging.getLogger(__name__)

MAX_STEPS = 8

SYSTEM_PROMPT = (
    "You are a helpful agent embedded in a streaming chat UI. "
    "Use the provided tools when they help. Destructive tools require user approval; "
    "after an approval or rejection the tool result is supplied to you."
)


class _BorrowedClient:
    """Context manager that does not close an injected client (used by tests)."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        self._client = client

    async def __aenter__(self) -> httpx.AsyncClient:
        return self._client

    async def __aexit__(self, *exc: object) -> None:
        return None


class OpenAICompatibleRunner(BaseAgentRunner):
    def __init__(
        self,
        buffer: EventBuffer,
        context: RunContext,
        *,
        delay_scale: float = 1.0,
        client: httpx.AsyncClient | None = None,
        timeout: float = 120.0,
    ) -> None:
        super().__init__(buffer, context, delay_scale=delay_scale)
        self._client = client
        self._timeout = timeout

    async def stream(self) -> AsyncIterator[EventDraft]:
        config = self.context.llm_config
        if not config or not config.get("api_key"):
            raise AgentError(ErrorCode.INTERNAL_ERROR, "No LLM credentials configured.")

        resume_event: EventDraft | None = None
        if self.context.action is not None:
            messages, resume_result, resume_is_error = await self._resume_messages()
            resume_event = (
                ToolResultEvent,
                ToolResultPayload(
                    tool_call_id=self.context.action.tool_call_id,
                    result=resume_result,
                    is_error=resume_is_error,
                ),
            )
        else:
            messages = [{"role": "system", "content": SYSTEM_PROMPT}]
            messages += [
                {"role": item.role, "content": item.content} for item in self.context.history
            ]
            messages.append({"role": "user", "content": self.context.prompt})

        client_cm = (
            _BorrowedClient(self._client)
            if self._client
            else httpx.AsyncClient(timeout=self._timeout)
        )
        async with client_cm as client:
            if resume_event is not None:
                yield resume_event
            for _ in range(MAX_STEPS):
                content, reasoning, tool_calls = await self._complete(client, config, messages)
                for delta in reasoning:
                    yield ThinkingDeltaEvent, ThinkingDeltaPayload(delta=delta)
                for delta in content:
                    yield TextDeltaEvent, TextDeltaPayload(delta=delta)

                if not tool_calls:
                    break

                messages.append(
                    {
                        "role": "assistant",
                        "content": "".join(content) or None,
                        "tool_calls": [call["raw"] for call in tool_calls],
                    }
                )

                paused = False
                for call in tool_calls:
                    yield (
                        ToolStartEvent,
                        ToolStartPayload(
                            tool_call_id=call["id"], tool_name=call["name"], args=call["args"]
                        ),
                    )
                    if requires_confirmation(call["name"]):
                        self.buffer.awaiting = AwaitingAction(
                            tool_call_id=call["id"], tool_name=call["name"], args=call["args"]
                        )
                        # Persist the transcript so the next request can continue the loop.
                        self.buffer.run_state = {"messages": messages}
                        yield (
                            UIComponentEvent,
                            ActionConfirmCardPayload(
                                tool_call_id=call["id"],
                                title=f"Approve `{call['name']}`?",
                                description="This tool is destructive. The agent is paused until you decide.",
                                severity="high",
                                args_preview=call["args"],
                            ),
                        )
                        yield DoneEvent, DonePayload(reason="awaiting_action")
                        paused = True
                        break

                    result, is_error = await execute_tool(call["name"], call["args"])
                    yield (
                        ToolResultEvent,
                        ToolResultPayload(
                            tool_call_id=call["id"], result=result, is_error=is_error
                        ),
                    )
                    messages.append(_tool_message(call["id"], result, is_error))

                if paused:
                    return

            yield DoneEvent, DonePayload(reason="completed")

    # ---------------------------------------------------------------- helpers

    async def _resume_messages(self) -> tuple[list[dict[str, Any]], Any, bool]:
        action = self.context.action
        assert action is not None
        messages: list[dict[str, Any]] = list(self.context.run_state.get("messages", []))
        awaiting = self.context.awaiting
        if action.decision == "approve" and awaiting is not None:
            result, is_error = await execute_tool(awaiting.tool_name, awaiting.args)
        else:
            result, is_error = rejected_result(), True
        messages.append(_tool_message(action.tool_call_id, result, is_error))
        return messages, result, is_error

    async def _complete(
        self,
        client: httpx.AsyncClient,
        config: dict[str, str],
        messages: list[dict[str, Any]],
    ) -> tuple[list[str], list[str], list[dict[str, Any]]]:
        url = config["base_url"].rstrip("/") + "/chat/completions"
        body = {
            "model": config["model"],
            "messages": messages,
            "tools": tool_definitions(),
            "stream": True,
        }
        headers = {"Authorization": f"Bearer {config['api_key']}"}

        content: list[str] = []
        reasoning: list[str] = []
        calls: dict[int, dict[str, Any]] = {}

        try:
            async with client.stream("POST", url, json=body, headers=headers) as response:
                if response.status_code == 429:
                    raise AgentError(
                        ErrorCode.RATE_LIMITED, "The LLM gateway rate-limited the request."
                    )
                if response.status_code >= 400:
                    raise AgentError(
                        ErrorCode.UPSTREAM_ERROR,
                        f"The LLM gateway responded with HTTP {response.status_code}.",
                    )
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    for choice in chunk.get("choices", []):
                        delta = choice.get("delta") or {}
                        if delta.get("reasoning_content"):
                            reasoning.append(delta["reasoning_content"])
                        if delta.get("content"):
                            content.append(delta["content"])
                        for tc in delta.get("tool_calls") or []:
                            index = tc.get("index", len(calls))
                            slot = calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
                            slot["id"] = tc.get("id") or slot["id"]
                            fn = tc.get("function") or {}
                            slot["name"] += fn.get("name", "")
                            slot["arguments"] += fn.get("arguments", "")
        except httpx.HTTPError as exc:
            raise AgentError(ErrorCode.UPSTREAM_ERROR, "Could not reach the LLM gateway.") from exc

        tool_calls = [
            {
                "id": slot["id"] or f"call_{index}",
                "name": slot["name"],
                "args": parse_args(slot["arguments"]),
                "raw": {
                    "id": slot["id"] or f"call_{index}",
                    "type": "function",
                    "function": {"name": slot["name"], "arguments": slot["arguments"]},
                },
            }
            for index, slot in sorted(calls.items())
        ]
        return content, reasoning, tool_calls


def _tool_message(tool_call_id: str, result: Any, is_error: bool) -> dict[str, Any]:
    message: dict[str, Any] = {
        "role": "tool",
        "tool_call_id": tool_call_id,
        "content": json.dumps(result, default=str),
    }
    if is_error:
        message["is_error"] = True
    return message
