"""SSE 帧编码。"""

from __future__ import annotations

import json

from ..schemas.events import StreamEvent

# 不同事件类型的「打字」节奏，纯模拟用
_DELAYS: dict[str, float] = {
    "thinking_delta": 0.30,
    "tool_start": 0.45,
    "tool_result": 0.60,
    "ui_component": 0.35,
    "text_delta": 0.10,
    "done": 0.0,
    "error": 0.0,
}


def event_delay(event: StreamEvent) -> float:
    return _DELAYS.get(event.type, 0.15)


def encode_sse(event: StreamEvent) -> str:
    """编码为一帧 SSE。

    同时写 `event:` 与 `id:`：
    - `event:` 让原生 EventSource 也能按类型分发
    - `id:` 是浏览器/客户端回传 Last-Event-ID 的唯一来源
    """
    wire = event.to_wire()
    payload = json.dumps(wire, ensure_ascii=False, separators=(",", ":"))
    return f"id: {wire['eventId']}\nevent: {wire['type']}\ndata: {payload}\n\n"


def heartbeat() -> str:
    """SSE 注释帧，用于保活 / 让代理尽快 flush。"""
    return ": ping\n\n"
