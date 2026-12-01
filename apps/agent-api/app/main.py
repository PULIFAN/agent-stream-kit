"""FastAPI entry point: SSE streaming, replay, explicit cancel and stateless HITL resume.

Run locally:
    uvicorn app.main:app --port 8000
"""

from __future__ import annotations

import asyncio
import logging
import secrets
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import TypeAdapter

from app.agent.base import RunContext, drive
from app.agent.mock_runner import MockScenarioRunner
from app.agent.openai_runner import OpenAICompatibleRunner
from app.core.config import Settings, settings
from app.core.event_store import (
    STATUS_AWAITING_ACTION,
    STATUS_RUNNING,
    EventBuffer,
    InMemoryEventStore,
)
from app.core.sse import (
    SSE_CONTENT_TYPE,
    SSE_HEADERS,
    event_stream,
    resumption_expired_frame,
)
from app.schemas.events import ActionRequest, CancelRequest, StreamEvent, StreamRequest

logger = logging.getLogger("agent-api")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

STREAM_PATH = "/api/v1/agent/stream"
CANCEL_PATH = "/api/v1/agent/cancel"
ACTION_PATH = "/api/v1/agent/action"

NETWORK_DROP_SCENARIO = "network-drop"
NETWORK_DROP_AT = 12

LLM_API_KEY_HEADER = "x-llm-api-key"
LLM_BASE_URL_HEADER = "x-llm-base-url"
LLM_MODEL_HEADER = "x-llm-model"


# --------------------------------------------------------------------------- app


