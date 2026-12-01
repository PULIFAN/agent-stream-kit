'use client';

/**
 * React glue between the headless `stream-core` package and the UI.
 *
 * Owns: chat state (via `chatReducer`), localStorage persistence (HITL survives
 * F5), the memory-only BYOK config, reconnect surfaced to the UI, explicit
 * stop and the `pagehide` beacon.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import {
  type AgentMessage,
  type ChatAction,
  chatReducer,
  initialChatState,
  isBusy,
  isTerminalStatus,
  type LlmConfig,
  type ScenarioId,
  StreamClient,
  type StreamEvent,
  type StreamRequest,
} from '@agent-stream-kit/stream-core';

const STORAGE_KEY = 'agent-stream-kit.chat.v1';
/** Persisted payload cap: drop the oldest messages beyond this size. */
const STORAGE_LIMIT = 512 * 1024;

export interface ReconnectInfo {
  messageId: string;
  attempt: number;
  delayMs: number;
}

function makeId(prefix: string): string {
  const uuid =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  return `${prefix}_${uuid.replaceAll('-', '').slice(0, 12)}`;
}

/** Fresh-tab session id (new tab = new conversation, reload keeps it). */
function getSessionId(): string {
  if (typeof window === 'undefined') return 'sess_server';
  const existing = window.sessionStorage.getItem('agent-stream-kit.session');
  if (existing) return existing;
  const id = makeId('sess');
  window.sessionStorage.setItem('agent-stream-kit.session', id);
  return id;
}

/** Messages that were mid-flight when the tab closed become `interrupted`. */
function normalizeRestored(messages: AgentMessage[]): AgentMessage[] {
  return messages.map((message) =>
    isTerminalStatus(message.status) ? message : { ...message, status: 'interrupted' as const },
  );
}

function loadMessages(): AgentMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return normalizeRestored(parsed as AgentMessage[]);
  } catch {
    return [];
  }
}

function saveMessages(messages: AgentMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    let slice = messages;
    let raw = JSON.stringify(slice);
    while (raw.length > STORAGE_LIMIT && slice.length > 1) {
      slice = slice.slice(1);
      raw = JSON.stringify(slice);
    }
    window.localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Quota errors are non-fatal: the UI works without persistence.
  }
}

export interface UseAgentChat {
  messages: AgentMessage[];
  reconnecting: ReconnectInfo | null;
  llmConfig: LlmConfig | null;
  setLlmConfig: (config: LlmConfig | null) => void;
  send: (prompt: string, scenarioId?: ScenarioId) => void;
  stop: (messageId: string) => void;
  decide: (messageId: string, toolCallId: string, decision: 'approve' | 'reject') => void;
  reset: () => void;
  isBusyFor: (messageId: string) => boolean;
  hasRunning: boolean;
}

