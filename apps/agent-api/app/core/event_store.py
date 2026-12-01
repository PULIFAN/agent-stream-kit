"""EventStore abstraction plus the in-memory, TTL-bound ring buffer implementation.

A real deployment would back this with Redis Streams or Kafka; the interface
semantics stay identical:

* a producer appends encoded SSE frames, each with a monotonically increasing
  ``event_id`` starting at ``1`` (per ``message_id``);
* a consumer asks for everything after a cursor (``Last-Event-ID``) and then
  keeps subscribing to live frames;
* the buffer outlives the HTTP request that created it so a dropped connection
  can resume without the producer noticing.

Lifecycle (see ADR 004):

* **running, consumers attached** — never expires;
* **running, no consumers** — 30 s grace period, then the producer is cancelled;
* **awaiting_action** (HITL pause) — kept for ``awaiting_ttl_seconds`` so a page
  reload can still approve;
* **completed** — kept for ``completed_ttl_seconds`` for late reconnects;
* **cancelled** — dropped immediately.
"""

from __future__ import annotations

import asyncio
import logging
import time
from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from app.schemas.events import StreamEvent

logger = logging.getLogger(__name__)

STATUS_RUNNING = "running"
STATUS_AWAITING_ACTION = "awaiting_action"
STATUS_COMPLETED = "completed"
STATUS_CANCELLED = "cancelled"


@dataclass
class AwaitingAction:
    """A tool call paused for human approval."""

    tool_call_id: str
    tool_name: str
    args: dict[str, Any]


class EventBuffer:
    """Per-``message_id`` ring buffer of encoded SSE frames plus run metadata."""

    def __init__(self, message_id: str, max_frames: int) -> None:
        self.message_id = message_id
        self.frames: deque[str] = deque(maxlen=max(1, max_frames))
        self.next_id: int = 1
        self.dropped: int = 0  # number of frames evicted from the front
        self.condition = asyncio.Condition()
        self.status = STATUS_RUNNING
        self.producer: asyncio.Task[None] | None = None
        self.cancelled = False
        self.closed = False
        self.closed_at: float | None = None
        self.idle_since: float | None = None
        self.consumers: int = 0

        # Run metadata used to resume after HITL and to pick the right runner.
        self.scenario_id: str | None = None
        self.prompt: str = ""
        self.history: list[dict[str, Any]] = []
        self.llm_config: dict[str, str] | None = None
        self.awaiting: AwaitingAction | None = None
        self.decided_tool_calls: set[str] = set()
        self.run_state: dict[str, Any] = {}

    # ------------------------------------------------------------------ ids

    @property
    def last_id(self) -> int:
        return self.next_id - 1

    @property
    def oldest_id(self) -> int:
        return self.dropped + 1

    def cursor_is_valid(self, last_event_id: int) -> bool:
        """A cursor is resumable when it is not older than the evicted range."""
        return last_event_id + 1 >= self.oldest_id

    def frames_after(self, last_event_id: int) -> list[str]:
        """Frames with ``id > last_event_id`` in order. Raises if the cursor fell off the ring."""
        if last_event_id + 1 < self.oldest_id:
            raise ValueError(
                f"cursor {last_event_id} is older than the oldest buffered frame {self.oldest_id}"
            )
        start = last_event_id - self.dropped  # index into the deque
        return list(self.frames)[max(start, 0) :]

    # ------------------------------------------------------------- mutation

    async def append_frame(self, frame: str) -> None:
        async with self.condition:
            if len(self.frames) == self.frames.maxlen:
                self.dropped += 1
            self.frames.append(frame)
            self.next_id += 1
            self.condition.notify_all()

    async def close(self, status: str = STATUS_COMPLETED) -> None:
        async with self.condition:
            self.closed = True
            self.status = status
            self.closed_at = time.monotonic()
            self.condition.notify_all()

    async def mark_cancelled(self) -> None:
        async with self.condition:
            self.cancelled = True
            self.closed = True
            self.status = STATUS_CANCELLED
            self.closed_at = time.monotonic()
            self.condition.notify_all()

    async def attach_consumer(self) -> None:
        async with self.condition:
            self.consumers += 1
            self.idle_since = None

    async def detach_consumer(self) -> None:
        async with self.condition:
            self.consumers = max(0, self.consumers - 1)
            if self.consumers == 0 and not self.closed:
                self.idle_since = time.monotonic()

    # ------------------------------------------------------------ lifecycle

    def expires_at(
        self, *, grace: float, completed_ttl: float, awaiting_ttl: float
    ) -> float | None:
        """Monotonic deadline after which the buffer may be evicted, or ``None``."""
        if self.cancelled:
            return self.closed_at or time.monotonic()
        if self.closed:
            base = self.closed_at or time.monotonic()
            return base + (awaiting_ttl if self.status == STATUS_AWAITING_ACTION else completed_ttl)
        if self.consumers == 0 and self.idle_since is not None:
            return self.idle_since + grace
        return None


class EventStore(ABC):
    """Storage contract for replayable event streams."""

    @abstractmethod
    def get(self, message_id: str) -> EventBuffer | None: ...

    @abstractmethod
    def get_or_create(self, message_id: str) -> EventBuffer: ...

    @abstractmethod
    def drop(self, message_id: str) -> None: ...

    @abstractmethod
    async def append(self, message_id: str, event: StreamEvent) -> None: ...


class InMemoryEventStore(EventStore):
    def __init__(self, max_frames: int = 1000) -> None:
        self.max_frames = max_frames
        self._buffers: dict[str, EventBuffer] = {}

    def get(self, message_id: str) -> EventBuffer | None:
        return self._buffers.get(message_id)

    def get_or_create(self, message_id: str) -> EventBuffer:
        buffer = self._buffers.get(message_id)
        if buffer is None:
            buffer = EventBuffer(message_id, self.max_frames)
            self._buffers[message_id] = buffer
        return buffer

    def drop(self, message_id: str) -> None:
        self._buffers.pop(message_id, None)

    def all(self) -> list[EventBuffer]:
        return list(self._buffers.values())

    async def append(self, message_id: str, event: StreamEvent) -> None:
        # Imported lazily to avoid a circular import (sse imports schemas only).
        from app.core.sse import encode_sse

        buffer = self.get_or_create(message_id)
        await buffer.append_frame(encode_sse(event))
