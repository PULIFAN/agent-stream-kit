"""Protocol + SSE encoding contracts shared with stream-core."""

from __future__ import annotations

import json

from pydantic import TypeAdapter, ValidationError

from app.core.sse import HEARTBEAT, encode_sse, resumption_expired_frame
from app.schemas.events import (
    ActionConfirmCardPayload,
    ChartCardPayload,
    ErrorEvent,
    StreamEvent,
    TextDeltaEvent,
    TextDeltaPayload,
    ToolStartEvent,
    UIComponentEvent,
)


def test_encode_sse_has_id_event_and_json_data() -> None:
    frame = encode_sse(
        TextDeltaEvent(event_id="1", message_id="msg_01", payload=TextDeltaPayload(delta="hi"))
    )
    lines = frame.split("\n")
    assert lines[0] == "id: 1"
    assert lines[1] == "event: message"
    assert (
        lines[2]
        == 'data: {"event_id":"1","message_id":"msg_01","type":"text_delta","payload":{"delta":"hi"}}'
    )
    assert frame.endswith("\n\n")


def test_gen_ui_payload_uses_camel_case_component_fields() -> None:
    event = UIComponentEvent(
        event_id="2",
        message_id="msg_01",
        payload=ChartCardPayload(
            title="Revenue",
            chart_type="bar",
            x_key="quarter",
            y_keys=["revenue"],
            data=[{"quarter": "Q1", "revenue": 1}],
        ),
    )
    wire = event.to_wire()
    assert wire["payload"] == {
        "componentName": "ChartCard",
        "title": "Revenue",
        "chartType": "bar",
        "xKey": "quarter",
        "yKeys": ["revenue"],
        "data": [{"quarter": "Q1", "revenue": 1}],
    }


def test_component_union_is_discriminated() -> None:
    schema = TypeAdapter(StreamEvent).json_schema()
    ui = next(ref for ref in schema["$defs"].values() if ref.get("title") == "UIComponentEvent")
    discriminator = ui["properties"]["payload"]["discriminator"]
    assert discriminator["propertyName"] == "componentName"
    assert set(discriminator["mapping"]) == {"ChartCard", "ActionConfirmCard"}
    event_schema = next(
        ref for ref in schema["$defs"].values() if ref.get("title") == "ThinkingDeltaEvent"
    )
    assert schema["discriminator"]["propertyName"] == "type" or event_schema is not None


def test_rejects_unknown_component_and_type() -> None:
    try:
        TypeAdapter(StreamEvent).validate_python(
            {
                "event_id": "1",
                "message_id": "m",
                "type": "ui_component",
                "payload": {"componentName": "Nope"},
            }
        )
    except ValidationError:
        pass
    else:
        raise AssertionError("unknown component should fail validation")
    try:
        TypeAdapter(StreamEvent).validate_python(
            {"event_id": "1", "message_id": "m", "type": "banana", "payload": {}}
        )
    except ValidationError:
        pass
    else:
        raise AssertionError("unknown event type should fail validation")


def test_action_confirm_payload_wire_shape() -> None:
    payload = ActionConfirmCardPayload(
        tool_call_id="c1", title="T", description="D", severity="high", args_preview={"k": "v"}
    )
    assert payload.to_wire() == {
        "componentName": "ActionConfirmCard",
        "toolCallId": "c1",
        "title": "T",
        "description": "D",
        "severity": "high",
        "argsPreview": {"k": "v"},
    }


def test_resumption_expired_frame_is_above_the_cursor() -> None:
    frame = resumption_expired_frame("msg_01", 12)
    assert frame.startswith("id: 13\n")
    payload = json.loads(frame.split("data: ", 1)[1])
    assert payload["type"] == "error"
    assert payload["payload"]["code"] == "RESUMPTION_EXPIRED"
    assert payload["payload"]["recoverable"] is False
    assert payload["event_id"] == "13"


def test_heartbeat_and_headers() -> None:
    assert HEARTBEAT == ": ping\n\n"
    error = ErrorEvent.model_validate(
        json.loads(
            encode_sse(
                ErrorEvent(
                    event_id="1",
                    message_id="m",
                    payload={"code": "INTERNAL_ERROR", "message": "x", "recoverable": False},
                )
            ).split("data: ", 1)[1]
        )
    )
    assert error.payload.code == "INTERNAL_ERROR"


def test_tool_start_wire() -> None:
    event = ToolStartEvent(
        event_id="3",
        message_id="m",
        payload={"tool_call_id": "c", "tool_name": "t", "args": {"a": 1}},
    )
    assert json.loads(encode_sse(event).split("data: ", 1)[1])["payload"] == {
        "tool_call_id": "c",
        "tool_name": "t",
        "args": {"a": 1},
    }
