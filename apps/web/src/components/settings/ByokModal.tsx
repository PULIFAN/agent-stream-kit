'use client';

import { useEffect, useState } from 'react';

import type { LlmConfig } from '@agent-stream-kit/stream-core';

export interface ByokModalProps {
  open: boolean;
  config: LlmConfig | null;
  onSave: (config: LlmConfig | null) => void;
  onClose: () => void;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

/**
 * BYOK settings. Keys live in React memory for this tab only — they are never
 * written to localStorage, URLs or logs.
 */
export function ByokModal({ open, config, onSave, onClose }: ByokModalProps) {
  const [apiKey, setApiKey] = useState(config?.apiKey ?? '');
  const [baseUrl, setBaseUrl] = useState(config?.baseUrl ?? DEFAULT_BASE_URL);
  const [model, setModel] = useState(config?.model ?? 'gpt-4o-mini');

  useEffect(() => {
    if (open) {
      setApiKey(config?.apiKey ?? '');
      setBaseUrl(config?.baseUrl ?? DEFAULT_BASE_URL);
      setModel(config?.model ?? 'gpt-4o-mini');
    }
  }, [open, config]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-label="Bring your own API key"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-ink-900">Use your own model</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-[13px] text-ink-400 hover:bg-slate-100"
          >
            ✕
          </button>
        </div>

        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] leading-5 text-amber-700">
          The key is kept in this tab&apos;s memory only. It is never saved to localStorage, URLs
          or logs, and disappears when you close the tab. Leave it empty to use the built-in mock
          scenarios.
        </p>

        <div className="mt-4 flex flex-col gap-3">
          <label className="block">
            <span className="text-[12px] font-medium text-ink-700">API key</span>
            <input
              type="password"
              value={apiKey}
              autoComplete="off"
              placeholder="sk-…"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-[13px] outline-none focus:border-accent"
              onChange={(event) => setApiKey(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="text-[12px] font-medium text-ink-700">
              Base URL (any OpenAI-compatible endpoint)
            </span>
            <input
              type="text"
              value={baseUrl}
              autoComplete="off"
              spellCheck={false}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-[13px] outline-none focus:border-accent"
              onChange={(event) => setBaseUrl(event.target.value)}
            />
            <span className="mt-1 block text-[11px] text-ink-400">
              Works with OpenAI, DeepSeek, OpenRouter, local Ollama, …
            </span>
          </label>
          <label className="block">
            <span className="text-[12px] font-medium text-ink-700">Model</span>
            <input
              type="text"
              value={model}
              autoComplete="off"
              spellCheck={false}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-[13px] outline-none focus:border-accent"
              onChange={(event) => setModel(event.target.value)}
            />
          </label>
        </div>

        <div className="mt-5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              onSave(null);
              onClose();
            }}
            className="rounded-xl px-3 py-2 text-[13px] font-medium text-red-500 hover:bg-red-50"
          >
            Clear key
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-[13px] font-medium text-ink-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (!apiKey.trim()) {
                  onSave(null);
                } else {
                  onSave({
                    apiKey: apiKey.trim(),
                    baseUrl: baseUrl.trim() || DEFAULT_BASE_URL,
                    model: model.trim() || 'gpt-4o-mini',
                  });
                }
                onClose();
              }}
              className="rounded-xl bg-accent px-4 py-2 text-[13px] font-medium text-white hover:bg-accent/85"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
