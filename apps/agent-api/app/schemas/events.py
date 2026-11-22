"""SSE 事件协议。

设计要点
--------
1. **以 `type` 为判别键的封闭联合**：新增事件类型必须先改这里，前端 TS 侧同构改一处，
   任一侧漏改都会在类型检查 / 反序列化阶段炸掉，而不是线上静默失败。
2. **每个 payload 都带 `block_id`**：前端按 blockId 做 upsert，天然幂等，
   断点续传重放时不会产生重复内容块。
3. **camelCase 对外**：序列化走 `to_wire()`，字段名与 `apps/web/src/store/protocol.ts` 逐字对齐。
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Union

from pydantic import ConfigDict, Field

from .base import CamelModel
from .components import UIComponentPayload

EventType = Literal[
    "thinking_delta",
    "tool_start",
    "tool_result",
    "ui_component",
    "text_delta",
    "done",
    "error",
]


# ---------------------------------------------------------------------------
# payload
# ---------------------------------------------------------------------------


class ThinkingDeltaPayload(CamelModel):
    block_id: str
    delta: str


class ToolStartPayload(CamelModel):
    block_id: str
    tool_call_id: str
    tool_name: str
    args: dict[str, Any] = Field(default_factory=dict)


class ToolResultPayload(CamelModel):
    block_id: str
    tool_call_id: str
    tool_name: str
    status: Literal["success", "failed"]
    result: Any | None = None
    error: str | None = None
    duration_ms: int | None = None


class TextDeltaPayload(CamelModel):
    block_id: str
    delta: str


class DonePayload(CamelModel):
    status: Literal["completed", "interrupted"] = "completed"
    finish_reason: Literal["mock_complete", "client_abort"] = "mock_complete"
    total_events: int
    elapsed_ms: int


class ErrorPayload(CamelModel):
    code: str
    message: str
    retryable: bool = False


# ---------------------------------------------------------------------------
# 事件：所有事件共享 event_id / message_id 信封
# ---------------------------------------------------------------------------


class _BaseEvent(CamelModel):
    event_id: str
    message_id: str


class ThinkingDeltaEvent(_BaseEvent):
    type: Literal["thinking_delta"] = "thinking_delta"
    payload: ThinkingDeltaPayload


class ToolStartEvent(_BaseEvent):
    type: Literal["tool_start"] = "tool_start"
    payload: ToolStartPayload


class ToolResultEvent(_BaseEvent):
    type: Literal["tool_result"] = "tool_result"
    payload: ToolResultPayload


class UIComponentEvent(_BaseEvent):
    type: Literal["ui_component"] = "ui_component"
    payload: UIComponentPayload


class TextDeltaEvent(_BaseEvent):
    type: Literal["text_delta"] = "text_delta"
    payload: TextDeltaPayload


class DoneEvent(_BaseEvent):
    type: Literal["done"] = "done"
    payload: DonePayload


class ErrorEvent(_BaseEvent):
    type: Literal["error"] = "error"
    payload: ErrorPayload


StreamEvent = Annotated[
    Union[
        ThinkingDeltaEvent,
        ToolStartEvent,
        ToolResultEvent,
        UIComponentEvent,
        TextDeltaEvent,
        DoneEvent,
        ErrorEvent,
    ],
    Field(discriminator="type"),
]


# ---------------------------------------------------------------------------
# 请求体
# ---------------------------------------------------------------------------


class StreamRequest(CamelModel):
    model_config = ConfigDict(
        alias_generator=CamelModel.model_config["alias_generator"],
        populate_by_name=True,
        extra="ignore",
    )

    conversation_id: str = "demo"
    message: str
    message_id: str | None = None
