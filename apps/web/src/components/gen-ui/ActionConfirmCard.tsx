'use client';

import { useState } from 'react';

import type { ActionConfirmCardPayload } from '@agent-stream-kit/stream-core';

export interface ActionConfirmCardProps {
  payload: ActionConfirmCardPayload;
  decision?: 'approve' | 'reject';
  onDecide: (toolCallId: string, decision: 'approve' | 'reject') => void;
  disabled?: boolean;
}

const SEVERITY_STYLES = {
  high: 'border-red-200 bg-red-50/60',
  low: 'border-amber-200 bg-amber-50/60',
} as const;

/**
 * Human-in-the-loop approval card. Rendered when the agent pauses on a
 * destructive tool; the click goes to `/api/chat/action` and the SAME message
 * bubble continues in place.
 */
export function ActionConfirmCard({
  payload,
  decision,
  onDecide,
  disabled,
}: ActionConfirmCardProps) {
  const decided = decision !== undefined;
  const [confirming, setConfirming] = useState(false);

  return (
    <div className={`animate-fade-up rounded-xl border p-3 ${SEVERITY_STYLES[payload.severity]}`}>
      <div className="flex items-center gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            payload.severity === 'high'
              ? 'bg-red-100 text-red-600'
              : 'bg-amber-100 text-amber-600'
          }`}
        >
          {payload.severity === 'high' ? 'Destructive' : 'Confirmation'}
        </span>
        {decided ? (
          <span
            className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              decision === 'approve'
                ? 'bg-emerald-100 text-emerald-600'
                : 'bg-slate-200 text-ink-500'
            }`}
          >
            {decision === 'approve' ? 'Approved' : 'Rejected'}
          </span>
        ) : null}
      </div>

      <p className="mt-2 text-[14px] font-semibold text-ink-900">{payload.title}</p>
      <p className="mt-1 text-[13px] leading-6 text-ink-700">{payload.description}</p>

      {Object.keys(payload.argsPreview).length > 0 ? (
        <pre className="mt-2 overflow-x-auto rounded-lg bg-white/80 px-2.5 py-1.5 font-mono text-[11.5px] text-ink-700">
          {JSON.stringify(payload.argsPreview, null, 2)}
        </pre>
      ) : null}

      {!decided ? (
        confirming ? (
          <div className="mt-3 flex items-center gap-2">
            <span className="text-[12px] text-ink-700">Are you sure?</span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onDecide(payload.toolCallId, 'approve')}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
            >
              Yes, run it
            </button>
            <button
              type="button"
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-slate-50"
              onClick={() => setConfirming(false)}
            >
              Back
            </button>
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => setConfirming(true)}
              className="rounded-lg bg-ink-900 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-ink-700 disabled:opacity-50"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onDecide(payload.toolCallId, 'reject')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Reject
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}
