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
