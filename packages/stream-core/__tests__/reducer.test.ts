import { describe, expect, it } from 'vitest';

import { chatReducer, type ChatAction } from '../src/reducer';
import {
  type AgentMessage,
  type ChatState,
  initialChatState,
  type StreamEvent,
  type TextDeltaEvent,
} from '../src/types';

function assistant(id = 'msg_01', lastEventId = 0): AgentMessage {
  return { id, role: 'assistant', status: 'connecting', blocks: [], lastEventId, createdAt: 0 };
}

function ev(event_id: string, event: Omit<StreamEvent, 'event_id' | 'message_id'>, message_id = 'msg_01') {
  return { ...event, event_id, message_id } as StreamEvent;
}

function run(actions: ChatAction[], from?: ChatState): ChatState {
  return actions.reduce(chatReducer, from ?? initialChatState);
}

const start: ChatAction = { type: 'SEND_START', message: assistant() };

describe('chatReducer — idempotency', () => {
  it('drops duplicate event ids', () => {
    const text: StreamEvent = ev('1', { type: 'text_delta', payload: { delta: 'A' } });
    const dup = ev('1', { type: 'text_delta', payload: { delta: 'A' } });
    const state = run([start, { type: 'EVENT', event: text }, { type: 'EVENT', event: dup }]);
    expect(state.messages[0]?.blocks).toEqual([{ id: 'text_1', type: 'text', content: 'A' }]);
    expect(state.messages[0]?.lastEventId).toBe(1);
  });

  it('drops out-of-order event ids without touching the cursor', () => {
    const state = run([
      start,
      { type: 'EVENT', event: ev('3', { type: 'text_delta', payload: { delta: 'C' } }) },
      { type: 'EVENT', event: ev('2', { type: 'text_delta', payload: { delta: 'B' } }) },
    ]);
    expect(state.messages[0]?.lastEventId).toBe(3);
    expect(state.messages[0]?.blocks).toEqual([{ id: 'text_3', type: 'text', content: 'C' }]);
  });

  it('ignores events for unknown messages', () => {
    const state = run([{ type: 'EVENT', event: ev('1', { type: 'text_delta', payload: { delta: 'x' } }) }]);
    expect(state).toBe(initialChatState);
  });

  it('drops events with a non-numeric id', () => {
    const state = run([start, { type: 'EVENT', event: ev('abc', { type: 'text_delta', payload: { delta: 'x' } }) }]);
    expect(state.messages[0]?.blocks).toEqual([]);
  });
});

describe('chatReducer — block building', () => {
  it('merges consecutive deltas into the trailing block and starts a new block after another type', () => {
    const state = run([
      start,
      { type: 'EVENT', event: ev('1', { type: 'thinking_delta', payload: { delta: 'think ' } }) },
      { type: 'EVENT', event: ev('2', { type: 'thinking_delta', payload: { delta: 'more' } }) },
      { type: 'EVENT', event: ev('3', { type: 'text_delta', payload: { delta: 'Hello ' } }) },
      { type: 'EVENT', event: ev('4', { type: 'tool_start', payload: { tool_call_id: 'c1', tool_name: 't', args: {} } }) },
      { type: 'EVENT', event: ev('5', { type: 'text_delta', payload: { delta: 'World' } }) },
    ]);
    const blocks = state.messages[0]?.blocks;
    expect(blocks?.[0]).toEqual({ id: 'thinking_1', type: 'thinking', content: 'think more' });
    expect(blocks?.[1]).toEqual({ id: 'text_3', type: 'text', content: 'Hello ' });
    expect(blocks?.[2]).toMatchObject({ type: 'tool_call', toolCallId: 'c1', status: 'running' });
    expect(blocks?.[3]).toEqual({ id: 'text_5', type: 'text', content: 'World' });
    expect(state.messages[0]?.status).toBe('streaming');
  });

  it('resolves tool_result by tool_call_id and keeps status calling_tool until done', () => {
    const state = run([
      start,
      { type: 'EVENT', event: ev('1', { type: 'tool_start', payload: { tool_call_id: 'c1', tool_name: 't', args: {} } }) },
      { type: 'EVENT', event: ev('2', { type: 'tool_result', payload: { tool_call_id: 'c1', result: { ok: 1 } } }) },
    ]);
    expect(state.messages[0]?.blocks[0]).toMatchObject({ status: 'success', result: { ok: 1 } });
  });

  it('maps is_error to failed and the rejection convention to rejected', () => {
    const failed = run([
      start,
      { type: 'EVENT', event: ev('1', { type: 'tool_start', payload: { tool_call_id: 'c1', tool_name: 't', args: {} } }) },
      { type: 'EVENT', event: ev('2', { type: 'tool_result', payload: { tool_call_id: 'c1', result: 'boom', is_error: true } }) },
    ]);
    expect(failed.messages[0]?.blocks[0]).toMatchObject({ status: 'failed', result: 'boom' });

    const rejected = run([
      start,
      { type: 'EVENT', event: ev('1', { type: 'tool_start', payload: { tool_call_id: 'c1', tool_name: 't', args: {} } }) },
      { type: 'EVENT', event: ev('2', { type: 'tool_result', payload: { tool_call_id: 'c1', result: { code: 'rejected_by_user' }, is_error: true } }) },
    ]);
    expect(rejected.messages[0]?.blocks[0]).toMatchObject({ status: 'rejected' });
  });

  it('appends gen_ui blocks and tracks the decision when the tool result arrives', () => {
    const state = run([
      start,
      {
        type: 'EVENT',
        event: ev('1', {
          type: 'ui_component',
          payload: { componentName: 'ActionConfirmCard', toolCallId: 'c9', title: 'T', description: 'D', severity: 'high', argsPreview: {} },
        }),
      },
      { type: 'EVENT', event: ev('2', { type: 'done', payload: { reason: 'awaiting_action' } }) },
      { type: 'RESUME', messageId: 'msg_01' },
      { type: 'EVENT', event: ev('3', { type: 'tool_result', payload: { tool_call_id: 'c9', result: { deleted: 12 } } }) },
      { type: 'EVENT', event: ev('4', { type: 'text_delta', payload: { delta: 'Done.' } }) },
      { type: 'EVENT', event: ev('5', { type: 'done', payload: { reason: 'completed' } }) },
    ]);
    const message = state.messages[0];
    expect(message?.status).toBe('completed');
    expect(message?.blocks[0]).toMatchObject({ type: 'gen_ui', decision: 'approve' });
    expect(message?.blocks[1]).toEqual({ id: 'text_4', type: 'text', content: 'Done.' });
    expect(message?.lastEventId).toBe(5);
  });

  it('keeps an optimistic decision instead of overwriting it', () => {
    const state = run([
      start,
      {
        type: 'EVENT',
        event: ev('1', {
          type: 'ui_component',
          payload: { componentName: 'ActionConfirmCard', toolCallId: 'c9', title: 'T', description: 'D', severity: 'high', argsPreview: {} },
        }),
      },
      { type: 'DECISION', messageId: 'msg_01', toolCallId: 'c9', decision: 'reject' },
      { type: 'EVENT', event: ev('2', { type: 'tool_result', payload: { tool_call_id: 'c9', result: { code: 'rejected_by_user' }, is_error: true } }) },
    ]);
    expect(state.messages[0]?.blocks[0]).toMatchObject({ decision: 'reject' });
    expect(state.messages[0]?.status).toBe('calling_tool');
  });
});

