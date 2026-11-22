'use client';

import { useCallback, useMemo, useReducer, useRef, useState } from 'react';

import { readSSE } from '@/lib/sse';
import { chatReducer, initialChatState } from '@/store/chatReducer';
import type { AgentStreamEvent, StreamRequestPayload } from '@/store/protocol';
import { canResumeMessage, type AgentMessage } from '@/store/types';

export const DEFAULT_ENDPOINT = '/api/chat';

interface PendingRequest {
  conversationId: string;
  message: string;
  messageId: string;
}

export interface UseAgentStreamOptions {
  /** 默认走同源的 Next 代理，避免 CORS 与 token 外泄 */
  endpoint?: string;
  conversationId?: string;
  onEvent?: (event: AgentStreamEvent) => void;
}

export interface UseAgentStreamResult {
  messages: AgentMessage[];
  isStreaming: boolean;
  error: string | null;
  /** 是否有可以续传的中断/失败消息 */
  canResume: boolean;
  send: (text: string) => void;
  stop: () => void;
  resume: () => void;
  reset: () => void;
}

async function readErrorDetail(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { message?: string; detail?: string };
    return payload.message ?? payload.detail ?? `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export function useAgentStream(options: UseAgentStreamOptions = {}): UseAgentStreamResult {
  const { endpoint = DEFAULT_ENDPOINT, conversationId = 'demo', onEvent } = options;

  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const pendingRef = useRef<PendingRequest | null>(null);
  /** messageId -> 已消费的最后一条 eventId（SSE 的 `id:`） */
  const cursorRef = useRef<Record<string, string | undefined>>({});
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const run = useCallback(
    async (request: PendingRequest, resume: boolean) => {
      setIsStreaming(true);
      setError(null);

      const controller = new AbortController();
      abortRef.current = controller;

      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      };

      if (resume) {
        const cursor = cursorRef.current[request.messageId];
        if (cursor) headers['last-event-id'] = cursor;
      }

      const body: StreamRequestPayload = {
        conversationId: request.conversationId,
        message: request.message,
        messageId: request.messageId,
      };

      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          cache: 'no-store',
          signal: controller.signal,
        });

        if (!response.ok) {
          const detail = await readErrorDetail(response);
          setError(detail);
          dispatch({ type: 'STREAM_FAILED', messageId: request.messageId, reason: detail });
          return;
        }

        if (!response.body) {
          throw new Error('响应没有 body，无法读取 SSE 流');
        }

        let sawTerminal = false;

        await readSSE(response.body, (frame) => {
          let event: AgentStreamEvent;
          try {
            event = JSON.parse(frame.data) as AgentStreamEvent;
          } catch {
            return; // 坏帧直接跳过，不打断整条流
          }

          // 优先用帧里的 id，其次用 data 里的 eventId
          cursorRef.current[event.messageId] = event.eventId ?? frame.id;
          if (event.type === 'done' || event.type === 'error') sawTerminal = true;

          dispatch({ type: 'EVENT', event });
          onEventRef.current?.(event);
        });

        // 流正常结束但没收到终结事件 —— 一般是上游被掐断
        if (!sawTerminal) {
          dispatch({
            type: 'STREAM_INTERRUPTED',
            messageId: request.messageId,
            reason: '连接提前关闭，未收到 done 事件',
          });
        }
      } catch (err) {
        if (controller.signal.aborted) {
          dispatch({
            type: 'STREAM_INTERRUPTED',
            messageId: request.messageId,
            reason: '已手动中断。点「续传」可从断点接着接收。',
          });
        } else {
          const reason = err instanceof Error ? err.message : '未知网络错误';
          setError(reason);
          dispatch({ type: 'STREAM_FAILED', messageId: request.messageId, reason });
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [endpoint],
  );

  const send = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isStreaming) return;

      const messageId = `msg_${crypto.randomUUID()}`;
      const now = Date.now();

      dispatch({
        type: 'USER_APPENDED',
        message: {
          id: `usr_${crypto.randomUUID()}`,
          role: 'user',
          status: 'completed',
          blocks: [{ id: `b_${crypto.randomUUID()}`, type: 'text', content: trimmed }],
          createdAt: now,
        },
      });

      // 助手消息的 id 直接用 messageId：服务端回传的 messageId 就是它，
      // reducer 靠这个字段定位到该更新哪条消息。
      dispatch({
        type: 'ASSISTANT_CREATED',
        message: {
          id: messageId,
          role: 'assistant',
          status: 'connecting',
          blocks: [],
          createdAt: now + 1,
        },
      });

      const request: PendingRequest = { conversationId, message: trimmed, messageId };
      pendingRef.current = request;
      void run(request, false);
    },
    [conversationId, isStreaming, run],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const resume = useCallback(() => {
    const request = pendingRef.current;
    if (!request) return;
    if (!cursorRef.current[request.messageId]) return; // 一个事件都没收到，没有断点可续

    dispatch({ type: 'STREAM_RESUMED', messageId: request.messageId });
    void run(request, true);
  }, [run]);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    pendingRef.current = null;
    cursorRef.current = {};
    setError(null);
    dispatch({ type: 'RESET' });
  }, []);

  const lastAssistant = useMemo(
    () => [...state.messages].reverse().find((m) => m.role === 'assistant'),
    [state.messages],
  );

  const canResume = Boolean(lastAssistant && canResumeMessage(lastAssistant) && !isStreaming);

  return {
    messages: state.messages,
    isStreaming,
    error,
    canResume,
    send,
    stop,
    resume,
    reset,
  };
}
