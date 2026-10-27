import Link from "next/link";
import type { ReactNode } from "react";

/** One number with a label, optionally linked and with a note or comparison underneath. */
export function Tile({
  label,
  value,
  note,
  href,
  tone = "plain",
}: {
  label: string;
  value: string;
  note?: ReactNode;
  href?: string;
  tone?: "plain" | "attention" | "good";
}) {
  const ring = tone === "attention" ? "ring-2 ring-amber-300" : tone === "good" ? "ring-2 ring-emerald-200" : "";
  const body = (
    <>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold text-slate-900">{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-slate-500">{note}</dd>}
    </>
  );
  return href ? (
    <Link href={href} className={`card block p-4 transition-shadow hover:shadow-md ${ring}`}>
      {body}
    </Link>
  ) : (
    <div className={`card p-4 ${ring}`}>{body}</div>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-lg font-semibold text-brand">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card py-8 text-center text-sm text-slate-500">{children}</div>;
}

/** Change against the previous period, coloured by whether it is good news. */
export function Delta({ current, previous, lowerIsBetter = false }: { current: number; previous: number; lowerIsBetter?: boolean }) {
  if (!previous) return <span>No earlier period to compare</span>;
  const change = ((current - previous) / previous) * 100;
  if (Math.abs(change) < 0.5) return <span>Same as the previous 30 days</span>;
  const good = change > 0 !== lowerIsBetter;
  return (
    <span className={good ? "text-emerald-700" : "text-red-700"}>
      {change > 0 ? "▲" : "▼"} {Math.abs(change).toFixed(0)}% vs previous 30 days
    </span>
  );
}

/** A small bar chart: one bar per period, labelled underneath, value on top. */
export function Bars({ data, label }: { data: { label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <figure className="card p-4">
      <figcaption className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</figcaption>
      <div className="mt-3 flex h-36 items-end gap-2" role="img" aria-label={data.map((d) => `${d.label}: ${d.value}`).join(", ")}>
        {data.map((d) => (
          <div key={d.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="text-xs font-medium text-slate-700">{d.value.toLocaleString("en-US")}</span>
            <div className="w-full max-w-12 rounded-t-md bg-brand-solid" style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }} />
            <span className="text-xs text-slate-500">{d.label}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}
