"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveResultsBulk, type BulkResult } from "@/app/(app)/report-actions";
import { channelLabel } from "@/lib/channels";
import { FIELDS, groupOf, type ChannelGroup, type Metrics } from "@/lib/reports";
import { readNumber } from "@/lib/results-import";

export type GridPiece = {
  id: string;
  title: string;
  channel: string;
  posted_at: string | null;
  campaign_name: string | null;
  metrics: Metrics | null;
};

type Values = Record<string, Partial<Record<keyof Metrics, string>>>;

const GROUP_NAMES: Record<ChannelGroup, string> = { email: "Email and newsletters", social: "Social posts" };
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

/** What a piece's boxes start with: its saved numbers, or empty when it has none. */
function startingValues(pieces: GridPiece[]): Values {
  return Object.fromEntries(
    pieces.map((p) => [p.id, Object.fromEntries(FIELDS[groupOf(p.channel)].map((f) => [f.key, p.metrics ? String(p.metrics[f.key]) : ""]))]),
  );
}

/**
 * A spreadsheet-like table of posted pieces with a box for each number that matters for
 * its channel. "Save all" sends only the rows that were changed.
 */
export function ResultsGrid({ pieces, showAll }: { pieces: GridPiece[]; showAll: boolean }) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  // What was last saved, to tell which rows have changed since.
  const [saved, setSaved] = useState<Values>(() => startingValues(pieces));
  const [values, setValues] = useState<Values>(() => startingValues(pieces));
  const [result, setResult] = useState<BulkResult | null>(null);

  // The list changes when filters change or saved pieces drop out; start any new rows from their saved numbers.
  const known = pieces.every((p) => saved[p.id]);
  if (!known) {
    const fresh = startingValues(pieces.filter((p) => !saved[p.id]));
    setSaved((s) => ({ ...fresh, ...s }));
    setValues((v) => ({ ...fresh, ...v }));
  }

  const valueOf = (id: string, key: keyof Metrics) => values[id]?.[key] ?? "";
  const isChanged = (id: string) => Object.entries(values[id] ?? {}).some(([k, v]) => (saved[id]?.[k as keyof Metrics] ?? "") !== v);
  const changedIds = pieces.filter((p) => isChanged(p.id)).map((p) => p.id);
  const invalid = changedIds.some((id) => Object.entries(values[id] ?? {}).some(([k, v]) => readNumber(k as keyof Metrics, v).error));
  const rowError = (id: string) => result?.errors.find((e) => e.id === id)?.message;

  function setValue(id: string, key: keyof Metrics, value: string) {
    setValues((v) => ({ ...v, [id]: { ...v[id], [key]: value } }));
  }

  function saveAll() {
    // Every box in a changed row is sent; an emptied box means zero, as on the single results form.
    const rows = changedIds.map((id) => ({
      id,
      values: Object.fromEntries(Object.entries(values[id] ?? {}).map(([k, v]) => [k, v?.trim() ? v : "0"])) as Record<string, string>,
    }));
    startSaving(async () => {
      try {
        const outcome = await saveResultsBulk(rows);
        setResult(outcome);
        const failed = new Set(outcome.errors.map((e) => e.id));
        setSaved((s) => {
          const next = { ...s };
          for (const row of rows) if (!failed.has(row.id)) next[row.id] = { ...values[row.id] };
          return next;
        });
        router.refresh();
      } catch {
        setResult({ saved: 0, errors: [], error: "The results could not be saved. Check your connection and try again." });
      }
    });
  }

  if (!pieces.length) {
    return (
      <div className="panel py-12 text-center text-sm text-slate-500">
        {showAll ? "Nothing has been posted in this period." : "Every posted piece here has results. Thank you for keeping them up to date."}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {(["email", "social"] as ChannelGroup[]).map((group) => {
        const rows = pieces.filter((p) => groupOf(p.channel) === group);
        if (!rows.length) return null;
        const fields = FIELDS[group];
        return (
          <section key={group} className="panel min-w-0">
            <div className="panel-head">
              <h2 className="panel-title">{GROUP_NAMES[group]}</h2>
              <span className="text-xs text-slate-500">{rows.length} pieces</span>
            </div>
            <div className="overflow-x-auto">
              <table className="data-table min-w-[760px]">
                <thead>
                  <tr>
                    <th>Piece</th>
                    {fields.map((f) => (
                      <th key={f.key} className="num" title={f.help}>
                        {f.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => {
                    const error = rowError(p.id);
                    return (
                      <tr key={p.id} className={isChanged(p.id) ? "bg-slate-50" : undefined}>
                        <td className="min-w-[220px] max-w-[320px]">
                          <Link href={`/library/${p.id}`} className="font-medium text-slate-900 hover:underline">
                            {p.title}
                          </Link>
                          <span className="block text-xs text-slate-500">
                            {channelLabel(p.channel)}
                            {p.posted_at ? ` · ${shortDate.format(new Date(p.posted_at))}` : ""}
                            {p.campaign_name ? ` · ${p.campaign_name}` : ""}
                          </span>
                          {error && (
                            <span role="alert" className="mt-1 block text-xs text-red-700">
                              {error}
                            </span>
                          )}
                        </td>
                        {fields.map((f) => {
                          const value = valueOf(p.id, f.key);
                          const problem = readNumber(f.key, value).error;
                          return (
                            <td key={f.key} className="num">
                              <input
                                className={`input w-24 text-right tabular-nums ${problem ? "!border-red-500" : ""}`}
                                inputMode={f.key === "spend" ? "decimal" : "numeric"}
                                aria-label={`${f.label} for ${p.title}`}
                                aria-invalid={problem ? true : undefined}
                                title={problem}
                                value={value}
                                placeholder="0"
                                onChange={(e) => setValue(p.id, f.key, e.target.value)}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={saveAll} disabled={saving || !changedIds.length || invalid}>
          {saving ? "Saving…" : changedIds.length ? `Save all (${changedIds.length} changed)` : "Save all"}
        </button>
        {invalid && <p className="text-sm text-red-700">Fix the boxes marked in red first: counts are whole numbers, cost can have cents.</p>}
        {result && !saving && <SaveOutcome result={result} />}
      </div>
    </div>
  );
}

/** What happened on the last save, in a sentence. */
export function SaveOutcome({ result }: { result: BulkResult }) {
  if (result.error) {
    return (
      <p role="alert" className="text-sm text-red-700">
        {result.error}
      </p>
    );
  }
  const failed = result.errors.length;
  return (
    <p role="status" className={`text-sm ${failed ? "text-red-700" : "text-emerald-700"}`}>
      {result.saved ? `Results saved for ${result.saved} piece${result.saved === 1 ? "" : "s"}.` : "Nothing new to save."}
      {failed ? ` ${failed} could not be saved; see the notes on ${failed === 1 ? "that row" : "those rows"}.` : ""}
    </p>
  );
}
