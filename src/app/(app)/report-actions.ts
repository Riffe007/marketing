"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { audit, can } from "@/lib/policy";
import {
  EMPTY,
  RATE_DEFINITIONS,
  RATE_LABELS,
  type ChannelGroup,
  type Metrics,
  type RateKey,
} from "@/lib/reports";
import { secretsAvailable, setSecret } from "@/lib/secrets";
import type { Profile } from "@/lib/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MAX_ROWS,
  MEASURE_KEYS,
  differs,
  isUuid,
  merge,
  readResultsCsv,
  readValues,
  type ImportProblem,
} from "@/lib/results-import";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (path: string, kind: "error" | "ok", message: string) =>
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}`);

/** Reads the results fields from a form, treating blanks as zero. */
function readMetrics(formData: FormData): Metrics | string {
  const out = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as (keyof Metrics)[]) {
    const raw = text(formData, key).replace(/[$,]/g, "");
    if (!raw) continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return `"${raw}" is not a valid number.`;
    out[key] = key === "spend" ? Math.round(value * 100) / 100 : Math.round(value);
  }
  if (out.opens > out.delivered && out.delivered > 0) return "Opens cannot be more than delivered.";
  return out;
}

export async function saveMetrics(formData: FormData) {
  const { supabase, user } = await requireProfile();
  const id = text(formData, "content_item_id");
  const path = `/library/${id}`;
  const metrics = readMetrics(formData);
  if (typeof metrics === "string") return back(path, "error", metrics);

  // The database only accepts this from the piece's author or an approver.
  const { error } = await supabase.from("content_metrics").upsert({
    content_item_id: id,
    ...metrics,
    source: "manual",
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  });
  if (error) return back(path, "error", "You can only record results for your own pieces.");

  void audit(supabase, { actorId: user.id, type: "metrics.recorded", detail: { id, ...metrics } });
  revalidatePath("/reports");
  back(path, "ok", "Results saved.");
}

/** The same rule as the single results form, and the database: the piece's author or an approver. */
const mayRecord = (profile: Profile, piece: { user_id: string }) =>
  piece.user_id === profile.id || can(profile, "content.approve");

type Editable = { id: string; title: string; channel: string; user_id: string; status: string; metrics: Metrics | null };

/** The pieces named, as this person can see them, with their saved results. */
async function loadForResults(supabase: SupabaseClient, ids: string[]): Promise<Map<string, Editable>> {
  const out = new Map<string, Editable>();
  if (!ids.length) return out;
  const { data } = await supabase.from("content_items").select("id, title, channel, user_id, status, content_metrics(*)").in("id", ids);
  for (const row of data ?? []) {
    const raw = (Array.isArray(row.content_metrics) ? row.content_metrics[0] : row.content_metrics) as Record<string, unknown> | null;
    const metrics = raw ? (Object.fromEntries(MEASURE_KEYS.map((k) => [k, Number(raw[k] ?? 0)])) as Metrics) : null;
    out.set(row.id, { id: row.id, title: row.title, channel: row.channel, user_id: row.user_id, status: row.status, metrics });
  }
  return out;
}

/** Why this person cannot record results for a piece, or null when they can. */
function refusal(profile: Profile, piece: Editable | undefined) {
  if (!piece) return "This piece was not found.";
  if (piece.status !== "posted") return "Results can only be recorded once a piece has been posted.";
  if (!mayRecord(profile, piece)) return "You can only record results for your own pieces.";
  return null;
}

export type BulkRow = { id: string; values: Record<string, string> };
export type BulkResult = { saved: number; errors: { id: string; title?: string; message: string }[]; error?: string };

/**
 * Saves results for many pieces at once, from the bulk entry grid or an imported file.
 * Each row carries only the measures to change; a blank leaves a number as it was. Every
 * row is checked on its own, so one bad row does not stop the others.
 */
export async function saveResultsBulk(input: unknown): Promise<BulkResult> {
  const { supabase, user, profile } = await requireProfile();
  if (!Array.isArray(input)) return { saved: 0, errors: [], error: "Nothing was sent to save." };
  if (input.length > MAX_ROWS) return { saved: 0, errors: [], error: `Save up to ${MAX_ROWS} pieces at a time.` };

  const errors: BulkResult["errors"] = [];
  const requested: { id: string; values: Record<string, unknown> }[] = [];
  for (const row of input as unknown[]) {
    const id = (row as BulkRow | null)?.id;
    const values = (row as BulkRow | null)?.values;
    if (!isUuid(id) || !values || typeof values !== "object" || Array.isArray(values)) {
      errors.push({ id: String(id ?? ""), message: "This row could not be read." });
      continue;
    }
    if (requested.some((r) => r.id === id)) continue;
    requested.push({ id, values: values as Record<string, unknown> });
  }

  const pieces = await loadForResults(supabase, requested.map((r) => r.id));
  const now = new Date().toISOString();
  const upserts: (Metrics & { content_item_id: string; source: string; updated_by: string; updated_at: string })[] = [];
  for (const row of requested) {
    const piece = pieces.get(row.id);
    const refused = refusal(profile, piece);
    if (refused) {
      errors.push({ id: row.id, title: piece?.title, message: refused });
      continue;
    }
    const { values, errors: problems } = readValues(row.values);
    if (problems.length) {
      errors.push({ id: row.id, title: piece!.title, message: problems.join(" ") });
      continue;
    }
    const { metrics, error } = merge(piece!.metrics, values);
    if (error) {
      errors.push({ id: row.id, title: piece!.title, message: error });
      continue;
    }
    if (!differs(piece!.metrics, metrics)) continue;
    upserts.push({ content_item_id: row.id, ...metrics, source: "manual", updated_by: user.id, updated_at: now });
  }

  // One write for the lot; if the database refuses it, try each piece alone so only the
  // pieces it refuses are reported.
  let saved: typeof upserts = [];
  if (upserts.length) {
    const { error } = await supabase.from("content_metrics").upsert(upserts);
    if (!error) saved = upserts;
    else {
      for (const row of upserts) {
        const { error: rowError } = await supabase.from("content_metrics").upsert(row);
        if (rowError) errors.push({ id: row.content_item_id, title: pieces.get(row.content_item_id)?.title, message: "The results could not be saved." });
        else saved.push(row);
      }
    }
  }

  for (const { content_item_id: id, ...rest } of saved) {
    const metrics = Object.fromEntries(MEASURE_KEYS.map((k) => [k, rest[k]]));
    void audit(supabase, { actorId: user.id, type: "metrics.recorded", detail: { id, ...metrics, bulk: true } });
  }
  if (saved.length) {
    revalidatePath("/reports");
    revalidatePath("/reports/results");
  }
  return { saved: saved.length, errors };
}

export type PreviewRow = {
  id: string;
  line: number;
  title: string;
  channel: string;
  before: Metrics | null;
  after: Metrics;
  changed: (keyof Metrics)[];
};
export type PreviewResult = { rows: PreviewRow[]; problems: ImportProblem[]; unchanged: number; error?: string };

/** Reads a results file and shows what it would change, without saving anything. */
export async function previewResultsImport(text: unknown): Promise<PreviewResult> {
  const { supabase, profile } = await requireProfile();
  if (typeof text !== "string" || !text.trim()) return { rows: [], problems: [], unchanged: 0, error: "Choose a file or paste some rows first." };
  if (text.length > 1_000_000) return { rows: [], problems: [], unchanged: 0, error: "That file is too large. Import up to 200 rows at a time." };

  const { rows, problems } = readResultsCsv(text);
  const pieces = await loadForResults(supabase, rows.map((r) => r.id));
  const out: PreviewRow[] = [];
  let unchanged = 0;
  for (const row of rows) {
    const piece = pieces.get(row.id);
    const refused = refusal(profile, piece);
    if (refused) {
      problems.push({ line: row.line, message: piece ? `${piece.title}: ${refused}` : refused });
      continue;
    }
    const { metrics, error } = merge(piece!.metrics, row.values);
    if (error) {
      problems.push({ line: row.line, message: `${piece!.title}: ${error}` });
      continue;
    }
    const changed = MEASURE_KEYS.filter((k) => Number(piece!.metrics?.[k] ?? 0) !== metrics[k] || (!piece!.metrics && k in row.values));
    if (!changed.length) {
      unchanged++;
      continue;
    }
    out.push({ id: row.id, line: row.line, title: piece!.title, channel: piece!.channel, before: piece!.metrics, after: metrics, changed });
  }
  problems.sort((a, b) => a.line - b.line);
  return { rows: out, problems, unchanged };
}

/**
 * Saves the benchmark table in one go. Rows that did not change are left alone;
 * a row whose value was cleared is removed. Every change is recorded in the
 * history by the database, with who made it.
 */
export async function saveBenchmarks(formData: FormData) {
  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "benchmarks.edit")) back("/reports", "error", "You do not have permission to change benchmarks.");

  const { data: existing } = await supabase.from("benchmarks").select("id, channel_group, metric, value, source");
  let changed = 0;

  for (const group of ["email", "social"] as ChannelGroup[]) {
    for (const metric of Object.keys(RATE_DEFINITIONS[group]) as RateKey[]) {
      const rawValue = text(formData, `value__${group}__${metric}`).replace("%", "");
      const source = text(formData, `source__${group}__${metric}`).slice(0, 200);
      const current = existing?.find((b) => b.channel_group === group && b.metric === metric);
      const label = `${group === "email" ? "Email" : "Social"} ${RATE_LABELS[metric].toLowerCase()}`;

      if (!rawValue) {
        if (current) {
          await supabase.from("benchmarks").delete().eq("id", current.id);
          changed++;
        }
        continue;
      }
      const value = Number(rawValue);
      if (!Number.isFinite(value) || value < 0 || value > 100) {
        return back("/reports", "error", `${label}: enter a percentage between 0 and 100.`);
      }
      if (!source) return back("/reports", "error", `${label}: say where the figure comes from, so readers can judge it.`);
      if (current && Number(current.value) === value && current.source === source) continue;

      const { error } = await supabase
        .from("benchmarks")
        .upsert({ channel_group: group, metric, value, source }, { onConflict: "channel_group,metric" });
      if (error) return back("/reports", "error", error.message);
      changed++;
    }
  }

  if (changed) void audit(supabase, { actorId: user.id, type: "benchmarks.updated", detail: { changed } });
  revalidatePath("/reports");
  back("/reports", "ok", changed ? `${changed} benchmark${changed === 1 ? "" : "s"} updated.` : "Nothing was changed.");
}

/**
 * Creates the key other tools use to send results in. Returned once to show
 * the admin; only its replacement can be made afterwards, never a second look.
 */
export async function createMetricsKey(): Promise<{ key?: string; error?: string }> {
  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "integrations.manage")) return { error: "Only admins can do this." };
  if (!secretsAvailable()) return { error: "The server is missing its service key." };
  const key = `savi_${randomBytes(24).toString("hex")}`;
  await setSecret("metrics:key", key);
  void audit(supabase, { actorId: user.id, type: "metrics.key.created" });
  return { key };
}
