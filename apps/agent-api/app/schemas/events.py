"""Wire protocol: SSE event payloads and request bodies.

Every model mirrors `packages/stream-core/src/types.ts` field by field. Field
names are snake_case on the wire except for the Generative UI component fields,
which are camelCase (`componentName`, `chartType`, `xKey`, ...) as specified, so
serialization always goes through :meth:`WireModel.to_wire`.

Both unions are discriminated so an unknown `type` or `componentName` fails
validation at the boundary instead of silently reaching the client.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

ScenarioId = Literal["metrics-chart", "hitl-confirm", "markdown-stress", "network-drop"]

COMPONENT_DISCRIMINATOR = "componentName"
EVENT_DISCRIMINATOR = "type"

#: Result code emitted when a human rejects a tool call (mirrored in stream-core).
REJECTED_RESULT_CODE = "rejected_by_user"


class WireModel(BaseModel):
    """Base for everything that crosses the wire: no extra fields, camelCase via alias."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    def to_wire(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_none=True)


# ---------------------------------------------------------------------------
# Generative UI payloads (discriminated by componentName)
# ---------------------------------------------------------------------------


class ChartCardPayload(WireModel):
    componentName: Literal["ChartCard"] = "ChartCard"
    title: str
    chart_type: Literal["line", "bar"] = Field(alias="chartType")
    x_key: str = Field(alias="xKey")
    y_keys: list[str] = Field(alias="yKeys", min_length=1)
    data: list[dict[str, str | int | float]] = Field(min_length=1)


class ActionConfirmCardPayload(WireModel):
    componentName: Literal["ActionConfirmCard"] = "ActionConfirmCard"
    tool_call_id: str = Field(alias="toolCallId")
    title: str
    description: str
    severity: Literal["low", "high"]
    args_preview: dict[str, Any] = Field(default_factory=dict, alias="argsPreview")


GenUIPayload = Annotated[
    ChartCardPayload | ActionConfirmCardPayload,
    Field(discriminator=COMPONENT_DISCRIMINATOR),
]


# ---------------------------------------------------------------------------
# Event payloads
# ---------------------------------------------------------------------------


class ThinkingDeltaPayload(WireModel):
    delta: str


class ToolStartPayload(WireModel):
    tool_call_id: str
    tool_name: str
    args: dict[str, Any] = Field(default_factory=dict)


class ToolResultPayload(WireModel):
    tool_call_id: str
    result: Any = None
    is_error: bool | None = None


class TextDeltaPayload(WireModel):
    delta: str


class DonePayload(WireModel):
    reason: Literal["completed", "awaiting_action"]


class ErrorCode(StrEnum):
    RESUMPTION_EXPIRED = "RESUMPTION_EXPIRED"
    UPSTREAM_ERROR = "UPSTREAM_ERROR"
    RATE_LIMITED = "RATE_LIMITED"
    INTERNAL_ERROR = "INTERNAL_ERROR"


class ErrorPayload(WireModel):
    code: ErrorCode
    message: str
    recoverable: bool


def rejected_result() -> dict[str, str]:
    """Result shape for a human-rejected tool call."""
    return {"code": REJECTED_RESULT_CODE, "message": "The user rejected this action."}


# ---------------------------------------------------------------------------
# Events (discriminated by type)
# ---------------------------------------------------------------------------


class _EventBase(WireModel):
    event_id: str = Field(pattern=r"^[1-9][0-9]*$")
    message_id: str


class ThinkingDeltaEvent(_EventBase):
    type: Literal["thinking_delta"] = "thinking_delta"
    payload: ThinkingDeltaPayload


class ToolStartEvent(_EventBase):
    type: Literal["tool_start"] = "tool_start"
    payload: ToolStartPayload


class ToolResultEvent(_EventBase):
    type: Literal["tool_result"] = "tool_result"
    payload: ToolResultPayload


class UIComponentEvent(_EventBase):
    type: Literal["ui_component"] = "ui_component"
    payload: GenUIPayload


class TextDeltaEvent(_EventBase):
    type: Literal["text_delta"] = "text_delta"
    payload: TextDeltaPayload


class DoneEvent(_EventBase):
    type: Literal["done"] = "done"
    payload: DonePayload


class ErrorEvent(_EventBase):
    type: Literal["error"] = "error"
    payload: ErrorPayload


StreamEvent = Annotated[
    ThinkingDeltaEvent
    | ToolStartEvent
    | ToolResultEvent
    | UIComponentEvent
    | TextDeltaEvent
    | DoneEvent
    | ErrorEvent,
    Field(discriminator=EVENT_DISCRIMINATOR),
]

EventModel = (
    type[ThinkingDeltaEvent]
    | type[ToolStartEvent]
    | type[ToolResultEvent]
    | type[UIComponentEvent]
    | type[TextDeltaEvent]
    | type[DoneEvent]
    | type[ErrorEvent]
)

EventDraft = tuple[EventModel, Any]
"""What a runner yields: the concrete event class plus its payload model."""


# ---------------------------------------------------------------------------
# Requests
# ---------------------------------------------------------------------------


class HistoryItem(WireModel):
    role: Literal["user", "assistant", "tool"]
    content: str


class StreamRequest(WireModel):
    model_config = ConfigDict(extra="ignore")

    session_id: str = Field(min_length=1)
    message_id: str = Field(min_length=1)
    prompt: str
    scenario_id: ScenarioId | None = None
    history: list[HistoryItem] = Field(default_factory=list)


class CancelRequest(WireModel):
    model_config = ConfigDict(extra="ignore")

    message_id: str = Field(min_length=1)


class ActionRequest(WireModel):
    model_config = ConfigDict(extra="ignore")

    session_id: str = Field(min_length=1)
    message_id: str = Field(min_length=1)
    tool_call_id: str = Field(min_length=1)
    decision: Literal["approve", "reject"]
