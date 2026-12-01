/**
 * End-to-end event protocol and state-machine types.
 *
 * Every type here mirrors `apps/agent-api/app/schemas/events.py` field by field
 * (snake_case on the wire, no aliasing). Adding an event or component type means
 * changing both sides in the same commit.
 */

/* -------------------------------------------------------------------------- */
/* Generative UI payloads (discriminated by `componentName`)                  */
/* -------------------------------------------------------------------------- */

export type ChartCardPayload = {
  componentName: 'ChartCard';
  title: string;
  chartType: 'line' | 'bar';
  xKey: string;
  yKeys: string[];
  data: Record<string, string | number>[];
};

export type ActionConfirmCardPayload = {
  componentName: 'ActionConfirmCard';
  toolCallId: string;
  title: string;
  description: string;
  severity: 'low' | 'high';
  argsPreview: Record<string, unknown>;
};

export type GenUIPayload = ChartCardPayload | ActionConfirmCardPayload;

/* -------------------------------------------------------------------------- */
/* SSE events (discriminated by `type`)                                       */
/* -------------------------------------------------------------------------- */

export type ErrorCode = 'RESUMPTION_EXPIRED' | 'UPSTREAM_ERROR' | 'RATE_LIMITED' | 'INTERNAL_ERROR';

interface EventEnvelope<TType extends string, TPayload> {
  /** Monotonic integer string per `message_id`, starting at "1". Same value as the SSE `id:` field. */
  event_id: string;
  message_id: string;
  type: TType;
  payload: TPayload;
}

export type ThinkingDeltaEvent = EventEnvelope<'thinking_delta', { delta: string }>;
export type ToolStartEvent = EventEnvelope<
  'tool_start',
  { tool_call_id: string; tool_name: string; args: Record<string, unknown> }
>;
export type ToolResultEvent = EventEnvelope<
  'tool_result',
  { tool_call_id: string; result: unknown; is_error?: boolean }
>;
export type UIComponentEvent = EventEnvelope<'ui_component', GenUIPayload>;
export type TextDeltaEvent = EventEnvelope<'text_delta', { delta: string }>;
export type DoneEvent = EventEnvelope<'done', { reason: 'completed' | 'awaiting_action' }>;
export type ErrorEvent = EventEnvelope<
  'error',
  { code: ErrorCode; message: string; recoverable: boolean }
>;

export type StreamEvent =
  | ThinkingDeltaEvent
  | ToolStartEvent
  | ToolResultEvent
  | UIComponentEvent
  | TextDeltaEvent
  | DoneEvent
  | ErrorEvent;

export type StreamEventType = StreamEvent['type'];

export const TERMINAL_EVENT_TYPES: ReadonlyArray<StreamEventType> = ['done', 'error'];

export function isTerminalEvent(event: StreamEvent): event is DoneEvent | ErrorEvent {
  return event.type === 'done' || event.type === 'error';
}

/**
 * Convention for a human-rejected tool call: the backend emits a `tool_result`
 * with `is_error: true` and this exact result shape. The reducer maps it to the
 * `rejected` block status instead of `failed`.
 */
export const REJECTED_RESULT_CODE = 'rejected_by_user';

export function isRejectionResult(result: unknown): boolean {
  return (
    typeof result === 'object' &&
    result !== null &&
    (result as { code?: unknown }).code === REJECTED_RESULT_CODE
  );
}

/* -------------------------------------------------------------------------- */
/* Frontend message & block state machine                                     */
/* -------------------------------------------------------------------------- */

export type MessageStatus =
  | 'idle'
  | 'connecting'
  | 'thinking'
  | 'calling_tool'
  | 'streaming'
  | 'awaiting_action'
  | 'completed'
  | 'interrupted'
  | 'error';

export type ToolCallStatus = 'running' | 'success' | 'failed' | 'rejected';

export type ContentBlock =
  | { id: string; type: 'thinking'; content: string }
  | {
      id: string;
      type: 'tool_call';
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
      status: ToolCallStatus;
      result?: unknown;
    }
  | { id: string; type: 'gen_ui'; payload: GenUIPayload; decision?: 'approve' | 'reject' }
  | { id: string; type: 'text'; content: string };

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  status: MessageStatus;
  blocks: ContentBlock[];
  /** Last consumed `event_id` as a number. Starts at 0. Drives the idempotency guard. */
  lastEventId: number;
  errorMessage?: string;
  createdAt: number;
}

export const TERMINAL_STATUSES: ReadonlyArray<MessageStatus> = [
  'completed',
  'awaiting_action',
  'interrupted',
  'error',
];

export function isTerminalStatus(status: MessageStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Statuses in which an unexpected stream end should trigger an automatic reconnect. */
export function isReconnectable(status: MessageStatus): boolean {
  return !isTerminalStatus(status);
}

export function isBusy(status: MessageStatus): boolean {
  return (
    status === 'connecting' ||
    status === 'thinking' ||
    status === 'calling_tool' ||
    status === 'streaming'
  );
}

/* -------------------------------------------------------------------------- */
/* Request payloads (= backend Pydantic request models)                       */
/* -------------------------------------------------------------------------- */

export interface HistoryItem {
  role: 'user' | 'assistant' | 'tool';
  content: string;
}

export interface StreamRequest {
  session_id: string;
  message_id: string;
  prompt: string;
  scenario_id?: ScenarioId;
  history: HistoryItem[];
}

export type ScenarioId = 'metrics-chart' | 'hitl-confirm' | 'markdown-stress' | 'network-drop';

export interface CancelRequest {
  message_id: string;
}

export interface ActionRequest {
  session_id: string;
  message_id: string;
  tool_call_id: string;
  decision: 'approve' | 'reject';
}

/** BYOK credentials. Held in memory only; never persisted. */
export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface ChatState {
  messages: AgentMessage[];
}

export const initialChatState: ChatState = { messages: [] };
