'use client';

import type { AgentMessage } from '@agent-stream-kit/stream-core';

import { statusLabel } from '@agent-stream-kit/stream-core';

import { ThinkingBlock } from './ThinkingBlock';
import { ToolCallBlock } from './ToolCallBlock';
import { StreamMarkdown } from './StreamMarkdown';
import { Registry } from '../gen-ui/Registry';

const BUSY_STATUSES = new Set(['connecting', 'thinking', 'calling_tool', 'streaming']);

function StatusPill({ message }: { message: AgentMessage }) {
  if (message.status === 'completed' && message.role === 'assistant') {
    return (
      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-600">
        Completed
      </span>
    );
  }
  if (message.status === 'interrupted') {
    return (
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-ink-500">
        Stopped
      </span>
    );
  }
  if (message.status === 'error') {
    return (
      <span
        className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-600"
        title={message.errorMessage}
      >
        {message.errorMessage ? 'Error' : 'Error'} · {statusLabel(message.status)}
      </span>
    );
  }
  if (BUSY_STATUSES.has(message.status)) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent">
        <span className="h-1 w-1 animate-breathe rounded-full bg-current" />
        {statusLabel(message.status)}
      </span>
    );
  }
  if (message.status === 'awaiting_action') {
    return (
      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-600">
        Awaiting your approval
      </span>
    );
  }
  return null;
}

/** One chat bubble: user text or an assistant message assembled from content blocks. */
export function ChatMessage({
  message,
  onDecide,
}: {
  message: AgentMessage;
  onDecide: (messageId: string, toolCallId: string, decision: 'approve' | 'reject') => void;
}) {
  const isUser = message.role === 'user';

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[78%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-[15px] leading-7 text-white">
          {message.blocks.map((block) =>
            block.type === 'text' ? <span key={block.id}>{block.content}</span> : null,
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
          Agent
        </span>
        <StatusPill message={message} />
      </div>
      <div className="flex w-full max-w-full flex-col gap-2">
        {message.blocks.map((block) => {
          switch (block.type) {
            case 'thinking':
              return (
                <ThinkingBlock
                  key={block.id}
                  content={block.content}
                  streaming={message.status === 'thinking'}
                />
              );
            case 'tool_call':
              return <ToolCallBlock key={block.id} block={block} />;
            case 'gen_ui':
              return (
                <Registry
                  key={block.id}
                  payload={block.payload}
                  decision={block.decision}
                  onDecide={(toolCallId, decision) => onDecide(message.id, toolCallId, decision)}
                  disabled={message.status === 'interrupted' || message.status === 'error'}
                />
              );
            case 'text':
              return (
                <div
                  key={block.id}
                  className={`w-fit max-w-full rounded-2xl rounded-tl-md border border-slate-200 bg-white px-4 py-2.5 ${
                    message.status === 'streaming' ? 'stream-caret' : ''
                  }`}
                >
                  <StreamMarkdown content={block.content} />
                </div>
              );
            default:
              return null;
          }
        })}
        {message.blocks.length === 0 && message.status === 'connecting' ? (
          <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-[13px] text-ink-500">
            <span className="h-1.5 w-1.5 animate-breathe rounded-full bg-accent" />
            Connecting…
          </div>
        ) : null}
        {message.status === 'error' && message.errorMessage ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-600">
            {message.errorMessage}
          </div>
        ) : null}
      </div>
    </div>
  );
}
