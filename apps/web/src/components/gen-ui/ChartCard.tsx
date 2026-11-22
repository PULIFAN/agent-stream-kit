'use client';

import type { ChartCardProps } from '@/store/protocol';

const WIDTH = 640;
const HEIGHT = 248;
const PAD = { top: 16, right: 20, bottom: 34, left: 52 };
const PALETTE = ['#2563eb', '#f97316', '#10b981', '#a855f7', '#ef4444'];

/**
 * 纯 SVG 折线/柱状图，不引入 recharts 之类的图表库 ——
 * Gen-UI 的价值在「协议」而不是「图表能力」，先把契约跑通再说。
 */
export function ChartCard({ props }: { props: ChartCardProps }) {
  const { title, subtitle, chartType, categories, series, unit, insight } = props;

  const values = series.flatMap((s) => s.data);
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min === 0 ? 1 : max - min;

  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const count = categories.length;

  const yAxis = (v: number) => PAD.top + innerH - ((v - min) / span) * innerH;
  /** 线/面积图用点位 */
  const pointX = (i: number) =>
    count <= 1 ? PAD.left + innerW / 2 : PAD.left + (innerW * i) / (count - 1);
  /** 柱状图用band中心 */
  const bandCenterX = (i: number) => PAD.left + (innerW * (i + 0.5)) / count;

  const ticks = Array.from({ length: 5 }, (_, i) => min + (span * i) / 4);
  const zeroY = yAxis(Math.max(min, 0));
  const bottomY = PAD.top + innerH;

  const colorOf = (s: ChartCardProps['series'][number], index: number) =>
    s.color ?? PALETTE[index % PALETTE.length] ?? '#2563eb';

  return (
    <div className="animate-fade-up rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3">
        <h3 className="text-[15px] font-semibold text-ink-900">{title}</h3>
        {subtitle ? <p className="mt-0.5 text-xs text-ink-500">{subtitle}</p> : null}
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full"
        role="img"
        aria-label={`${title} 图表`}
      >
        {/* 网格 + Y 轴刻度 */}
        {ticks.map((tick) => (
          <g key={`tick-${tick}`}>
            <line
              x1={PAD.left}
              y1={yAxis(tick)}
              x2={WIDTH - PAD.right}
              y2={yAxis(tick)}
              stroke="#e2e8f0"
              strokeWidth={1}
              strokeDasharray={tick === 0 ? undefined : '3 4'}
            />
            <text
              x={PAD.left - 8}
              y={yAxis(tick) + 4}
              textAnchor="end"
              fontSize={10}
              fill="#94a3b8"
            >
              {Math.abs(tick) >= 10 ? Math.round(tick) : tick.toFixed(1)}
            </text>
          </g>
        ))}

        {/* X 轴标签 */}
        {categories.map((label, i) => (
          <text
            key={`cat-${label}-${i}`}
            x={chartType === 'bar' ? bandCenterX(i) : pointX(i)}
            y={HEIGHT - 12}
            textAnchor="middle"
            fontSize={10}
            fill="#94a3b8"
          >
            {label}
          </text>
        ))}

        {/* 柱状 */}
        {chartType === 'bar'
          ? categories.map((label, i) =>
              series.map((s, si) => {
                const value = s.data[i] ?? 0;
                const y = yAxis(value);
                const bandW = innerW / count;
                const barW = (bandW * 0.64) / Math.max(series.length, 1);
                const x = PAD.left + bandW * i + bandW * 0.18 + barW * si;
                const top = Math.min(y, zeroY);
                const height = Math.abs(zeroY - y);
                return (
                  <rect
                    key={`bar-${label}-${s.name}-${i}`}
                    x={x}
                    y={top}
                    width={Math.max(barW - 2, 1)}
                    height={Math.max(height, 0.5)}
                    rx={3}
                    fill={colorOf(s, si)}
                    opacity={0.88}
                  />
                );
              }),
            )
          : null}

        {/* 面积 */}
        {chartType === 'area'
          ? series.map((s, si) => {
              const color = colorOf(s, si);
              const points = s.data
                .map((v, i) => `${i === 0 ? 'M' : 'L'}${pointX(i).toFixed(1)},${yAxis(v).toFixed(1)}`)
                .join(' ');
              const area = `${points} L${pointX(count - 1).toFixed(1)},${bottomY} L${pointX(0).toFixed(1)},${bottomY} Z`;
              return (
                <g key={`area-${s.name}`}>
                  <path d={area} fill={color} opacity={0.12} />
                  <path
                    d={points}
                    fill="none"
                    stroke={color}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </g>
              );
            })
          : null}

        {/* 折线 */}
        {chartType === 'line'
          ? series.map((s, si) => {
              const color = colorOf(s, si);
              const points = s.data
                .map((v, i) => `${i === 0 ? 'M' : 'L'}${pointX(i).toFixed(1)},${yAxis(v).toFixed(1)}`)
                .join(' ');
              return (
                <g key={`line-${s.name}`}>
                  <path
                    d={points}
                    fill="none"
                    stroke={color}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {s.data.map((v, i) => (
                    <circle
                      key={`dot-${s.name}-${i}`}
                      cx={pointX(i)}
                      cy={yAxis(v)}
                      r={2.8}
                      fill="#fff"
                      stroke={color}
                      strokeWidth={2}
                    />
                  ))}
                </g>
              );
            })
          : null}
      </svg>

      <div className="mt-2 flex flex-wrap items-center gap-4">
        {series.map((s, si) => (
          <span key={`legend-${s.name}`} className="flex items-center gap-1.5 text-xs text-ink-700">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: colorOf(s, si) }}
            />
            {s.name}
            {unit ? (
              <span className="text-ink-400">
                {s.data[s.data.length - 1] ?? '-'}
                {unit}
              </span>
            ) : null}
          </span>
        ))}
      </div>

      {insight ? (
        <p className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-xs leading-relaxed text-ink-700">
          {insight}
        </p>
      ) : null}
    </div>
  );
}
