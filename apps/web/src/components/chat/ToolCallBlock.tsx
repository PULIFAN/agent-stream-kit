'use client';

import { useState } from 'react';

import type { ContentBlock } from '@agent-stream-kit/stream-core';

type ToolCallBlockModel = Extract<ContentBlock, { type: 'tool_call' }>;

const STATUS_STYLES: Record<ToolCallBlockModel['status'], { label: string; className: string }> = {
  running: { label: 'Running', className: 'bg-accent-soft text-accent' },
  success: { label: 'Done', className: 'bg-emerald-50 text-emerald-600' },
  failed: { label: 'Failed', className: 'bg-red-50 text-red-600' },
  rejected: { label: 'Rejected', className: 'bg-amber-50 text-amber-600' },
};

/** Compact tool execution strip: name, args, live status and an inspectable result. */
export function ToolCallBlock({ block }: { block: ToolCallBlockModel }) {
  const [showResult, setShowResult] = useState(false);
  const style = STATUS_STYLES[block.status];

  return (
    <div className="animate-fade-up rounded-xl border border-slate-200 bg-white/80">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="font-mono text-[12px] font-medium text-ink-700">{block.toolName}</span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${style.className}`}>
          {block.status === 'running' ? (
            <span className="inline-flex items-center gap-1">
              <span className="h-1 w-1 animate-breathe rounded-full bg-current" />
              {style.label}
            </span>
          ) : (
            style.label
          )}
        </span>
        {block.result !== undefined ? (
          <button
            type="button"
            className="ml-auto text-[10px] text-ink-400 hover:text-accent"
            onClick={() => setShowResult((v) => !v)}
          >
            {showResult ? 'Hide result' : 'Result'}
          </button>
        ) : null}
      </div>

      {Object.keys(block.args).length > 0 ? (
        <div className="px-3 pb-2">
          <pre className="overflow-x-auto rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[11.5px] text-ink-700">
            {JSON.stringify(block.args, null, 2)}
          </pre>
        </div>
      ) : null}

      {showResult && block.result !== undefined ? (
        <pre className="mx-3 mb-2 overflow-x-auto rounded-lg bg-slate-900 px-2.5 py-1.5 font-mono text-[11.5px] text-slate-100">
          {JSON.stringify(block.result, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}
