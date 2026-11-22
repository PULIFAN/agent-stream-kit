'use client';

export interface ToolCallBlockProps {
  toolName: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'failed';
  result?: unknown;
  error?: string;
  durationMs?: number;
}

const STATUS_LABEL: Record<ToolCallBlockProps['status'], string> = {
  running: '调用中',
  success: '成功',
  failed: '失败',
};

export function ToolCallBlock({ toolName, args, status, result, error, durationMs }: ToolCallBlockProps) {
  return (
    <div className="animate-fade-up overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="text-[13px]">🛠️</span>
        <code className="font-mono text-[12px] text-ink-900">{toolName}</code>

        <span
          className={`ml-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${
            status === 'running'
              ? 'bg-blue-50 text-blue-600'
              : status === 'success'
                ? 'bg-emerald-50 text-emerald-600'
                : 'bg-rose-50 text-rose-600'
          }`}
        >
          {status === 'running' ? (
            <span className="inline-block h-1.5 w-1.5 animate-breathe rounded-full bg-blue-500" />
          ) : null}
          {STATUS_LABEL[status]}
        </span>

        {typeof durationMs === 'number' ? (
          <span className="ml-auto text-[10px] text-ink-400">{durationMs}ms</span>
        ) : null}
      </div>

      <details className="group border-t border-slate-100">
        <summary className="cursor-pointer list-none px-3 py-1.5 text-[10px] text-ink-400 hover:text-ink-700">
          <span className="group-open:hidden">参数与结果 ▾</span>
          <span className="hidden group-open:inline">收起 ▴</span>
        </summary>
        <div className="space-y-2 px-3 pb-3">
          <pre className="overflow-x-auto rounded-lg bg-slate-50 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-700">
            {JSON.stringify(args, null, 2)}
          </pre>
          {error ? (
            <p className="rounded-lg bg-rose-50 px-2.5 py-2 font-mono text-[11px] text-rose-600">
              {error}
            </p>
          ) : result !== undefined ? (
            <pre className="overflow-x-auto rounded-lg bg-ink-900/90 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-slate-100">
              {JSON.stringify(result, null, 2)}
            </pre>
          ) : null}
        </div>
      </details>
    </div>
  );
}
