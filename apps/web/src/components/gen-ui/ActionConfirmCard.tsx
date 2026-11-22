'use client';

import { useState } from 'react';

import type { ActionConfirmCardProps } from '@/store/protocol';

export interface ActionConfirmCardCallbacks {
  onConfirm?: (actionId: string, args: Record<string, unknown>) => void;
  onCancel?: (actionId: string) => void;
}

/**
 * 需要人拍板才能继续的卡片 —— 它对应 MessageStatus 里的 `awaiting_action`。
 * 点击之后卡片自身进入终态，真实系统里这里应该回传一条 action 事件把流推进下去。
 */
export function ActionConfirmCard({
  props,
  onConfirm,
  onCancel,
}: ActionConfirmCardCallbacks & { props: ActionConfirmCardProps }) {
  const [decision, setDecision] = useState<'confirmed' | 'cancelled' | null>(null);

  const accent = props.destructive
    ? { border: 'border-rose-200', bg: 'bg-rose-50/60', text: 'text-rose-700', btn: 'bg-rose-600 hover:bg-rose-700' }
    : { border: 'border-slate-200', bg: 'bg-white', text: 'text-ink-900', btn: 'bg-accent hover:bg-blue-700' };

  return (
    <div className={`animate-fade-up rounded-2xl border ${accent.border} ${accent.bg} p-5 shadow-sm`}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-base">{props.destructive ? '⚠️' : '✋'}</span>
        <div className="min-w-0">
          <h3 className={`text-[15px] font-semibold ${accent.text}`}>{props.title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-700">{props.description}</p>
        </div>
      </div>

      {props.details.length > 0 ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-slate-50/80 px-3 py-2.5">
          {props.details.map((item) => (
            <div key={item.label} className="flex items-baseline justify-between gap-2">
              <dt className="text-[11px] text-ink-500">{item.label}</dt>
              <dd className="text-xs font-medium text-ink-900">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <details className="mt-3 group">
        <summary className="cursor-pointer list-none text-[11px] text-ink-400 hover:text-ink-700">
          <span className="group-open:hidden">查看调用参数 ▾</span>
          <span className="hidden group-open:inline">收起参数 ▴</span>
        </summary>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-ink-900/90 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-100">
          {JSON.stringify({ actionId: props.actionId, args: props.args }, null, 2)}
        </pre>
      </details>

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          disabled={decision !== null}
          onClick={() => {
            setDecision('confirmed');
            onConfirm?.(props.actionId, props.args);
          }}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-medium text-white transition ${accent.btn} disabled:cursor-not-allowed disabled:opacity-40`}
        >
          {props.confirmLabel}
        </button>
        <button
          type="button"
          disabled={decision !== null}
          onClick={() => {
            setDecision('cancelled');
            onCancel?.(props.actionId);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-ink-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {props.cancelLabel}
        </button>

        {decision ? (
          <span className="ml-auto text-[11px] text-ink-500">
            {decision === 'confirmed' ? '✅ 已确认，等待服务端继续' : '已取消'}
          </span>
        ) : null}
      </div>
    </div>
  );
}
