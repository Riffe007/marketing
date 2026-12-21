"use client";

import { useEffect, useRef, useState } from "react";
import { formatValue, niceTicks, seriesColor, type ValueFormat } from "./format";

export type TrendSeries = { name: string; slot: number; values: number[] };

const PAD = { top: 12, right: 16, bottom: 26, left: 44 };

/**
 * Lines over time with a hover crosshair and tooltip. One measure per chart (one axis);
 * two or more series get a legend. A table view underneath carries every value.
 */
export function TrendChart({
  labels,
  series,
  format = "int",
  height = 220,
  title,
}: {
  labels: string[];
  series: TrendSeries[];
  format?: ValueFormat;
  height?: number;
  title: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const n = labels.length;
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  // Label every k-th point so x labels never collide.
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 64))));

  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const i = n <= 1 ? 0 : Math.round((px / rect.width) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  const empty = !series.length || max === 0;

  return (
    <figure className="min-w-0">
      {series.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Legend">
          {series.map((s) => (
            <li key={s.name} className="flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded-full" style={{ background: seriesColor(s.slot) }} aria-hidden />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div ref={box} className="relative w-full" style={{ height }}>
        {empty ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
            No results recorded for this period yet.
          </div>
        ) : (
          <svg width={width} height={height} role="img" aria-label={`${title}. Values are in the table below.`} className="block">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="rgb(148 163 184 / 0.12)" strokeWidth={1} />
                <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[10px] tabular-nums">
                  {formatValue(t, format)}
                </text>
              </g>
            ))}
            {labels.map((label, i) =>
              // The newest point is always labelled; a regular label too close to it is dropped.
              i === n - 1 || (i % every === 0 && n - 1 - i >= every) ? (
                <text key={label + i} x={x(i)} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[10px]">
                  {label}
                </text>
              ) : null,
            )}
            {series.map((s) => {
              const points = s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
              const area = `${x(0)},${y(0)} ${points} ${x(n - 1)},${y(0)}`;
              return (
                <g key={s.name}>
                  <polygon points={area} fill={seriesColor(s.slot)} opacity={series.length === 1 ? 0.1 : 0.05} />
                  <polyline points={points} fill="none" stroke={seriesColor(s.slot)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  <circle cx={x(n - 1)} cy={y(s.values[n - 1] ?? 0)} r={4} fill={seriesColor(s.slot)} stroke="var(--color-panel)" strokeWidth={2} />
                </g>
              );
            })}
            {hover !== null && (
              <g pointerEvents="none">
                <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="rgb(148 163 184 / 0.4)" strokeWidth={1} />
                {series.map((s) => (
                  <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4} fill={seriesColor(s.slot)} stroke="var(--color-panel)" strokeWidth={2} />
                ))}
              </g>
            )}
            <rect
              x={PAD.left}
              y={PAD.top}
              width={plotW}
              height={plotH}
              fill="transparent"
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
            />
          </svg>
        )}
        {hover !== null && !empty && (
          <div
            className="pointer-events-none absolute top-1 z-10 min-w-36 rounded-lg border border-line bg-[#0a1428] px-3 py-2 text-xs shadow-xl"
            style={{ left: Math.min(width - 160, Math.max(0, x(hover) + 10)) }}
          >
            <p className="mb-1 font-medium text-white">{labels[hover]}</p>
            {series.map((s) => (
              <p key={s.name} className="flex items-center gap-2 text-slate-600">
                <span className="size-2 rounded-full" style={{ background: seriesColor(s.slot) }} aria-hidden />
                <span className="flex-1">{s.name}</span>
                <span className="font-medium tabular-nums text-white">{formatValue(s.values[hover], format, false)}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <TableView labels={labels} series={series} format={format} title={title} />
    </figure>
  );
}

function TableView({ labels, series, format, title }: { labels: string[]; series: TrendSeries[]; format: ValueFormat; title: string }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-slate-500 hover:text-slate-700">View as table</summary>
      <div className="mt-2 max-h-56 overflow-auto rounded-md border border-line">
        <table className="data-table">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <th>Period</th>
              {series.map((s) => (
                <th key={s.name} className="num">
                  {s.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, i) => (
              <tr key={label + i}>
                <td>{label}</td>
                {series.map((s) => (
                  <td key={s.name} className="num">
                    {formatValue(s.values[i], format, false)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
