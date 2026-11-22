import type { AgentStreamEvent } from './protocol';
import type { AgentMessage, ContentBlock, MessageStatus } from './types';

export interface ChatState {
  messages: AgentMessage[];
}

export const initialChatState: ChatState = { messages: [] };

export type ChatAction =
  | { type: 'USER_APPENDED'; message: AgentMessage }
  | { type: 'ASSISTANT_CREATED'; message: AgentMessage }
  | { type: 'STREAM_RESUMED'; messageId: string }
  | { type: 'EVENT'; event: AgentStreamEvent }
  | { type: 'STREAM_INTERRUPTED'; messageId: string; reason: string }
  | { type: 'STREAM_FAILED'; messageId: string; reason: string }
  | { type: 'RESET' };

/* -------------------------------------------------------------------------- */
/* 纯函数工具                                                                  */
/* -------------------------------------------------------------------------- */

/** 按 id 覆盖/追加块 —— 幂等，续传重放同一块不会产生重复内容 */
function upsertBlock(blocks: ContentBlock[], block: ContentBlock): ContentBlock[] {
  const index = blocks.findIndex((b) => b.id === block.id);
  if (index === -1) return [...blocks, block];
  const next = blocks.slice();
  next[index] = block;
  return next;
}

/** 把 delta 追加到指定块末尾；块不存在则创建 */
function appendDelta(
  blocks: ContentBlock[],
  blockId: string,
  delta: string,
  kind: 'thinking' | 'text',
): ContentBlock[] {
  const index = blocks.findIndex((b) => b.id === blockId);
  if (index === -1) {
    return [
      ...blocks,
      kind === 'thinking'
        ? { id: blockId, type: 'thinking', content: delta }
        : { id: blockId, type: 'text', content: delta },
    ];
  }
  const block = blocks[index];
  if (!block || block.type !== kind) return blocks;
  const next = blocks.slice();
  next[index] = { ...block, content: block.content + delta };
  return next;
}

function assertNever(value: never): never {
  throw new Error(`未处理的事件类型: ${JSON.stringify(value)}`);
}

/* -------------------------------------------------------------------------- */
/* 事件 → 消息状态机                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 状态流转（与 MessageStatus 对齐）：
 *   thinking_delta → thinking
 *   tool_start     → calling_tool
 *   tool_result    → calling_tool（保留，等后续事件再推进）
 *   ui_component   → ActionConfirmCard 需要用户决定 → awaiting_action；纯展示组件 → streaming
 *   text_delta     → streaming
 *   done           → completed | interrupted
 *   error          → error
 */
function applyEvent(message: AgentMessage, event: AgentStreamEvent): AgentMessage {
  // 每条事件都推进游标：哪怕这条事件只影响 UI，它也是「已消费」的
  const base: AgentMessage = { ...message, lastEventId: event.eventId };

  switch (event.type) {
    case 'thinking_delta':
      return {
        ...base,
        status: 'thinking',
        blocks: appendDelta(message.blocks, event.payload.blockId, event.payload.delta, 'thinking'),
      };

    case 'tool_start':
      return {
        ...base,
        status: 'calling_tool',
        blocks: upsertBlock(message.blocks, {
          id: event.payload.blockId,
          type: 'tool_call',
          toolName: event.payload.toolName,
          args: event.payload.args,
          status: 'running',
        }),
      };

    case 'tool_result': {
      const { blockId, status, result, error, durationMs } = event.payload;
      const blocks = message.blocks.map((block) =>
        block.id === blockId && block.type === 'tool_call'
          ? { ...block, status, result, error, durationMs }
          : block,
      );
      return { ...base, status: 'calling_tool', blocks };
    }

    case 'ui_component': {
      const { blockId, componentName, props } = event.payload;
      const block: ContentBlock =
        componentName === 'ChartCard'
          ? { id: blockId, type: 'gen_ui', componentName: 'ChartCard', props }
          : { id: blockId, type: 'gen_ui', componentName: 'ActionConfirmCard', props };

      // 需要用户拍板的卡片把状态推到 awaiting_action；其余继续 streaming
      const status: MessageStatus =
        componentName === 'ActionConfirmCard' ? 'awaiting_action' : 'streaming';

      return { ...base, status, blocks: upsertBlock(message.blocks, block) };
    }

    case 'text_delta':
      return {
        ...base,
        status: 'streaming',
        blocks: appendDelta(message.blocks, event.payload.blockId, event.payload.delta, 'text'),
      };

    case 'done':
      return {
        ...base,
        status: event.payload.status === 'interrupted' ? 'interrupted' : 'completed',
      };

    case 'error':
      return { ...base, status: 'error', errorMessage: event.payload.message };

    default:
      return assertNever(event);
  }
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
  const messages = state.messages.slice();
  messages[index] = update(current);
  return { ...state, messages };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'USER_APPENDED':
    case 'ASSISTANT_CREATED':
      return { ...state, messages: [...state.messages, action.message] };

    case 'STREAM_RESUMED':
      return updateMessage(state, action.messageId, (m) => ({
        ...m,
        status: 'connecting',
        errorMessage: undefined,
      }));

    case 'EVENT':
      return updateMessage(state, action.event.messageId, (m) => applyEvent(m, action.event));

    case 'STREAM_INTERRUPTED':
      return updateMessage(state, action.messageId, (m) => ({
        ...m,
        status: 'interrupted',
        errorMessage: action.reason,
      }));

    case 'STREAM_FAILED':
      return updateMessage(state, action.messageId, (m) => ({
        ...m,
        status: 'error',
        errorMessage: action.reason,
      }));

    case 'RESET':
      return initialChatState;

    default:
      return state;
  }
}
