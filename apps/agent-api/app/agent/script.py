"""模拟 Agent 的一次完整输出。

脚本在请求开始时一次性生成并写入 ledger，之后只是「按节奏播放」。
这样断点续传时服务端不需要跑状态机，直接从缓存里按 event_id 切片重放即可，
重放内容与首次推送逐字节一致 —— 这也是真实系统里 replay 该有的语义。
"""

from __future__ import annotations

import itertools
import threading

from ..schemas.components import (
    ActionConfirmCardPayload,
    ActionConfirmCardProps,
    ActionItem,
    ChartCardPayload,
    ChartCardProps,
    ChartSeries,
)
from ..schemas.events import (
    DoneEvent,
    DonePayload,
    StreamEvent,
    TextDeltaEvent,
    TextDeltaPayload,
    ThinkingDeltaEvent,
    ThinkingDeltaPayload,
    ToolResultEvent,
    ToolResultPayload,
    ToolStartEvent,
    ToolStartPayload,
    UIComponentEvent,
)
from .sse import event_delay

_counter = itertools.count(1)
_counter_lock = threading.Lock()


def next_event_id() -> str:
    """进程内单调递增、零填充，方便肉眼比对与字符串排序。"""
    with _counter_lock:
        return f"{next(_counter):06d}"


class _Script:
    def __init__(self, message_id: str) -> None:
        self._message_id = message_id
        self._items: list[tuple[type, object]] = []

    def add(self, event_cls: type, payload: object) -> None:
        self._items.append((event_cls, payload))

    def build(self) -> list[StreamEvent]:
        events: list[StreamEvent] = [
            event_cls(  # type: ignore[call-arg]
                event_id=next_event_id(),
                message_id=self._message_id,
                payload=payload,
            )
            for event_cls, payload in self._items
        ]
        elapsed_ms = int(sum(event_delay(e) for e in events) * 1000)
        events.append(
            DoneEvent(
                event_id=next_event_id(),
                message_id=self._message_id,
                payload=DonePayload(
                    status="completed",
                    finish_reason="mock_complete",
                    total_events=len(events) + 1,
                    elapsed_ms=elapsed_ms,
                ),
            )
        )
        return events


def build_script(message_id: str, prompt: str, conversation_id: str = "demo") -> list[StreamEvent]:
    del conversation_id  # 模拟实现里不影响脚本内容，保留参数以便日后接入真实 retrieval

    echo = (prompt or "（空输入）").strip().replace("\n", " ")[:40]
    script = _Script(message_id)

    # 1) thinking_delta —— 思维链流式吐字
    thinking_block = "b_thinking"
    for chunk in (
        f"先把问题收窄：「{echo}」本质是在问景气度能不能落到利润表上。",
        "我的拆法是三步 —— 拿近 6 个季度营收同比看斜率，",
        "拿毛利率看议价能力是否同步抬升，",
        "最后用估值分位判断市场已经定价了多少。",
        "如果营收斜率向上但毛利率不动，那多半只是补库存，不是真景气。",
    ):
        script.add(
            ThinkingDeltaEvent,
            ThinkingDeltaPayload(block_id=thinking_block, delta=chunk),
        )

    # 2) tool_start / tool_result
    tool_block = "b_tool_1"
    tool_call_id = f"call_{message_id[-6:]}"
    script.add(
        ToolStartEvent,
        ToolStartPayload(
            block_id=tool_block,
            tool_call_id=tool_call_id,
            tool_name="market.data.query",
            args={
                "sector": "半导体设备",
                "metrics": ["revenue_yoy", "gross_margin", "pe_percentile"],
                "quarters": 6,
            },
        ),
    )
    script.add(
        ToolResultEvent,
        ToolResultPayload(
            block_id=tool_block,
            tool_call_id=tool_call_id,
            tool_name="market.data.query",
            status="success",
            duration_ms=412,
            result={
                "rows": 6,
                "source": "mock://wind/A_share_semiequip",
                "coverage": 0.94,
            },
        ),
    )

    # 3) ui_component —— 声明式返回图表，前端只负责渲染
    script.add(
        UIComponentEvent,
        ChartCardPayload(
            block_id="b_ui_chart",
            component_name="ChartCard",
            props=ChartCardProps(
                title="半导体设备：营收同比 vs 毛利率",
                subtitle="近 6 个季度，板块中位数",
                chart_type="line",
                categories=["2025Q2", "2025Q3", "2025Q4", "2026Q1", "2026Q2", "2026Q3"],
                series=[
                    ChartSeries(
                        name="营收同比",
                        data=[-8.2, -3.1, 2.4, 11.6, 18.3, 24.7],
                        color="#2563eb",
                    ),
                    ChartSeries(
                        name="毛利率",
                        data=[31.5, 32.1, 33.8, 35.2, 36.9, 38.4],
                        color="#f97316",
                    ),
                ],
                unit="%",
                insight="营收同比连续 3 个季度转正并加速，毛利率同步抬升，说明景气度在真实传导。",
            ),
        ),
    )

    # 4) text_delta —— 正文流式
    text_block = "b_text_1"
    for chunk in (
        "结论先给：这轮不是纯估值修复。",
        "营收同比从 -8.2% 一路走到 +24.7%，",
        "六连升；毛利率同期抬了 6.9 个百分点。",
        "量价同时改善，才叫景气度兑现。",
    ):
        script.add(
            TextDeltaEvent,
            TextDeltaPayload(block_id=text_block, delta=chunk),
        )

    # 5) ui_component —— 需要用户确认的动作卡片
    script.add(
        UIComponentEvent,
        ActionConfirmCardPayload(
            block_id="b_ui_action",
            component_name="ActionConfirmCard",
            props=ActionConfirmCardProps(
                title="生成《半导体设备景气度》深度研报",
                description="将基于上述口径扩写为 24 页研报，含产能周期、国产化率与海外对标三段。",
                action_id="report.generate",
                args={"sector": "半导体设备", "periods": 6, "pages": 24},
                details=[
                    ActionItem(label="覆盖标的", value="18 家"),
                    ActionItem(label="时间区间", value="2025Q2 – 2026Q3"),
                    ActionItem(label="预计耗时", value="约 90 秒"),
                    ActionItem(label="消耗额度", value="1 次"),
                ],
                confirm_label="确认生成",
                cancel_label="先不生成",
                destructive=False,
            ),
        ),
    )

    text_block_2 = "b_text_2"
    for chunk in (
        "如果你确认，我就按这个口径展开；",
        "不确认也没关系，上面的图已经能支撑判断了。",
    ):
        script.add(
            TextDeltaEvent,
            TextDeltaPayload(block_id=text_block_2, delta=chunk),
        )

    return script.build()
