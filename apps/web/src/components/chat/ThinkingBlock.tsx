'use client';

import { useEffect, useState } from 'react';

/** Collapsible reasoning panel. Stays open while deltas arrive, collapses once done. */
export function ThinkingBlock({ content, streaming }: { content: string; streaming: boolean }) {
  const [open, setOpen] = useState(streaming);

  useEffect(() => {
    if (!streaming) setOpen(false);
  }, [streaming]);

  return (
    <div className="animate-fade-up rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <span
          className={`inline-block h-1.5 w-1.5 rounded-full ${
            streaming ? 'animate-breathe bg-accent' : 'bg-slate-400'
          }`}
        />
        <span className="text-[11px] font-medium tracking-wide text-ink-500">
          {streaming ? 'Thinking…' : 'Reasoning'}
        </span>
        <span className="ml-auto text-[10px] text-ink-400">{open ? 'Hide ▴' : 'Show ▾'}</span>
      </button>

      {open ? (
        <p className="whitespace-pre-wrap px-3 pb-3 text-[12.5px] leading-relaxed text-ink-500">
          {content}
          {streaming ? <span className="stream-caret" /> : null}
        </p>
      ) : null}
    </div>
  );
}
