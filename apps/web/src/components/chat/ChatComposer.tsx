'use client';

import { useState } from 'react';

export interface ChatComposerProps {
  onSubmit: (text: string) => void;
  onStop: () => void;
  isStreaming: boolean;
}

export function ChatComposer({ onSubmit, onStop, isStreaming }: ChatComposerProps) {
  const [value, setValue] = useState('');

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed || isStreaming) return;
    onSubmit(trimmed);
    setValue('');
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm focus-within:border-accent/50 focus-within:ring-2 focus-within:ring-accent/10">
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        rows={2}
        placeholder="问点什么，比如：半导体设备景气度还能持续吗？（Enter 发送 / Shift+Enter 换行）"
        className="w-full resize-none bg-transparent px-2 py-1.5 text-[13.5px] leading-relaxed text-ink-900 outline-none placeholder:text-ink-400"
      />

      <div className="flex items-center gap-2 px-1 pb-0.5">
        <span className="text-[10px] text-ink-400">POST /api/chat → FastAPI SSE</span>

        <div className="ml-auto flex items-center gap-2">
          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-ink-700 transition hover:bg-slate-50"
            >
              停止
            </button>
          ) : null}
          <button
            type="button"
            onClick={submit}
            disabled={isStreaming || value.trim().length === 0}
            className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            发送
          </button>
        </div>
      </div>
    </div>
  );
}
