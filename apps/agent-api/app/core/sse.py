"""SSE frame encoding, heartbeat and the replay + live subscription generator."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.core.event_store import EventBuffer
    from app.schemas.events import StreamEvent

logger = logging.getLogger(__name__)

SSE_CONTENT_TYPE = "text/event-stream; charset=utf-8"
SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",  # tell nginx-style proxies not to buffer
}
EVENT_NAME = "message"
HEARTBEAT = ": ping\n\n"


def encode_sse(event: StreamEvent) -> str:
    """Encode one event as a single SSE frame carrying both ``id:`` and ``event:``."""
    wire = event.to_wire()
    payload = json.dumps(wire, ensure_ascii=False, separators=(",", ":"))
    return f"id: {wire['event_id']}\nevent: {EVENT_NAME}\ndata: {payload}\n\n"


def resumption_expired_frame(message_id: str, last_event_id: int) -> str:
    """Single-frame stream telling the client the replay window is gone.

    The event id must be *above* the client cursor, otherwise the frontend
    idempotency guard would discard it as a duplicate.
    """
    payload = {
        "event_id": str(last_event_id + 1),
        "message_id": message_id,
        "type": "error",
        "payload": {
            "code": "RESUMPTION_EXPIRED",
            "message": "The replay window for this message has expired; start a new message.",
            "recoverable": False,
        },
    }
    return f"id: {last_event_id + 1}\nevent: {EVENT_NAME}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"


async def event_stream(
    buffer: EventBuffer,
    *,
    last_event_id: int,
    is_disconnected: Callable[[], Awaitable[bool]],
    heartbeat_seconds: float = 15.0,
    drop_after: int | None = None,
) -> AsyncIterator[str]:
    """Yield buffered frames after ``last_event_id``, then live frames, until the run closes.

    * Replayed frames are sent immediately (no artificial pacing).
    * ``HEARTBEAT`` is emitted when nothing arrives for ``heartbeat_seconds``.
    * ``drop_after`` closes the response right after that event id (used by the
      ``network-drop`` showcase); the producer keeps writing to the buffer.
    """
    cursor = last_event_id

    for frame in buffer.frames_after(cursor):
        yield frame
        cursor += 1
        if drop_after is not None and cursor >= drop_after:
            logger.info("network-drop: closing response after event %d", cursor)
            return

    heartbeat = max(0.05, heartbeat_seconds)
    while True:
        if buffer.cancelled:
            return
        if buffer.closed and cursor >= buffer.last_id:
            return

        frames = buffer.frames_after(cursor)
        if frames:
            for frame in frames:
                yield frame
                cursor += 1
                if drop_after is not None and cursor >= drop_after:
                    logger.info("network-drop: closing response after event %d", cursor)
                    return
            continue

        timed_out = False
        async with buffer.condition:
            if buffer.closed or buffer.cancelled or buffer.last_id > cursor:
                continue
            try:
                await asyncio.wait_for(buffer.condition.wait(), timeout=heartbeat)
            except TimeoutError:
                timed_out = True
        if timed_out:
            yield HEARTBEAT
        if await is_disconnected():
            return
