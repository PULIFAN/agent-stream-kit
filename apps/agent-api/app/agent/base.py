"""BaseAgentRunner and the producer loop that turns runner output into buffered frames.

A runner is an async generator yielding ``(EventModel, payload)`` drafts. It
never touches ids, the buffer or the HTTP response; :func:`drive` does that so
cancel, error and terminal-event handling live in exactly one place.
"""

from __future__ import annotations

import asyncio
import logging
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from app.core.event_store import STATUS_AWAITING_ACTION, STATUS_COMPLETED
from app.schemas.events import (
    DoneEvent,
    DonePayload,
    ErrorCode,
    ErrorEvent,
    ErrorPayload,
    EventDraft,
)

if TYPE_CHECKING:
    from app.core.event_store import AwaitingAction, EventBuffer
    from app.schemas.events import ActionRequest, HistoryItem

logger = logging.getLogger(__name__)


class AgentError(Exception):
    """A failure that should surface to the client as an ``error`` event."""

    def __init__(self, code: ErrorCode, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class RunContext:
    """Everything a runner needs; persisted on the buffer so HITL can resume statelessly."""

    session_id: str
    message_id: str
    prompt: str
    scenario_id: str | None = None
    history: list[HistoryItem] = field(default_factory=list)
    llm_config: dict[str, str] | None = None
    # Set only when the run continues a paused tool call (HITL approval / rejection).
    action: ActionRequest | None = None
    awaiting: AwaitingAction | None = None
    run_state: dict[str, Any] = field(default_factory=dict)


class BaseAgentRunner(ABC):
    def __init__(
        self, buffer: EventBuffer, context: RunContext, *, delay_scale: float = 1.0
    ) -> None:
        self.buffer = buffer
        self.context = context
        self.delay_scale = delay_scale

    @abstractmethod
    def stream(self) -> AsyncIterator[EventDraft]: ...

    async def pause(self, seconds: float) -> None:
        """Pacing that doubles as a cancellation point (``task.cancel()`` interrupts instantly)."""
        await asyncio.sleep(seconds * self.delay_scale)


async def drive(runner: BaseAgentRunner) -> None:
    """Producer body: assign ids, buffer frames, guarantee a terminal event, close the buffer."""
    buffer = runner.buffer
    terminal: str | None = None

    try:
        async for event_cls, payload in runner.stream():
            event = event_cls(
                event_id=str(buffer.next_id), message_id=buffer.message_id, payload=payload
            )
            await buffer.append_frame(encode_frame(event))
            if event.type == "done":
                terminal = event.payload.reason
                break
            if event.type == "error":
                terminal = "error"
                break

        if terminal is None:
            # A runner that returns without a terminal event is still a finished turn.
            event = DoneEvent(
                event_id=str(buffer.next_id),
                message_id=buffer.message_id,
                payload=DonePayload(reason="completed"),
            )
            await buffer.append_frame(encode_frame(event))
            terminal = "completed"

        await buffer.close(
            status=STATUS_AWAITING_ACTION if terminal == "awaiting_action" else STATUS_COMPLETED
        )
        logger.info(
            "producer finished message=%s last_event_id=%d terminal=%s",
            buffer.message_id,
            buffer.last_id,
            terminal,
        )

    except asyncio.CancelledError:
        await buffer.mark_cancelled()
        logger.info("producer cancelled message=%s at event %d", buffer.message_id, buffer.last_id)
        raise

    except AgentError as exc:
        await _emit_error(buffer, exc.code, exc.message)

    except Exception:  # noqa: BLE001 — the producer is a trust boundary
        logger.exception("producer crashed message=%s", buffer.message_id)
        await _emit_error(buffer, ErrorCode.INTERNAL_ERROR, "The agent hit an internal error.")


def encode_frame(event: Any) -> str:
    from app.core.sse import encode_sse

    return encode_sse(event)


async def _emit_error(buffer: EventBuffer, code: ErrorCode, message: str) -> None:
    event = ErrorEvent(
        event_id=str(buffer.next_id),
        message_id=buffer.message_id,
        payload=ErrorPayload(code=code, message=message, recoverable=False),
    )
    await buffer.append_frame(encode_frame(event))
    await buffer.close(status=STATUS_COMPLETED)
