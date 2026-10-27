import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPTY, type Metrics, type Piece } from "@/lib/reports";

export type ReportFilter = { from?: string; to?: string; campaign?: string; /** Only this person's pieces. */ userId?: string };

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export function readFilter(params: Record<string, unknown>): ReportFilter {
  return {
    from: isDate(params.from) ? params.from : undefined,
    to: isDate(params.to) ? params.to : undefined,
    campaign: typeof params.campaign === "string" && params.campaign ? params.campaign : undefined,
  };
}

/** Posted pieces the signed-in person may see, with their results. */
export async function loadPieces(supabase: SupabaseClient, filter: ReportFilter): Promise<Piece[]> {
  let query = supabase
    .from("content_items")
    .select("id, title, channel, posted_at, campaign_id, campaigns(name), profiles!content_items_user_id_fkey(full_name, email), content_metrics(*)")
    .eq("status", "posted")
    .order("posted_at", { ascending: false })
    .limit(1000);
  if (filter.from) query = query.gte("posted_at", `${filter.from}T00:00:00Z`);
  if (filter.to) query = query.lte("posted_at", `${filter.to}T23:59:59Z`);
  if (filter.campaign) query = query.eq("campaign_id", filter.campaign);
  if (filter.userId) query = query.eq("user_id", filter.userId);

  const { data } = await query;
  return (data ?? []).map((row) => {
    // A one-to-one join comes back as an object, or as a one-item list on older API versions.
    const raw = Array.isArray(row.content_metrics) ? row.content_metrics[0] : row.content_metrics;
    const metrics: Metrics | null = raw
      ? (Object.fromEntries(Object.keys(EMPTY).map((k) => [k, Number((raw as Record<string, unknown>)[k] ?? 0)])) as Metrics)
      : null;
    const person = row.profiles as unknown as { full_name: string | null; email: string } | null;
    return {
      id: row.id,
      title: row.title,
      channel: row.channel,
      posted_at: row.posted_at,
      campaign_id: row.campaign_id,
      campaign_name: (row.campaigns as unknown as { name: string } | null)?.name ?? null,
      author: person?.full_name ?? person?.email ?? null,
      metrics,
    };
  });
}

export type Benchmark = {
  id: string;
  channel_group: "email" | "social";
  metric: string;
  value: number;
  source: string | null;
  updated_at?: string;
  updated_by_name?: string | null;
};

export type BenchmarkChange = {
  id: number;
  channel_group: "email" | "social";
  metric: string;
  value: number | null;
  previous_value: number | null;
  source: string | null;
  changed_at: string;
  changed_by_name: string | null;
};

type Person = { full_name: string | null; email: string } | null;
const nameOf = (p: unknown) => (p as Person)?.full_name ?? (p as Person)?.email ?? null;

export async function loadBenchmarkHistory(supabase: SupabaseClient, limit = 12): Promise<BenchmarkChange[]> {
  const { data } = await supabase
    .from("benchmark_history")
    .select("id, channel_group, metric, value, previous_value, source, changed_at, profiles(full_name, email)")
    .order("changed_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((row) => ({
    ...(row as unknown as BenchmarkChange),
    value: row.value === null ? null : Number(row.value),
    previous_value: row.previous_value === null ? null : Number(row.previous_value),
    changed_by_name: nameOf(row.profiles),
  }));
}

export async function loadBenchmarks(supabase: SupabaseClient): Promise<Benchmark[]> {
  const { data } = await supabase
    .from("benchmarks")
    .select("id, channel_group, metric, value, source, updated_at, profiles(full_name, email)")
    .order("channel_group");
  return (data ?? []).map((row) => ({
    ...(row as unknown as Benchmark),
    value: Number(row.value),
    updated_by_name: nameOf(row.profiles),
  }));
}
