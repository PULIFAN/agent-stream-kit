# Agent Stream Kit — 架构与协议

一个「流式 Agent 对话」的最小可跑参考实现：后端用 FastAPI 吐 SSE，前端用统一消息状态机消费，
Gen-UI 组件由后端以声明式 payload 下发。

```
browser ──POST /api/chat──▶ Next Route Handler ──POST /api/v1/agent/stream──▶ FastAPI
        ◀──SSE(text/event-stream)──           ◀──SSE──
```

## 目录

```
apps/
  agent-api/                  FastAPI + Pydantic
    app/schemas/base.py       CamelModel：对外统一 camelCase
    app/schemas/components.py Gen-UI 组件契约（ChartCard / ActionConfirmCard）
    app/schemas/events.py     SSE 事件联合（以 type 为判别键）
    app/agent/script.py       确定性模拟脚本
    app/agent/ledger.py       内存重放窗口（断点续传）
    app/agent/sse.py          SSE 帧编码
    app/agent/streamer.py     SSE 推送 + 断连检测
    app/main.py               路由 + CORS
  web/                        Next.js App Router
    src/store/protocol.ts     ← 与 events.py / components.py 逐字段对齐
    src/store/types.ts        消息状态机类型
    src/store/chatReducer.ts  事件 → 状态流转（纯函数，可单测）
    src/hooks/useAgentStream.ts fetch + ReadableStream + 中断 + 续传
    src/lib/sse.ts            SSE 解析
    src/app/api/chat/route.ts 同源代理
    src/components/gen-ui/    Gen-UI 渲染器
```

## 事件协议

所有事件共享信封：`eventId`（递增序号，同时写进 SSE 的 `id:`）、`messageId`、`type`、`payload`。

| type | payload | 前端状态 |
| --- | --- | --- |
| `thinking_delta` | `blockId, delta` | `thinking` |
| `tool_start` | `blockId, toolCallId, toolName, args` | `calling_tool` |
| `tool_result` | `blockId, toolCallId, toolName, status, result?, error?, durationMs?` | `calling_tool` |
| `ui_component` | `blockId, componentName, props`（按 `componentName` 判别） | `ChartCard`→`streaming`；`ActionConfirmCard`→`awaiting_action` |
| `text_delta` | `blockId, delta` | `streaming` |
| `done` | `status, finishReason, totalEvents, elapsedMs` | `completed` / `interrupted` |
| `error` | `code, message, retryable` | `error` |

`ui_component.componentName` 是封闭枚举 `Literal['ChartCard', 'ActionConfirmCard']`。
新增组件必须同时改三处：`components.py`、`protocol.ts`、`GenUIBlock.tsx` 的 switch ——
缺任何一处，校验或编译就会挂，不会留到线上。

**对齐自检**：`GET http://127.0.0.1:8000/api/v1/agent/protocol/schema` 返回联合类型的 JSON Schema，
含 `discriminator.propertyName = "type"` 与 7 个分支的 mapping。

## 断点续传语义

1. 客户端把每条事件的 `eventId` 记到 `AgentMessage.lastEventId`。
2. 中断（`AbortController.abort()`）或网络断掉后，重发同一 `messageId` + `Last-Event-ID` 头。
3. 服务端在 ledger 里定位游标，从**下一条**开始重放 —— 脚本是预先算好的，重放内容与首次逐字节一致。
4. 游标不在窗口内（服务重启 / 被淘汰）→ `410 resume_window_expired`。
5. 每个 block 都带 `blockId`，前端按 id upsert，重放天然幂等，不产生重复气泡。

## 启动

```bash
# 终端 1：后端
cd apps/agent-api && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt \
  && .venv/bin/uvicorn app.main:app --reload --port 8000

# 终端 2：前端
cd apps/web && pnpm install && pnpm dev
```

打开 http://localhost:3000 。

## 验收清单

- [ ] 发一条消息，依次看到：思考块流式吐字 → 工具卡片 → 图表 → 正文 → 确认卡片 → 完成
- [ ] 中途点「停止」→ 状态变 `interrupted`，出现「从 xxxxxx 续传」
- [ ] 点续传 → 从断点之后继续，已渲染内容不重复
- [ ] 点确认卡片 → 提示「已确认 xxx」
- [ ] 关掉后端再发一条 → 前端报 `upstream_unreachable`（502）
