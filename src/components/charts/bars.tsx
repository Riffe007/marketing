"use client";

import { useState } from "react";
import { formatValue, seriesColor, type ValueFormat } from "./format";

export type BarRow = { label: string; value: number; note?: string; slot?: number };

/**
 * Horizontal bars, largest first, value at the tip. For comparing magnitudes across a
 * handful of categories (channels, campaigns). One series, so no legend.
 */
export function BarList({
  rows,
  format = "int",
  title,
  benchmark,
}: {
  rows: BarRow[];
  format?: ValueFormat;
  title: string;
  /** A reference value drawn as a dashed line, e.g. an industry average. */
  benchmark?: { label: string; value: number };
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(benchmark?.value ?? 0, ...rows.map((r) => r.value), 0) || 1;
  if (!rows.length) {
    return <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">Nothing to compare yet.</p>;
  }
  return (
    <figure aria-label={title} className="relative">
      <ul className="space-y-2.5">
        {rows.map((row, i) => (
          <li
            key={row.label}
            className="grid grid-cols-[minmax(0,7.5rem)_1fr] items-center gap-3 text-xs"
            onPointerEnter={() => setHover(i)}
            onPointerLeave={() => setHover(null)}
          >
            <span className="truncate text-slate-600" title={row.label}>
              {row.label}
            </span>
            <span className="relative flex h-6 items-center">
              <span
                className="h-3 rounded-r-[4px] transition-opacity"
                style={{
                  width: `${Math.max(0.5, (row.value / max) * 82)}%`,
                  background: seriesColor(row.slot ?? 1),
                  opacity: hover === null || hover === i ? 1 : 0.45,
                }}
              />
              <span className="ml-2 font-medium tabular-nums text-slate-800">{formatValue(row.value, format)}</span>
              {benchmark && (
                <span
                  className="absolute inset-y-0 border-l-[1.5px] border-dashed border-slate-500"
                  style={{ left: `${(benchmark.value / max) * 82}%` }}
                  aria-hidden
                />
              )}
              {hover === i && row.note && (
                <span className="absolute left-0 top-full z-10 mt-1 whitespace-nowrap rounded-md border border-line bg-[#0a1428] px-2 py-1 text-slate-700 shadow-xl">
                  {row.note}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {benchmark && (
        <figcaption className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
          <span className="h-3 border-l-[1.5px] border-dashed border-slate-500" aria-hidden />
          {benchmark.label}: {formatValue(benchmark.value, format, false)}
        </figcaption>
      )}
    </figure>
  );
}

export type Segment = { label: string; value: number; color: string };

/**
 * One whole split into parts (a campaign's pieces by status). A thin bar with no text in it;
 * the legend beneath names each part with its count, and hovering shows the share.
 */
export function SegmentedBar({ segments, label, compact = false }: { segments: Segment[]; label: string; compact?: boolean }) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const shown = segments.filter((s) => s.value > 0);
  return (
    <div>
      <div
        className={`flex w-full gap-[2px] overflow-hidden rounded-full bg-slate-100 ${compact ? "h-1.5" : "h-2"}`}
        role="img"
        aria-label={`${label}: ${segments.map((s) => `${s.label} ${s.value}`).join(", ")}`}
      >
        {shown.map((s) => (
          <span
            key={s.label}
            className="h-full first:rounded-l-full last:rounded-r-full"
            style={{ width: `${(s.value / total) * 100}%`, background: s.color }}
            title={`${s.label}: ${s.value} (${Math.round((s.value / total) * 100)}%)`}
          />
        ))}
      </div>
      {!compact && (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
          {segments.map((s) => (
            <li key={s.label} className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
              {s.label} <span className="tabular-nums text-slate-800">{s.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
