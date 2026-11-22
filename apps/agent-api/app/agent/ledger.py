"""内存脚本 ledger —— 断点续传的「重放窗口」。

真实系统这里会换成 Redis Stream / Kafka offset，接口语义一致：
  写入：一次请求的完整事件序列
  读取：给定 message_id + last_event_id，返回「应该从第几条开始推」
"""

from __future__ import annotations

import threading
from collections import OrderedDict

from ..core.config import settings
from ..schemas.events import StreamEvent


class ScriptLedger:
    def __init__(self, capacity: int) -> None:
        self._capacity = max(1, capacity)
        self._scripts: OrderedDict[str, list[StreamEvent]] = OrderedDict()
        self._index: dict[str, dict[str, int]] = {}
        self._lock = threading.Lock()

    def put(self, message_id: str, events: list[StreamEvent]) -> None:
        with self._lock:
            self._scripts[message_id] = events
            self._index[message_id] = {e.event_id: i for i, e in enumerate(events)}
            self._scripts.move_to_end(message_id)
            while len(self._scripts) > self._capacity:
                oldest, _ = self._scripts.popitem(last=False)
                self._index.pop(oldest, None)

    def get(self, message_id: str) -> list[StreamEvent] | None:
        with self._lock:
            events = self._scripts.get(message_id)
            if events is not None:
                self._scripts.move_to_end(message_id)
            return events

    def index_of(self, message_id: str, event_id: str) -> int | None:
        """返回该 event_id 在脚本中的下标；找不到说明超出了重放窗口。"""
        with self._lock:
            return self._index.get(message_id, {}).get(event_id)

    def drop(self, message_id: str) -> None:
        with self._lock:
            self._scripts.pop(message_id, None)
            self._index.pop(message_id, None)


ledger = ScriptLedger(settings.ledger_capacity)
