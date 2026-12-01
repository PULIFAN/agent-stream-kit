/**
 * Reconnect coordinator: exponential backoff, `AbortController` and explicit
 * cancel. Framework-agnostic — React glue lives in `apps/web`. `fetch` and
 * `sleep` are injectable so the retry policy is unit-testable without timers.
 */

import { iterateSSE, type SSEFrame } from './sseParser';
import type {
  ActionRequest,
  CancelRequest,
  DoneEvent,
  ErrorCode,
  ErrorEvent,
  LlmConfig,
  StreamEvent,
  StreamRequest,
} from './types';

export const DEFAULT_RECONNECT_DELAYS_MS: ReadonlyArray<number> = [500, 1000, 2000];

export const STREAM_ENDPOINTS = {
  stream: '/api/chat',
  cancel: '/api/chat/cancel',
  action: '/api/chat/action',
} as const;

export interface StreamClientOptions {
  endpoints?: Partial<typeof STREAM_ENDPOINTS>;
  fetch?: typeof fetch;
  /** Extra request headers (e.g. BYOK). Must come from memory only. */
  getHeaders?: () => Record<string, string>;
  reconnectDelays?: ReadonlyArray<number>;
  sleep?: (ms: number) => Promise<void>;
}

export interface TransportError {
  /** HTTP status (0 when the request itself failed to reach the server). */
  status: number;
  code: ErrorCode;
  message: string;
}

export interface StreamHandlers {
  onEvent: (event: StreamEvent) => void;
  onReconnect?: (info: { attempt: number; delayMs: number; lastEventId: number }) => void;
  /**
   * The request never turned into a stream (non-2xx / unreachable). Reported out of band
   * because a synthetic `error` event would collide with the reducer's idempotency guard.
   */
  onTransportError?: (error: TransportError) => void;
}

export type RunOutcome = 'completed' | 'awaiting_action' | 'aborted' | 'failed' | 'reconnect_exhausted';

export interface RunHandle {
  outcome: Promise<RunOutcome>;
  /** Local abort only: the server keeps producing (implicit disconnect). */
  abort: () => void;
  /** Abort + tell the server to stop the producer (explicit cancel). */
  cancel: () => Promise<void>;
}