export function useAgentChat(): UseAgentChat {
  const [state, dispatch] = useReducer(chatReducer, undefined, (): ReturnType<typeof chatReducer> => ({
    ...initialChatState,
    messages: loadMessages(),
  }));
  const [reconnecting, setReconnecting] = useState<ReconnectInfo | null>(null);
  const [llmConfig, setLlmConfigState] = useState<LlmConfig | null>(null);

  const sessionId = useMemo(getSessionId, []);
  const llmRef = useRef<LlmConfig | null>(null);
  llmRef.current = llmConfig;

  const client = useMemo(
    () =>
      new StreamClient({
        endpoints: { stream: '/api/chat', cancel: '/api/chat/cancel', action: '/api/chat/action' },
        getHeaders: () => StreamClient.llmHeaders(llmRef.current),
      }),
    [],
  );

  // ------------------------------------------------------------- persistence
  useEffect(() => {
    saveMessages(state.messages);
  }, [state.messages]);

  // -------------------------------------------------- pagehide cancel beacon
  useEffect(() => {
    const onHide = () => {
      for (const message of state.messages) {
        if (isBusy(message.status)) client.cancelOnUnload(message.id);
      }
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [client, state.messages]);

  const startRun = useCallback(
    (messageId: string, spec: { request: StreamRequest; lastEventId?: number; action?: Parameters<StreamClient['run']>[0]['action'] }) => {
      setReconnecting(null);
      void client
        .run(spec, {
          onEvent: (event: StreamEvent) => dispatch({ type: 'EVENT', event }),
          onReconnect: (info) => setReconnecting({ messageId, ...info }),
        })
        .outcome.then((outcome) => {
          setReconnecting(null);
          if (outcome === 'reconnect_exhausted') {
            dispatch({
              type: 'FAIL',
              messageId,
              errorMessage: 'Connection lost and the retry budget is exhausted.',
            });
          } else if (outcome === 'failed') {
            dispatch({ type: 'FAIL', messageId, errorMessage: 'The agent run failed.' });
          }
        });
    },
    [client],
  );

  const historyFrom = useCallback(
    (upTo: string) =>
      state.messages
        .filter((message) => message.id !== upTo)
        .slice(-8)
        .flatMap((message) => {
          const content = message.blocks
            .filter((block) => block.type === 'text')
            .map((block) => (block.type === 'text' ? block.content : ''))
            .join('');
          if (!content) return [];
          return [{ role: message.role, content }];
        }),
    [state.messages],
  );

  const send = useCallback(
    (prompt: string, scenarioId?: ScenarioId) => {
      const trimmed = prompt.trim();
      if (!trimmed) return;

      const userMessage: AgentMessage = {
        id: makeId('usr'),
        role: 'user',
        status: 'completed',
        blocks: [{ id: makeId('blk'), type: 'text', content: trimmed }],
        lastEventId: 0,
        createdAt: Date.now(),
      };
      const messageId = makeId('msg');
      const assistantMessage: AgentMessage = {
        id: messageId,
        role: 'assistant',
        status: 'connecting',
        blocks: [],
        lastEventId: 0,
        createdAt: Date.now(),
      };
      dispatch({ type: 'SEND_START', message: userMessage });
      dispatch({ type: 'SEND_START', message: assistantMessage });

      startRun(messageId, {
        request: {
          session_id: sessionId,
          message_id: messageId,
          prompt: trimmed,
          scenario_id: scenarioId,
          history: historyFrom(userMessage.id),
        },
      });
    },
    [historyFrom, sessionId, startRun],
  );

  const stop = useCallback(
    (messageId: string) => {
      dispatch({ type: 'INTERRUPT', messageId });
      void client.cancel(messageId);
    },
    [client],
  );

  const decide = useCallback(
    (messageId: string, toolCallId: string, decision: 'approve' | 'reject') => {
      const message = state.messages.find((m) => m.id === messageId);
      if (!message) return;
      // Optimistic UI first; the server confirms through the resumed stream.
      dispatch({ type: 'DECISION', messageId, toolCallId, decision });
      startRun(messageId, {
        request: {
          session_id: sessionId,
          message_id: messageId,
          prompt: '',
          history: [],
        },
        lastEventId: message.lastEventId,
        action: { session_id: sessionId, message_id: messageId, tool_call_id: toolCallId, decision },
      });
    },
    [sessionId, startRun, state.messages],
  );

  const reset = useCallback(() => {
    client.abortAll();
    dispatch({ type: 'RESET' });
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, [client]);

  const isBusyFor = useCallback(
    (messageId: string) => {
      const message = state.messages.find((m) => m.id === messageId);
      return message ? isBusy(message.status) : false;
    },
    [state.messages],
  );

  const hasRunning = state.messages.some((m) => isBusy(m.status));

  return {
    messages: state.messages,
    reconnecting,
    llmConfig,
    setLlmConfig: setLlmConfigState,
    send,
    stop,
    decide,
    reset,
    isBusyFor,
    hasRunning,
  };
}

export type { ChatAction };
