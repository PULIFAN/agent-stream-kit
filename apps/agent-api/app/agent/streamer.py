"""把一串事件按节奏推成 SSE 字节流。"""

from __future__ import annotations

import asyncio
import logging
from typing import AsyncIterator

from starlette.requests import Request

from ..core.config import settings
from ..schemas.events import StreamEvent
from .sse import encode_sse, event_delay

logger = logging.getLogger(__name__)


async def play(
    events: list[StreamEvent],
    request: Request,
    *,
    resume: bool = False,
) -> AsyncIterator[str]:
    """逐个 yield SSE 帧。

    - 客户端断开（AbortController / 关页面）时立刻停手，不再消耗后续事件
    - resume=True 时用重放倍速，模拟「补齐积压事件」而不是重新生成
    """
    scale = settings.replay_delay_scale if resume else settings.mock_delay_scale

    for event in events:
        if await request.is_disconnected():
            logger.info("client disconnected, stop at event %s", event.event_id)
            return

        yield encode_sse(event)
        if event.type == "done":
            return

        delay = event_delay(event) * scale
        if delay > 0:
            await asyncio.sleep(delay)
