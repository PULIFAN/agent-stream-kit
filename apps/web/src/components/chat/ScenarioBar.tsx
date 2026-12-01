'use client';

import type { ScenarioId } from '@agent-stream-kit/stream-core';

export const SCENARIOS: Array<{
  id: ScenarioId;
  label: string;
  hint: string;
}> = [
  {
    id: 'metrics-chart',
    label: 'Metrics chart',
    hint: 'Thinking → tool call → Generative UI chart',
  },
  {
    id: 'hitl-confirm',
    label: 'Approval (HITL)',
    hint: 'Destructive tool pauses for human approval',
  },
  {
    id: 'markdown-stress',
    label: 'Markdown stress',
    hint: '20ms chunks, unclosed fences, GFM tables',
  },
  {
    id: 'network-drop',
    label: 'Network drop',
    hint: 'Server cuts the stream at #12, replays #13–35',
  },
];

/** Quick launcher for the four deterministic showcase scenarios. */
export function ScenarioBar({
  onPick,
  disabled = false,
}: {
  onPick: (scenario: ScenarioId) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {SCENARIOS.map((scenario) => (
        <button
          key={scenario.id}
          type="button"
          title={scenario.hint}
          disabled={disabled}
          onClick={() => onPick(scenario.id)}
          className="group rounded-xl border border-slate-200 bg-white px-3 py-2 text-left transition hover:border-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span className="block text-[12.5px] font-semibold text-ink-900 group-hover:text-accent">
            {scenario.label}
          </span>
          <span className="block text-[10.5px] leading-4 text-ink-400">{scenario.hint}</span>
        </button>
      ))}
    </div>
  );
}
