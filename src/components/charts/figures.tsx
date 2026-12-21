import Link from "next/link";
import type { ReactNode } from "react";
import { AlertOctagon, AlertTriangle, CheckCircle2, CircleDashed, Clock3, type LucideIcon } from "lucide-react";
import { formatValue, type ValueFormat } from "./format";

/** A small trend line for a stat tile: no axes, the last point marked. */
export function Sparkline({ values, width = 96, height = 28 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const max = Math.max(...values) || 1;
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => [i * step, height - 3 - (v / max) * (height - 6)] as const);
  const last = pts[pts.length - 1];
  return (
    <svg width={width} height={height} aria-hidden className="overflow-visible">
      <polyline
        points={pts.map((p) => p.join(",")).join(" ")}
        fill="none"
        stroke="rgb(148 163 184 / 0.55)"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={last[0]} cy={last[1]} r={2.5} fill="var(--color-series-1)" />
    </svg>
  );
}

/** Change against the previous period. Colour follows whether the change is good news. */
export function DeltaBadge({
  current,
  previous,
  lowerIsBetter = false,
  period = "previous period",
}: {
  current: number;
  previous: number;
  lowerIsBetter?: boolean;
  period?: string;
}) {
  if (!previous) return <span className="text-slate-500">No earlier data</span>;
  const change = ((current - previous) / previous) * 100;
  if (Math.abs(change) < 0.5) return <span className="text-slate-500">Flat vs {period}</span>;
  const good = change > 0 !== lowerIsBetter;
  return (
    <span className={good ? "text-emerald-700" : "text-red-700"}>
      <span aria-hidden>{change > 0 ? "▲" : "▼"}</span> {Math.abs(change).toFixed(0)}%{" "}
      <span className="text-slate-500">vs {period}</span>
    </span>
  );
}

/** A key number: label, value, how it changed, and a small trend. */
export function StatTile({
  label,
  value,
  format = "int",
  delta,
  trend,
  href,
  note,
}: {
  label: string;
  value: number | null;
  format?: ValueFormat;
  delta?: ReactNode;
  trend?: number[];
  href?: string;
  note?: ReactNode;
}) {
  const body = (
    <>
      <p className="eyebrow">{label}</p>
      <div className="mt-2 flex items-end justify-between gap-2">
        <p className="font-display text-2xl font-semibold leading-none text-white">{formatValue(value, format)}</p>
        {trend && <Sparkline values={trend} />}
      </div>
      {(delta || note) && <p className="mt-2 text-xs">{delta ?? <span className="text-slate-500">{note}</span>}</p>}
    </>
  );
  const cls = "panel block p-4 transition-colors";
  return href ? (
    <Link href={href} className={`${cls} hover:border-slate-300`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Progress towards a target: the fill carries how far along it is. */
export function Meter({ value, target, label }: { value: number; target: number; label: string }) {
  const share = target > 0 ? Math.min(1, value / target) : 0;
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-[#1f7fd1]/15"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={target}
      aria-valuenow={value}
    >
      <div className="h-full rounded-full bg-[#338ced]" style={{ width: `${share * 100}%` }} />
    </div>
  );
}

export type { Health } from "@/lib/monitoring";
import type { Health } from "@/lib/monitoring";

const HEALTH: Record<Health, { label: string; icon: LucideIcon; cls: string }> = {
  on_track: { label: "On track", icon: CheckCircle2, cls: "text-emerald-700 bg-emerald-50 ring-emerald-200" },
  attention: { label: "Needs attention", icon: AlertTriangle, cls: "text-amber-900 bg-amber-50 ring-amber-200" },
  at_risk: { label: "At risk", icon: AlertOctagon, cls: "text-red-700 bg-red-50 ring-red-200" },
  planning: { label: "Planning", icon: CircleDashed, cls: "text-slate-600 bg-slate-50 ring-slate-200" },
  done: { label: "Finished", icon: Clock3, cls: "text-slate-600 bg-slate-50 ring-slate-200" },
};

/** A campaign's or system's state, always as an icon and a word. */
export function HealthPill({ health, title }: { health: Health; title?: string }) {
  const h = HEALTH[health];
  const Icon = h.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ring-1 ring-inset ${h.cls}`} title={title}>
      <Icon className="size-3" aria-hidden />
      {h.label}
    </span>
  );
}

/** A dashboard panel with a title, an optional action, and a body. */
export function Panel({
  title,
  action,
  children,
  className = "",
  flush = false,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** No padding in the body, for tables that run edge to edge. */
  flush?: boolean;
}) {
  return (
    <section className={`panel min-w-0 ${className}`}>
      <div className="panel-head">
        <h2 className="panel-title">{title}</h2>
        {action}
      </div>
      <div className={flush ? "" : "panel-body"}>{children}</div>
    </section>
  );
}

/** The heading of a screen, with its actions on the right. */
export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h2 className="font-display text-xl font-semibold text-white sm:text-2xl">{title}</h2>
        {description && <p className="mt-1 max-w-3xl text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