def create_app(config: Settings | None = None) -> FastAPI:
    cfg = config or settings

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.store = InMemoryEventStore(cfg.max_frames_per_message)
        app.state.cleanup_task = asyncio.create_task(_cleanup_loop(app.state.store, cfg))
        yield
        app.state.cleanup_task.cancel()
        await asyncio.gather(app.state.cleanup_task, return_exceptions=True)
        producers = [b.producer for b in app.state.store.all() if b.producer]
        for task in producers:
            task.cancel()
        await asyncio.gather(*producers, return_exceptions=True)

    app = FastAPI(title=cfg.app_name, version=cfg.version, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["*"],
        max_age=600,
    )

    async def verify_internal_secret(request: Request) -> None:
        if not cfg.internal_secret:
            return
        provided = request.headers.get("x-internal-secret") or ""
        if not secrets.compare_digest(provided, cfg.internal_secret):
            raise HTTPException(status_code=401, detail="invalid internal secret")

    def store_for(request: Request) -> InMemoryEventStore:
        return request.app.state.store

    # ------------------------------------------------------------- helpers

    def resolve_llm_config(request: Request) -> dict[str, str] | None:
        """BYOK headers win, then server-side env. Keys are only ever held in memory."""
        api_key = request.headers.get(LLM_API_KEY_HEADER)
        if api_key:
            return {
                "api_key": api_key,
                "base_url": request.headers.get(LLM_BASE_URL_HEADER) or cfg.openai_base_url,
                "model": request.headers.get(LLM_MODEL_HEADER) or cfg.openai_model,
            }
        if cfg.openai_api_key:
            return {
                "api_key": cfg.openai_api_key,
                "base_url": cfg.openai_base_url,
                "model": cfg.openai_model,
            }
        return None

    def make_runner(buffer: EventBuffer, context: RunContext) -> Any:
        if context.llm_config:
            return OpenAICompatibleRunner(
                buffer, context, delay_scale=cfg.mock_delay_scale, timeout=cfg.llm_timeout_seconds
            )
        return MockScenarioRunner(buffer, context, delay_scale=cfg.mock_delay_scale)

    def start_producer(buffer: EventBuffer, context: RunContext) -> None:
        if buffer.producer and not buffer.producer.done():
            buffer.producer.cancel()
        buffer.closed = False
        buffer.cancelled = False
        buffer.closed_at = None
        buffer.status = STATUS_RUNNING
        buffer.producer = asyncio.create_task(
            drive(make_runner(buffer, context)), name=f"producer:{buffer.message_id}"
        )

    def sse_response(
        buffer: EventBuffer, request: Request, *, cursor: int, drop_after: int | None = None
    ) -> StreamingResponse:
        async def gen() -> AsyncIterator[str]:
            try:
                async for frame in event_stream(
                    buffer,
                    last_event_id=cursor,
                    is_disconnected=request.is_disconnected,
                    heartbeat_seconds=cfg.heartbeat_seconds,
                    drop_after=drop_after,
                ):
                    yield frame
            finally:
                await buffer.detach_consumer()

        return StreamingResponse(gen(), media_type=SSE_CONTENT_TYPE, headers=dict(SSE_HEADERS))

    # --------------------------------------------------------------- routes

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/v1/agent/protocol/schema")
    async def protocol_schema() -> dict[str, Any]:
        """JSON Schema of the event union — use it to detect drift against stream-core."""
        return TypeAdapter(StreamEvent).json_schema()

    @app.post(STREAM_PATH, response_model=None)
    async def stream(
        req: StreamRequest, request: Request, _=Depends(verify_internal_secret)
    ) -> Response:
        store = store_for(request)
        raw_cursor = request.headers.get("last-event-id")
        cursor: int | None = None
        if raw_cursor:
            try:
                cursor = int(raw_cursor)
            except ValueError:
                return JSONResponse(
                    status_code=400,
                    content={
                        "code": "INVALID_LAST_EVENT_ID",
                        "message": "Last-Event-ID must be an integer.",
                    },
                )
            if cursor < 0:
                cursor = 0

        buffer = store.get(req.message_id)

        if cursor is not None:
            # Reconnect: replay from the buffer if it is still alive.
            if buffer is None or not buffer.cursor_is_valid(cursor):
                logger.info("resumption expired message=%s cursor=%s", req.message_id, cursor)
                return StreamingResponse(
                    iter([resumption_expired_frame(req.message_id, cursor)]),
                    media_type=SSE_CONTENT_TYPE,
                    headers=dict(SSE_HEADERS),
                )
        else:
            if buffer is None or (buffer.closed and buffer.status != STATUS_AWAITING_ACTION):
                buffer = store.get_or_create(req.message_id)
                buffer.scenario_id = req.scenario_id
                buffer.prompt = req.prompt
                buffer.history = [item.model_dump() for item in req.history]
                buffer.llm_config = resolve_llm_config(request)
                buffer.awaiting = None
                buffer.decided_tool_calls = set()
                buffer.run_state = {}
                start_producer(
                    buffer,
                    RunContext(
                        session_id=req.session_id,
                        message_id=req.message_id,
                        prompt=req.prompt,
                        scenario_id=req.scenario_id,
                        history=req.history,
                        llm_config=buffer.llm_config,
                    ),
                )
                logger.info(
                    "started producer message=%s scenario=%s runner=%s",
                    req.message_id,
                    req.scenario_id,
                    "openai" if buffer.llm_config else "mock",
                )
            cursor = 0

        drop_after = (
            NETWORK_DROP_AT
            if req.scenario_id == NETWORK_DROP_SCENARIO and raw_cursor is None
            else None
        )
        await buffer.attach_consumer()
        return sse_response(buffer, request, cursor=cursor, drop_after=drop_after)

    @app.post(CANCEL_PATH, response_model=None)
    async def cancel(
        req: CancelRequest, request: Request, _=Depends(verify_internal_secret)
    ) -> dict[str, bool]:
        store = store_for(request)
        buffer = store.get(req.message_id)
        cancelled = False
        if buffer is not None:
            await buffer.mark_cancelled()
            if buffer.producer and not buffer.producer.done():
                buffer.producer.cancel()
                cancelled = True
            store.drop(req.message_id)
            logger.info("cancel message=%s producer_cancelled=%s", req.message_id, cancelled)
        return {"cancelled": cancelled}

    @app.post(ACTION_PATH, response_model=None)
    async def action(
        req: ActionRequest, request: Request, _=Depends(verify_internal_secret)
    ) -> Response:
        store = store_for(request)
        buffer = store.get(req.message_id)
        if buffer is None:
            return JSONResponse(
                status_code=410,
                content={"code": "RESUMPTION_EXPIRED", "message": "The paused run has expired."},
            )
        if req.tool_call_id in buffer.decided_tool_calls:
            return JSONResponse(
                status_code=409,
                content={"code": "ALREADY_DECIDED", "message": "This action was already decided."},
            )
        if buffer.status != STATUS_AWAITING_ACTION or buffer.awaiting is None:
            return JSONResponse(
                status_code=409,
                content={
                    "code": "NOT_AWAITING_ACTION",
                    "message": "This message is not awaiting an action.",
                },
            )
        if req.tool_call_id != buffer.awaiting.tool_call_id:
            return JSONResponse(
                status_code=409,
                content={
                    "code": "TOOL_CALL_MISMATCH",
                    "message": "tool_call_id does not match the paused call.",
                },
            )

        buffer.decided_tool_calls.add(req.tool_call_id)
        awaiting = buffer.awaiting
        buffer.awaiting = None
        start_producer(
            buffer,
            RunContext(
                session_id=req.session_id,
                message_id=req.message_id,
                prompt=buffer.prompt,
                scenario_id=buffer.scenario_id,
                history=[],
                llm_config=buffer.llm_config,
                action=req,
                awaiting=awaiting,
                run_state=buffer.run_state,
            ),
        )
        logger.info("resuming message=%s decision=%s", req.message_id, req.decision)
        await buffer.attach_consumer()
        return sse_response(buffer, request, cursor=buffer.last_id)

    return app


async def _cleanup_loop(store: InMemoryEventStore, cfg: Settings) -> None:
    """Evict buffers past their deadline; cancel orphaned producers after the grace period."""
    while True:
        await asyncio.sleep(1.0)
        now = time.monotonic()
        for buffer in store.all():
            expires = buffer.expires_at(
                grace=cfg.grace_seconds,
                completed_ttl=cfg.completed_ttl_seconds,
                awaiting_ttl=cfg.awaiting_ttl_seconds,
            )
            if expires is None or now < expires:
                continue
            if buffer.producer and not buffer.producer.done():
                logger.info("grace period over, cancelling producer message=%s", buffer.message_id)
                buffer.producer.cancel()
            store.drop(buffer.message_id)


app = create_app()

if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
