'use client';

import { useEffect, useMemo, useState } from 'react';

import type { ScenarioId } from '@agent-stream-kit/stream-core';

import { useAgentChat } from '@/hooks/useAgentChat';
import { ChatComposer } from '@/components/chat/ChatComposer';
import { MessageList } from '@/components/chat/MessageList';
import { ScenarioBar } from '@/components/chat/ScenarioBar';
import { ByokModal } from '@/components/settings/ByokModal';

/**
 * Scenario prompts used when a showcase chip is clicked. Each one steers the
 * (mock or real) agent towards the behavior the scenario is named after.
 */
const SCENARIO_PROMPTS: Record<ScenarioId, string> = {
  'metrics-chart': 'Analyze Q3 revenue for me',
  'hitl-confirm': 'Flush the edge HTML production cache',
  'markdown-stress': 'Explain the streaming renderer with code samples and a table',
  'network-drop': 'Walk me through the six-quarter revenue trend step by step',
};

export default function Home() {
  const chat = useAgentChat();
  const [byokOpen, setByokOpen] = useState(false);
  const [tick, setTick] = useState(0);

  // Re-render cadence for the auto-stick scroll effect while blocks grow.
  useEffect(() => {
    setTick((value) => value + 1);
  }, [chat.messages]);

  const activeScenario = useMemo<ScenarioId | undefined>(() => undefined, []);

  return (
    <main className="flex h-dvh flex-col">
      <header className="border-b border-slate-200 bg-white/70 backdrop-blur">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-[15px] font-bold text-white">
            ⚡
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-semibold text-ink-900">Agent Stream Kit</h1>
            <p className="truncate text-[11.5px] text-ink-400">
              SSE streaming · Generative UI · Human-in-the-loop · Replay
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {chat.reconnecting ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-600">
                <span className="h-1.5 w-1.5 animate-breathe rounded-full bg-current" />
                Reconnecting in {chat.reconnecting.delayMs}ms…
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setByokOpen(true)}
              className={`rounded-xl border px-3 py-1.5 text-[12px] font-medium transition ${
                chat.llmConfig
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-600'
                  : 'border-slate-200 bg-white text-ink-700 hover:bg-slate-50'
              }`}
            >
              {chat.llmConfig ? '🔑 BYOK active' : '🔑 Use my API key'}
            </button>
          </div>
        </div>
      </header>

      {chat.messages.length === 0 ? (
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-start justify-center gap-4 px-4">
          <div>
            <h2 className="text-[22px] font-semibold text-ink-900">
              Pick a scenario to see the protocol in action
            </h2>
            <p className="mt-1 text-[13.5px] text-ink-500">
              Four deterministic mock runs showcase replay, HITL resume, anti-flicker markdown and
              explicit cancel — zero cost, no API key needed.
            </p>
          </div>
          <ScenarioBar onPick={(scenario) => chat.send(SCENARIO_PROMPTS[scenario], scenario)} />
        </div>
      ) : (
        <MessageList
          messages={chat.messages}
          streamTick={tick}
          onDecide={chat.decide}
        />
      )}

      <footer className="border-t border-slate-200 bg-white/70 pt-3 backdrop-blur">
        <ScenarioBar onPick={(scenario) => chat.send(SCENARIO_PROMPTS[scenario], scenario)} />
        <ChatComposer
          onSend={(prompt) => chat.send(prompt, activeScenario)}
          onStop={() => {
            const running = chat.messages.find((message) => chat.isBusyFor(message.id));
            if (running) chat.stop(running.id);
          }}
          busy={chat.hasRunning}
        />
      </footer>

      <ByokModal
        open={byokOpen}
        config={chat.llmConfig}
        onSave={chat.setLlmConfig}
        onClose={() => setByokOpen(false)}
      />
    </main>
  );
}
