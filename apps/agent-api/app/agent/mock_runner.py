"""MockScenarioRunner: four deterministic, zero-cost showcase scenarios.

Pacing (seconds, multiplied by ``AGENT_MOCK_DELAY_SCALE``) is tuned so the
state machine transitions are visible in the UI; tests set the scale to ~0.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from app.agent.base import BaseAgentRunner, RunContext
from app.core.event_store import AwaitingAction, EventBuffer
from app.schemas.events import (
    ActionConfirmCardPayload,
    ChartCardPayload,
    DoneEvent,
    DonePayload,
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

SCENARIOS = ("metrics-chart", "hitl-confirm", "markdown-stress", "network-drop")

PACING = {
    "thinking": 0.35,
    "tool": 0.6,
    "ui": 0.4,
    "text": 0.09,
    "markdown": 0.02,
    "network-drop": 0.18,
}

METRICS_TEXT = (
    "Revenue grew 35.8% over the last six quarters, from $118.4M to $160.8M, ",
    "while gross margin expanded by 6.9 points. ",
    "The two lines move together, which points to real operating leverage rather than a one-off volume bump. ",
    "**Recommendation:** keep the quarterly forecast unchanged and revisit if Q4 margin holds above 38%.",
)

MARKDOWN_STRESS = (
    "## Streaming Markdown stress test\n\n",
    "This paragraph arrives in **20 ms** chunks. Notice that the code block below never flickers, "
    "even while its closing fence has not arrived yet.\n\n",
    "```typescript\n",
    "export async function* replay(\n",
    "  buffer: EventBuffer,\n",
    "  lastEventId: number,\n",
    ") {\n",
    "  for (const frame of buffer.framesAfter(lastEventId)) {\n",
    "    yield frame; // replayed instantly\n",
    "  }\n",
    "  while (!buffer.closed) {\n",
    "    yield await buffer.next(); // live\n",
    "  }\n",
    "}\n",
    "```\n\n",
    "Now a GFM table whose separator row has not arrived yet:\n\n",
    "| Quarter | Revenue ($M) | Gross margin |\n",
    "| --- | --- | --- |\n",
    "| 2025Q2 | 118.4 | 31.5% |\n",
    "| 2025Q3 | 124.9 | 32.1% |\n",
    "| 2025Q4 | 131.2 | 33.8% |\n",
    "| 2026Q1 | 142.7 | 35.2% |\n",
    "| 2026Q2 | 151.3 | 36.9% |\n",
    "| 2026Q3 | 160.8 | 38.4% |\n\n",
    "And some **bold text**, *italics*, `inline code`, and a [link](https://example.com).\n\n",
    "> Blockquotes should not jump either.\n\n",
    "- list item one\n",
    "- list item two\n",
    "- list item three\n\n",
    "```python\n",
    "def stable_container():\n",
    "    # The DOM node for this block is created once and filled in place.\n",
    "    return {'keyed_by': 'block_index'}\n",
    "```\n\n",
    "End of stress test. Scroll up while this is streaming to verify the **scroll lock** holds.",
)

#: 30 text chunks -> events 5..34, so the run ends exactly at ``done`` #35.
NETWORK_DROP_TEXT = (
    "Here is the plan. ",
    "Step one: ",
    "collect the inputs. ",
    "Step two: ",
    "validate them. ",
    "Step three: ",
    "summarise. ",
    "Step four: ",
    "publish. ",
    "Step five: ",
    "archive. ",
    "The connection is about to drop right here. ",
    "This event arrived through the reconnect with **Last-Event-ID**. ",
    "Every event from 13 onwards was replayed from the server buffer, ",
    "then the stream went live again without a gap. ",
    "No characters were lost ",
    "and none were duplicated, ",
    "because the reducer drops any event at or below its cursor. ",
    "Tail event 23 keeps the stream alive. ",
    "Tail event 24 keeps the stream alive. ",
    "Tail event 25 keeps the stream alive. ",
    "Tail event 26 keeps the stream alive. ",
    "Tail event 27 keeps the stream alive. ",
    "Tail event 28 keeps the stream alive. ",
    "Tail event 29 keeps the stream alive. ",
    "Tail event 30 keeps the stream alive. ",
    "Tail event 31 keeps the stream alive. ",
    "Tail event 32 keeps the stream alive. ",
    "Tail event 33 keeps the stream alive. ",
    "Tail event 34: last one before ``done``. ",
)

assert len(NETWORK_DROP_TEXT) == 30  # 4 + 30 + 1 = 35 events


class MockScenarioRunner(BaseAgentRunner):
    def __init__(
        self, buffer: EventBuffer, context: RunContext, *, delay_scale: float = 1.0
    ) -> None:
        super().__init__(buffer, context, delay_scale=delay_scale)
        self.scenario_id = (
            context.scenario_id if context.scenario_id in SCENARIOS else "metrics-chart"
        )

    async def stream(self) -> AsyncIterator[EventDraft]:
        if self.context.action is not None:
            async for draft in self._resume_action():
                yield draft
            return

        runner = {
            "metrics-chart": self._metrics_chart,
            "hitl-confirm": self._hitl_confirm,
            "markdown-stress": self._markdown_stress,
            "network-drop": self._network_drop,
        }[self.scenario_id]
        async for draft in runner():
            yield draft

    # ------------------------------------------------------------ primitives

    async def _think(self, *chunks: str) -> AsyncIterator[EventDraft]:
        for chunk in chunks:
            await self.pause(PACING["thinking"])
            yield ThinkingDeltaEvent, ThinkingDeltaPayload(delta=chunk)

    async def _text(self, *chunks: str, pace: float | None = None) -> AsyncIterator[EventDraft]:
        for chunk in chunks:
            await self.pause(PACING["text"] if pace is None else pace)
            yield TextDeltaEvent, TextDeltaPayload(delta=chunk)

    @staticmethod
    def _tool_start(tool_call_id: str, tool_name: str, args: dict[str, object]) -> EventDraft:
        return ToolStartEvent, ToolStartPayload(
            tool_call_id=tool_call_id, tool_name=tool_name, args=args
        )

    @staticmethod
    def _tool_result(
        tool_call_id: str, result: object, *, is_error: bool | None = None
    ) -> EventDraft:
        return ToolResultEvent, ToolResultPayload(
            tool_call_id=tool_call_id, result=result, is_error=is_error
        )

    @staticmethod
    def _done(reason: str) -> EventDraft:
        return DoneEvent, DonePayload(reason=reason)  # type: ignore[arg-type]

    # ------------------------------------------------------------- scenarios

    async def _metrics_chart(self) -> AsyncIterator[EventDraft]:
        async for draft in self._think(
            "The user wants a revenue breakdown. ",
            "I should pull the quarterly series first, then chart it before summarising.",
        ):
            yield draft

        await self.pause(PACING["tool"])
        yield self._tool_start(
            "call_query_revenue",
            "query_revenue",
            {"metric": "revenue", "period": "last 6 quarters"},
        )
        await self.pause(PACING["tool"])
        yield self._tool_result(
            "call_query_revenue",
            {"points": 6, "source": "mock://warehouse/revenue", "latency_ms": 412},
        )

        await self.pause(PACING["ui"])
        yield (
            UIComponentEvent,
            ChartCardPayload(
                title="Quarterly revenue",
                chart_type="line",
                x_key="quarter",
                y_keys=["revenue", "gross_margin"],
                data=[
                    {"quarter": "2025Q2", "revenue": 118.4, "gross_margin": 31.5},
                    {"quarter": "2025Q3", "revenue": 124.9, "gross_margin": 32.1},
                    {"quarter": "2025Q4", "revenue": 131.2, "gross_margin": 33.8},
                    {"quarter": "2026Q1", "revenue": 142.7, "gross_margin": 35.2},
                    {"quarter": "2026Q2", "revenue": 151.3, "gross_margin": 36.9},
                    {"quarter": "2026Q3", "revenue": 160.8, "gross_margin": 38.4},
                ],
            ),
        )

        async for draft in self._text(*METRICS_TEXT):
            yield draft
        yield self._done("completed")

    async def _hitl_confirm(self) -> AsyncIterator[EventDraft]:
        async for draft in self._think(
            "The user asked to flush the production cache. ",
            "That is a destructive operation, so I must ask for confirmation before running it.",
        ):
            yield draft

        await self.pause(PACING["tool"])
        yield self._tool_start(
            "call_delete_cache",
            "delete_production_cache",
            {"cache_key": "edge:html:v3", "scope": "global"},
        )
        await self.pause(PACING["ui"])
        self.buffer.awaiting = AwaitingAction(
            tool_call_id="call_delete_cache",
            tool_name="delete_production_cache",
            args={"cache_key": "edge:html:v3", "scope": "global"},
        )
        yield (
            UIComponentEvent,
            ActionConfirmCardPayload(
                tool_call_id="call_delete_cache",
                title="Flush production cache?",
                description=(
                    "This deletes every cached HTML fragment across all edge nodes for roughly 90 seconds."
                ),
                severity="high",
                args_preview={"cache_key": "edge:html:v3", "scope": "global"},
            ),
        )
        yield self._done("awaiting_action")

    async def _resume_action(self) -> AsyncIterator[EventDraft]:
        action = self.context.action
        assert action is not None
        await self.pause(PACING["tool"])
        if action.decision == "approve":
            yield self._tool_result(
                action.tool_call_id,
                {"cache_key": "edge:html:v3", "flushed_keys": 1284, "status": "ok"},
            )
            async for draft in self._text(
                "Cache flushed: **1,284 keys** removed across all edge nodes. ",
                "The next request will rebuild the fragments from origin; expect a one-off latency bump.",
            ):
                yield draft
        else:
            yield self._tool_result(action.tool_call_id, rejected_result(), is_error=True)
            async for draft in self._text(
                "Understood, the cache was **not** touched. Let me know if you want a scoped flush instead.",
            ):
                yield draft
        yield self._done("completed")

    async def _markdown_stress(self) -> AsyncIterator[EventDraft]:
        async for draft in self._think("Generating a markdown-heavy answer at 20 ms per chunk."):
            yield draft
        async for draft in self._text(*MARKDOWN_STRESS, pace=PACING["markdown"]):
            yield draft
        yield self._done("completed")

    async def _network_drop(self) -> AsyncIterator[EventDraft]:
        """Events 1..11 lead up to the drop at 12; the producer keeps going to 35 in the background."""
        async for draft in self._think(
            "Analysing the request... ", "Splitting it into smaller steps."
        ):
            yield draft  # 1..2
        yield self._tool_start("call_query_revenue", "query_revenue", {"metric": "revenue"})  # 3
        await self.pause(PACING["network-drop"])
        yield self._tool_result("call_query_revenue", {"points": 6})  # 4
        async for draft in self._text(*NETWORK_DROP_TEXT, pace=PACING["network-drop"]):
            yield draft  # 5..34
        yield self._done("completed")  # 35
