/**
 * SSE 事件协议 —— 与 `apps/agent-api/app/schemas/{events,components}.py` 逐字段对齐。
 *
 * 对齐手段：
 * 1. 后端所有模型继承 `CamelModel`，序列化走 camelCase，TS 里不用做任何 key 转换。
 * 2. 两侧都用「以 type 为判别键的封闭联合」，新增事件类型必须两侧同时改。
 * 3. 视觉上想确认没漂移：`GET http://127.0.0.1:8000/api/v1/agent/protocol/schema` 拿 JSON Schema 比对。
 */

/** 事件类型枚举（= 后端 EventType） */
export type EventType =
  | 'thinking_delta'
  | 'tool_start'
  | 'tool_result'
  | 'ui_component'
  | 'text_delta'
  | 'done'
  | 'error';

/* -------------------------------------------------------------------------- */
/* Gen-UI 组件 props（= 后端 components.py）                                    */
/* -------------------------------------------------------------------------- */

export interface ChartSeries {
  name: string;
  data: number[];
  color?: string;
}

export interface ChartCardProps {
  title: string;
  subtitle?: string;
  chartType: 'line' | 'bar' | 'area';
  categories: string[];
  series: ChartSeries[];
  unit?: string;
  insight?: string;
}

export interface ActionItem {
  label: string;
  value: string;
}

export interface ActionConfirmCardProps {
  title: string;
  description: string;
  actionId: string;
  args: Record<string, unknown>;
  details: ActionItem[];
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
}

/** 组件名封闭枚举（= 后端 ComponentName） */
export type ComponentName = 'ChartCard' | 'ActionConfirmCard';

/** ui_component 的 payload：以 componentName 为判别键的联合，扁平结构 */
export type ChartCardComponent = {
  blockId: string;
  componentName: 'ChartCard';
  props: ChartCardProps;
};

export type ActionConfirmCardComponent = {
  blockId: string;
  componentName: 'ActionConfirmCard';
  props: ActionConfirmCardProps;
};

export type UIComponentPayload = ChartCardComponent | ActionConfirmCardComponent;

/* -------------------------------------------------------------------------- */
/* 事件信封                                                                    */
/* -------------------------------------------------------------------------- */

interface EventEnvelope<TType extends EventType, TPayload> {
  /** 服务端单调递增序号，SSE 的 `id:` 字段同源 */
  eventId: string;
  messageId: string;
  type: TType;
  payload: TPayload;
}

export type ThinkingDeltaEvent = EventEnvelope<
  'thinking_delta',
  { blockId: string; delta: string }
>;

export type ToolStartEvent = EventEnvelope<
  'tool_start',
  {
    blockId: string;
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
  }
>;

export type ToolResultEvent = EventEnvelope<
  'tool_result',
  {
    blockId: string;
    toolCallId: string;
    toolName: string;
    status: 'success' | 'failed';
    result?: unknown;
    error?: string;
    durationMs?: number;
  }
>;

export type UIComponentEvent = EventEnvelope<'ui_component', UIComponentPayload>;

export type TextDeltaEvent = EventEnvelope<'text_delta', { blockId: string; delta: string }>;

export type DoneEvent = EventEnvelope<
  'done',
  {
    status: 'completed' | 'interrupted';
    finishReason: 'mock_complete' | 'client_abort';
    totalEvents: number;
    elapsedMs: number;
  }
>;

export type ErrorEvent = EventEnvelope<
  'error',
  { code: string; message: string; retryable: boolean }
>;

/** 全量事件联合 —— 所有 switch 都必须穷尽它 */
export type AgentStreamEvent =
  | ThinkingDeltaEvent
  | ToolStartEvent
  | ToolResultEvent
  | UIComponentEvent
  | TextDeltaEvent
  | DoneEvent
  | ErrorEvent;

/** 终结事件（拿到它这一轮就结束了） */
export type TerminalEvent = DoneEvent | ErrorEvent;

export function isTerminal(event: AgentStreamEvent): event is TerminalEvent {
  return event.type === 'done' || event.type === 'error';
}

/** 请求体（= 后端 StreamRequest） */
export interface StreamRequestPayload {
  conversationId: string;
  message: string;
  messageId: string;
}
