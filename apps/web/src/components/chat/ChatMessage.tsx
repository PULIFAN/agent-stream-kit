'use client';

import { GenUIRenderer } from '@/components/gen-ui/GenUIBlock';
import { isBusy, type AgentMessage, type MessageStatus } from '@/store/types';

import { ThinkingBlock } from './ThinkingBlock';
import { ToolCallBlock } from './ToolCallBlock';

const STATUS_TEXT: Record<MessageStatus, string> = {
  idle: '待命',
  connecting: '连接中',
  thinking: '思考中',
  calling_tool: '调用工具',
  streaming: '输出中',
  awaiting_action: '待确认',
  completed: '已完成',
  interrupted: '已中断',
  error: '出错',
};

export interface ChatMessageProps {
  message: AgentMessage;
  isStreaming: boolean;
  onConfirmAction?: (actionId: string, args: Record<string, unknown>) => void;
  onCancelAction?: (actionId: string) => void;
  onResume?: () => void;
}

export function ChatMessage({
  message,
  isStreaming,
  onConfirmAction,
  onCancelAction,
  onResume,
}: ChatMessageProps) {
  if (message.role === 'user') {
    const text = message.blocks.map((b) => (b.type === 'text' ? b.content : '')).join('');
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-[13.5px] leading-relaxed text-white shadow-sm">
          {text}
        </div>
      </div>
    );
  }

  const live = isStreaming && isBusy(message.status);
  const lastIndex = message.blocks.length - 1;

  return (
    <div className="flex gap-3">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink-900 text-[13px] text-white">
        🐱
      </div>

      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-ink-700">Agent</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] ${
              message.status === 'error'
                ? 'bg-rose-50 text-rose-600'
                : message.status === 'awaiting_action'
                  ? 'bg-amber-50 text-amber-700'
                  : message.status === 'completed'
                    ? 'bg-emerald-50 text-emerald-600'
                    : message.status === 'interrupted'
                      ? 'bg-slate-200 text-ink-700'
                      : 'bg-accent-soft text-accent'
            }`}
          >
            {STATUS_TEXT[message.status]}
          </span>
          <span className="font-mono text-[10px] text-ink-400">
            cursor {message.lastEventId ?? '—'}
          </span>
        </div>

        {message.blocks.map((block, index) => {
          const isLast = index === lastIndex;

          switch (block.type) {
            case 'thinking':
              return (
                <ThinkingBlock
                  key={block.id}
                  content={block.content}
                  streaming={live && isLast}
                />
              );

            case 'tool_call':
              return (
                <ToolCallBlock
                  key={block.id}
                  toolName={block.toolName}
                  args={block.args}
                  status={block.status}
                  result={block.result}
                  error={block.error}
                  durationMs={block.durationMs}
                />
              );

            case 'gen_ui':
              return (
                <GenUIRenderer
                  key={block.id}
                  block={block}
                  onConfirm={onConfirmAction}
                  onCancel={onCancelAction}
                />
              );

            case 'text':
              return (
                <p
                  key={block.id}
                  className="whitespace-pre-wrap text-[14px] leading-[1.75] text-ink-900"
                >
                  {block.content}
                  {live && isLast ? <span className="stream-caret" /> : null}
                </p>
              );

            default:
              return null;
          }
        })}

        {message.status === 'connecting' && message.blocks.length === 0 ? (
          <p className="text-xs text-ink-400">已建立连接，等待首个事件…</p>
        ) : null}

        {(message.status === 'interrupted' || message.status === 'error') && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="text-[11px] text-ink-500">
              {message.errorMessage ?? '流已中断'}
            </span>
            {onResume && message.lastEventId ? (
              <button
                type="button"
                onClick={onResume}
                className="ml-auto rounded-lg border border-accent/30 bg-white px-2.5 py-1 text-[11px] font-medium text-accent transition hover:bg-accent-soft"
              >
                从 {message.lastEventId} 续传
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