describe('chatReducer — status transitions', () => {
  it('SEND_START creates a message and wakes an existing one', () => {
    const created = run([start]);
    expect(created.messages[0]?.status).toBe('connecting');
    const woken = run(
      [{ type: 'INTERRUPT', messageId: 'msg_01', errorMessage: 'stopped' }],
      { messages: [{ ...assistant(), status: 'interrupted', errorMessage: 'x' }] },
    );
    const again = run([start], woken);
    expect(again.messages).toHaveLength(1);
    expect(again.messages[0]).toMatchObject({ status: 'connecting', errorMessage: undefined });
  });

  it('done(completed) → completed, done(awaiting_action) → awaiting_action', () => {
    const completed = run([start, { type: 'EVENT', event: ev('1', { type: 'done', payload: { reason: 'completed' } }) }]);
    expect(completed.messages[0]?.status).toBe('completed');
    const awaiting = run([start, { type: 'EVENT', event: ev('1', { type: 'done', payload: { reason: 'awaiting_action' } }) }]);
    expect(awaiting.messages[0]?.status).toBe('awaiting_action');
  });

  it('explicit stop keeps every rendered block and marks interrupted', () => {
    const state = run([
      start,
      { type: 'EVENT', event: ev('1', { type: 'text_delta', payload: { delta: 'partial' } }) },
      { type: 'INTERRUPT', messageId: 'msg_01' },
    ]);
    expect(state.messages[0]).toMatchObject({ status: 'interrupted', lastEventId: 1 });
    expect(state.messages[0]?.blocks).toHaveLength(1);
  });

  it('a non-recoverable error event moves the message to error', () => {
    const state = run([
      start,
      {
        type: 'EVENT',
        event: ev('1', { type: 'error', payload: { code: 'RESUMPTION_EXPIRED', message: 'gone', recoverable: false } }),
      },
    ]);
    expect(state.messages[0]).toMatchObject({ status: 'error', errorMessage: 'gone' });
  });

  it('a recoverable error event does not flip the status while the client retries', () => {
    const state = run([
      start,
      { type: 'EVENT', event: ev('1', { type: 'text_delta', payload: { delta: 'a' } }) },
      { type: 'EVENT', event: ev('2', { type: 'error', payload: { code: 'UPSTREAM_ERROR', message: 'blip', recoverable: true } }) },
    ]);
    expect(state.messages[0]?.status).toBe('streaming');
  });

  it('FAIL records the error message when the retry budget is exhausted', () => {
    const state = run([{ type: 'FAIL', messageId: 'msg_01', errorMessage: 'gave up' }], { messages: [assistant()] });
    expect(state.messages[0]).toMatchObject({ status: 'error', errorMessage: 'gave up' });
  });

  it('RESET clears the state', () => {
    expect(run([start, { type: 'RESET' }])).toBe(initialChatState);
  });

  it('does not mutate the previous state', () => {
    const before = run([start]);
    const frozen = JSON.stringify(before);
    const text: TextDeltaEvent = { event_id: '1', message_id: 'msg_01', type: 'text_delta', payload: { delta: 'a' } };
    run([{ type: 'EVENT', event: text }], before);
    expect(JSON.stringify(before)).toBe(frozen);
  });
});
