'use client';

import { useEffect, useRef, useState } from 'react';

import { ChatComposer } from '@/components/chat/ChatComposer';
import { ChatMessage } from '@/components/chat/ChatMessage';
import { useAgentStream } from '@/hooks/useAgentStream';

const SAMPLES = [
  '半导体设备景气度还能持续吗？',
  '帮我看看这轮行情的估值分位',
  '用一张图说明营收和毛利率的关系',
];

export default function Page() {
  const { messages, isStreaming, error, canResume, send, stop, resume, reset } = useAgentStream({
    conversationId: 'demo-web',
  });

  const [notice, setNotice] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div className="mx-auto flex h-screen max-w-3xl flex-col px-4">
      <header className="flex items-center gap-3 border-b border-slate-200 py-4">
        <div>
          <h1 className="text-sm font-semibold text-ink-900">Agent Stream Kit</h1>
          <p className="text-[11px] text-ink-500">
            SSE 事件协议 → 统一消息状态机 → Gen-UI 渲染
          </p>
        </div>

        <div className="ml-auto flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-[11px] text-ink-500">
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                isStreaming ? 'animate-breathe bg-emerald-500' : 'bg-slate-300'
              }`}
            />
            {isStreaming ? 'streaming' : 'idle'}
          </span>

          {canResume ? (
            <button
              type="button"
              onClick={resume}
              className="rounded-lg border border-accent/30 bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent"
            >
              续传断点
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              reset();
              setNotice(null);
            }}
            className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] text-ink-500 transition hover:bg-slate-50"
          >
            清空
          </button>
        </div>
      </header>

      {error ? (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
          {error}
        </div>
      ) : null}

      {notice ? (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-700">
          {notice}
        </div>
      ) : null}

      <main className="flex-1 space-y-6 overflow-y-auto py-5">
        {messages.length === 0 ? (
          <div className="mt-16 text-center">
            <p className="text-sm text-ink-700">想验证什么？直接发一条试试</p>
            <p className="mt-1 text-[11.5px] text-ink-400">
              中途点「停止」会拿到 interrupted 状态，再点「续传」验证 Last-Event-ID 断点续传
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {SAMPLES.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => send(sample)}
                  className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] text-ink-700 shadow-sm transition hover:border-accent/40 hover:text-accent"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message) => (
            <ChatMessage
              key={message.id}
              message={message}
              isStreaming={isStreaming}
              onResume={message.id === messages[messages.length - 1]?.id ? resume : undefined}
              onConfirmAction={(actionId, args) =>
                setNotice(`已确认 ${actionId}：${JSON.stringify(args)}`)
              }
              onCancelAction={(actionId) => setNotice(`已取消 ${actionId}`)}
            />
          ))
        )}
        <div ref={bottomRef} />
      </main>

      <footer className="pb-5 pt-1">
        <ChatComposer onSubmit={send} onStop={stop} isStreaming={isStreaming} />
        <p className="mt-2 text-center text-[10px] text-ink-400">
          前端 fetch + ReadableStream 解析 · 代理转发 Last-Event-ID · 事件按 blockId 幂等合并
        </p>
      </footer>
    </div>
  );
}
