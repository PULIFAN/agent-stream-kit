/**
 * Pure message state machine. `chatReducer(state, action)` is the single place
 * where SSE events become UI state, so it must stay free of React, network and
 * time. Every rule below is covered by `__tests__/reducer.test.ts`.
 */

import {
  type AgentMessage,
  type ChatState,
  type ContentBlock,
  initialChatState,
  isRejectionResult,
  type MessageStatus,
  type StreamEvent,
} from './types';

export type ChatAction =
  /** Create the assistant message, or wake an existing one (same `message_id`) back to `connecting`. */
  | { type: 'SEND_START'; message: AgentMessage }
  /** Re-attaching to a live stream (reconnect / reload). */
  | { type: 'RESUME'; messageId: string }
  | { type: 'EVENT'; event: StreamEvent }
  /** Explicit user stop. Keeps every rendered block. */
  | { type: 'INTERRUPT'; messageId: string; errorMessage?: string }
  /** Unrecoverable error or reconnect budget exhausted. */
  | { type: 'FAIL'; messageId: string; errorMessage: string }
  /** Optimistic decision for an `ActionConfirmCard` (survives reload via localStorage). */
  | { type: 'DECISION'; messageId: string; toolCallId: string; decision: 'approve' | 'reject' }
  | { type: 'RESET' };

export type { ChatState };

function parseEventId(event: StreamEvent): number | null {
  const value = Number(event.event_id);
  return Number.isFinite(value) ? value : null;
}

function updateMessage(
  state: ChatState,
  messageId: string,
  update: (message: AgentMessage) => AgentMessage,
): ChatState {
  const index = state.messages.findIndex((m) => m.id === messageId);
  if (index === -1) return state;
  const current = state.messages[index];
  if (!current) return state;
  const next = update(current);
  if (next === current) return state;
  const messages = state.messages.slice();
  messages[index] = next;
  return { ...state, messages };
}

/** Append `delta` to the trailing block if it is of `kind`, otherwise push a new block. */
function appendDelta(blocks: ContentBlock[], kind: 'thinking' | 'text', delta: string, blockId: string) {
  const last = blocks[blocks.length - 1];
  if (last && last.type === kind) {
    const next = blocks.slice(0, -1);
    next.push({ ...last, content: last.content + delta });
    return next;
  }
  const block: ContentBlock =
    kind === 'thinking' ? { id: blockId, type: 'thinking', content: delta } : { id: blockId, type: 'text', content: delta };
  return [...blocks, block];
}

function applyEvent(message: AgentMessage, event: StreamEvent): AgentMessage {
  const eventId = parseEventId(event);
  // Rule 1 — idempotency guard: anything at or below the cursor is a duplicate.
  if (eventId === null || eventId <= message.lastEventId) return message;

  const base: AgentMessage = { ...message, lastEventId: eventId };

  switch (event.type) {
    case 'thinking_delta':
      return {
        ...base,
        status: 'thinking',
        blocks: appendDelta(message.blocks, 'thinking', event.payload.delta, `thinking_${eventId}`),
      };

    case 'tool_start':
      return {
        ...base,
        status: 'calling_tool',
        blocks: [
          ...message.blocks,
          {
            id: `tool_${event.payload.tool_call_id}`,
            type: 'tool_call',
            toolCallId: event.payload.tool_call_id,
            toolName: event.payload.tool_name,
            args: event.payload.args,
            status: 'running',
          },
        ],
      };

    case 'tool_result': {
      const { tool_call_id, result, is_error } = event.payload;
      const status = is_error ? (isRejectionResult(result) ? 'rejected' : 'failed') : 'success';
      const decision = status === 'rejected' ? 'reject' : status === 'success' ? 'approve' : undefined;
      return {
        ...base,
        status: 'calling_tool',
        blocks: message.blocks.map((block) => {
          if (block.type === 'tool_call' && block.toolCallId === tool_call_id) {
            return { ...block, status, result };
          }
          if (block.type === 'gen_ui' && block.payload.componentName === 'ActionConfirmCard') {
            if (block.payload.toolCallId !== tool_call_id) return block;
            return decision && !block.decision ? { ...block, decision } : block;
          }
          return block;
        }),
      };
    }

    case 'ui_component':
      return {
        ...base,
        blocks: [
          ...message.blocks,
          { id: `ui_${eventId}`, type: 'gen_ui', payload: event.payload },
        ],
      };

    case 'text_delta':
      return {
        ...base,
        status: 'streaming',
        blocks: appendDelta(message.blocks, 'text', event.payload.delta, `text_${eventId}`),
      };

    case 'done':
      return { ...base, status: event.payload.reason === 'awaiting_action' ? 'awaiting_action' : 'completed' };

    case 'error': {
      if (event.payload.recoverable) {
        // The client will retry; only exhaust the message once the budget is spent (FAIL).
        return base;
      }
      return { ...base, status: 'error', errorMessage: event.payload.message };
    }

    default: {
      const exhaustive: never = event;
      throw new Error(`Unhandled stream event: ${JSON.stringify(exhaustive)}`);
    }
  }
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'SEND_START': {
      if (state.messages.some((m) => m.id === action.message.id)) {
        return updateMessage(state, action.message.id, (m) => ({
          ...m,
          status: 'connecting',
          errorMessage: undefined,
        }));
      }
      return { ...state, messages: [...state.messages, action.message] };
    }

    case 'RESUME':
      return updateMessage(state, action.messageId, (m) => ({
        ...m,
        status: 'connecting',
        errorMessage: undefined,
      }));

    case 'EVENT':
      return updateMessage(state, action.event.message_id, (m) => applyEvent(m, action.event));

    case 'INTERRUPT':
      return updateMessage(state, action.messageId, (m) => ({
        ...m,
        status: 'interrupted',
        errorMessage: action.errorMessage,
      }));

    case 'FAIL':
      return updateMessage(state, action.messageId, (m) => ({
        ...m,
        status: 'error',
        errorMessage: action.errorMessage,
      }));

    case 'DECISION':
      return updateMessage(state, action.messageId, (m) => ({
        ...m,
        status: 'connecting',
        errorMessage: undefined,
        blocks: m.blocks.map((block) =>
          block.type === 'gen_ui' &&
          block.payload.componentName === 'ActionConfirmCard' &&
          block.payload.toolCallId === action.toolCallId
            ? { ...block, decision: action.decision }
            : block,
        ),
      }));

    case 'RESET':
      return initialChatState;

    default: {
      const exhaustive: never = action;
      throw new Error(`Unhandled chat action: ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** Convenience helper for UI: the status label to render for a message. */
export function statusLabel(status: MessageStatus): string {
  switch (status) {
    case 'idle':
      return 'Idle';
    case 'connecting':
      return 'Connecting';
    case 'thinking':
      return 'Thinking';
    case 'calling_tool':
      return 'Calling tool';
    case 'streaming':
      return 'Streaming';
    case 'awaiting_action':
      return 'Awaiting approval';
    case 'completed':
      return 'Completed';
    case 'interrupted':
      return 'Interrupted';
    case 'error':
      return 'Error';
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}
