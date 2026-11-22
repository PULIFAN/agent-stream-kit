"""Agent Stream Kit —— 后端入口。

启动：
    cd apps/agent-api
    uvicorn app.main:app --reload --port 8000
"""

from __future__ import annotations

import logging
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import TypeAdapter

from app.agent.ledger import ledger
from app.agent.script import build_script
from app.agent.streamer import play
from app.core.config import settings
from app.schemas.events import StreamEvent, StreamRequest

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("agent-api")

app = FastAPI(title=settings.app_name, version=settings.version)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Message-Id"],
    max_age=600,
)

STREAM_PATH = "/api/v1/agent/stream"


@app.get("/api/v1/agent/health")
async def health() -> dict[str, object]:
    return {"status": "ok", "version": settings.version}


@app.get("/api/v1/agent/protocol/schema")
async def protocol_schema() -> dict[str, object]:
    """吐出事件联合的 JSON Schema —— 可用来校验前端类型是否与后端漂移。"""
    return TypeAdapter(StreamEvent).json_schema()


@app.post(STREAM_PATH, response_model=None)
async def stream(req: StreamRequest, request: Request) -> Response:
    message_id = req.message_id or f"msg_{uuid4().hex[:16]}"

    # 脚本按 message_id 缓存：同一 message_id 重连拿到的是同一份序列
    events = ledger.get(message_id)
    if events is None:
        events = build_script(message_id, req.message, req.conversation_id)
        ledger.put(message_id, events)
        logger.info("built script for %s (%d events)", message_id, len(events))

    last_event_id = request.headers.get("last-event-id") or request.headers.get("Last-Event-ID")
    start_index = 0
    resume = False

    if last_event_id:
        if not req.message_id:
            return JSONResponse(
                status_code=400,
                content={
                    "code": "missing_message_id",
                    "message": "断点续传必须同时带上 messageId",
                    "retryable": False,
                },
            )
        cursor = ledger.index_of(message_id, last_event_id)
        if cursor is None:
            return JSONResponse(
                status_code=410,
                content={
                    "code": "resume_window_expired",
                    "message": (
                        f"lastEventId={last_event_id} 不在重放窗口内"
                        f"（服务可能重启过，或该消息已被淘汰）"
                    ),
                    "retryable": True,
                },
            )
        start_index = cursor + 1
        resume = True
        logger.info("resume %s from %s -> index %d", message_id, last_event_id, start_index)

    headers = {
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",  # 让 nginx 类反代别缓冲
        "X-Message-Id": message_id,
    }

    return StreamingResponse(
        play(events[start_index:], request, resume=resume),
        media_type="text/event-stream",
        headers=headers,
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
