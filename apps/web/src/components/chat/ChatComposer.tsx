'use client';

import { useRef, useState } from 'react';

export interface ChatComposerProps {
  onSend: (prompt: string) => void;
  onStop: () => void;
  busy: boolean;
}

/** Prompt input with Enter-to-send and a Stop button while a run is active. */
export function ChatComposer({ onSend, onStop, busy }: ChatComposerProps) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const submit = () => {
    const text = value.trim();
    if (!text || busy) return;
    onSend(text);
    setValue('');
    inputRef.current?.focus();
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl items-end gap-2 px-4 pb-4">
      <textarea
        ref={inputRef}
        value={value}
        rows={1}
        placeholder="Ask anything… (Enter to send, Shift+Enter for a new line)"
        className="max-h-40 min-h-[52px] flex-1 resize-none rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-[15px] leading-6 outline-none transition focus:border-accent"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {busy ? (
        <button
          type="button"
          onClick={onStop}
          className="h-[52px] shrink-0 rounded-2xl bg-ink-900 px-5 text-[14px] font-medium text-white transition hover:bg-ink-700"
        >
          ■ Stop
        </button>
      ) : (
        <button
          type="button"
          onClick={submit}
          disabled={!value.trim()}
          className="h-[52px] shrink-0 rounded-2xl bg-accent px-5 text-[14px] font-medium text-white transition hover:bg-accent/85 disabled:opacity-40"
        >
          Send ↵
        </button>
      )}
    </div>
  );
}