export interface RunSpec {
  /** Body sent to `/stream` (also used on every reconnect). */
  request: StreamRequest;
  /** Cursor to resume from; 0 starts a fresh run. */
  lastEventId?: number;
  /** When set, the first request goes to `/action` and reconnects fall back to `/stream`. */
  action?: ActionRequest;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isTerminal(event: StreamEvent): event is DoneEvent | ErrorEvent {
  return event.type === 'done' || event.type === 'error';
}

function parseEvent(frame: SSEFrame): StreamEvent | null {
  try {
    const parsed: unknown = JSON.parse(frame.data);
    if (typeof parsed === 'object' && parsed !== null && 'type' in parsed && 'event_id' in parsed) {
      return parsed as StreamEvent;
    }
    return null;
  } catch {
    return null;
  }
}

function toErrorMessage(payload: unknown, status: number): string {
  if (typeof payload === 'object' && payload !== null && 'message' in payload) {
    const message = (payload as { message: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return `Upstream responded with HTTP ${status}`;
}

export class StreamClient {
  private readonly endpoints: typeof STREAM_ENDPOINTS;
  private readonly fetchImpl: typeof fetch;
  private readonly getHeaders: () => Record<string, string>;
  private readonly delays: ReadonlyArray<number>;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly active = new Map<string, AbortController>();

  constructor(options: StreamClientOptions = {}) {
    this.endpoints = { ...STREAM_ENDPOINTS, ...options.endpoints };
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.getHeaders = options.getHeaders ?? (() => ({}));
    this.delays = options.reconnectDelays ?? DEFAULT_RECONNECT_DELAYS_MS;
    this.sleep = options.sleep ?? defaultSleep;
  }

  isRunning(messageId: string): boolean {
    return this.active.has(messageId);
  }

  abortAll(): void {
    for (const controller of this.active.values()) controller.abort();
  }

  /** Build the BYOK headers once so every request in a run carries the same config. */
  static llmHeaders(config: LlmConfig | null | undefined): Record<string, string> {
    if (!config || !config.apiKey) return {};
    return {
      'X-LLM-API-Key': config.apiKey,
      'X-LLM-Base-URL': config.baseUrl,
      'X-LLM-Model': config.model,
    };
  }

  /**
   * Run a stream to a terminal state, reconnecting with `Last-Event-ID` when the
   * connection drops before a terminal event arrives.
   */
  run(spec: RunSpec, handlers: StreamHandlers): RunHandle {
    const messageId = spec.request.message_id;
    const controller = new AbortController();
    this.active.set(messageId, controller);

    const outcome = this.execute(spec, handlers, controller).finally(() => {
      if (this.active.get(messageId) === controller) this.active.delete(messageId);
    });

    return {
      outcome,
      abort: () => controller.abort(),
      cancel: () => this.cancel(messageId),
    };
  }

  /** Explicit cancel: stop locally, then ask the server to kill the producer. */
  async cancel(messageId: string): Promise<void> {
    this.active.get(messageId)?.abort();
    await this.postCancel({ message_id: messageId }, false);
  }

  /**
   * Best-effort cancel for `pagehide` (cannot await there). Prefers
   * `navigator.sendBeacon`, falls back to a `keepalive` fetch.
   */
  cancelOnUnload(messageId: string): void {
    const body: CancelRequest = { message_id: messageId };
    const contentType = 'application/json';
    const url = this.endpoints.cancel;
    const beacon = typeof navigator !== 'undefined' ? navigator.sendBeacon?.bind(navigator) : undefined;
    if (beacon) {
      try {
        if (beacon(url, new Blob([JSON.stringify(body)], { type: contentType }))) return;
      } catch {
        // fall through to keepalive fetch
      }
    }
    void this.postCancel(body, true);
  }

  private async postCancel(body: CancelRequest, keepalive: boolean): Promise<void> {
    try {
      await this.fetchImpl(this.endpoints.cancel, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.getHeaders() },
        body: JSON.stringify(body),
        keepalive,
      });
    } catch {
      // Cancel is best-effort; the server-side grace TTL is the safety net.
    }
  }

  private async execute(spec: RunSpec, handlers: StreamHandlers, controller: AbortController): Promise<RunOutcome> {
    const { request } = spec;
    let lastEventId = spec.lastEventId ?? 0;
    let attempt = 0;
    let useAction = Boolean(spec.action);

    for (;;) {
      if (controller.signal.aborted) return 'aborted';

      try {
        const headers: Record<string, string> = {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          ...this.getHeaders(),
        };
        if (lastEventId > 0) headers['Last-Event-ID'] = String(lastEventId);

        const url = useAction ? this.endpoints.action : this.endpoints.stream;
        const body = useAction && spec.action ? spec.action : request;
        useAction = false;

        const response = await this.fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          cache: 'no-store',
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const payload: unknown = await response.json().catch(() => null);
          handlers.onTransportError?.({
            status: response.status,
            code: response.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
            message: toErrorMessage(payload, response.status),
          });
          return 'failed';
        }

        let terminal: DoneEvent | ErrorEvent | null = null;
        for await (const frame of iterateSSE(response.body, controller.signal)) {
          const event = parseEvent(frame);
          if (!event) continue; // malformed frame: skip, never break the whole stream
          const numeric = Number(event.event_id);
          if (Number.isFinite(numeric) && numeric > lastEventId) lastEventId = numeric;
          handlers.onEvent(event);
          if (isTerminal(event)) {
            terminal = event;
            break;
          }
        }

        if (terminal) {
          if (terminal.type === 'error') return 'failed';
          return terminal.payload.reason === 'awaiting_action' ? 'awaiting_action' : 'completed';
        }
      } catch {
        if (controller.signal.aborted) return 'aborted';
        // Network failure: fall through to the retry policy below.
      }

      if (controller.signal.aborted) return 'aborted';

      const delay = this.delays[attempt];
      if (delay === undefined) return 'reconnect_exhausted';
      handlers.onReconnect?.({ attempt: attempt + 1, delayMs: delay, lastEventId });
      await this.sleep(delay);
      if (controller.signal.aborted) return 'aborted';
      attempt += 1;
    }
  }
}
