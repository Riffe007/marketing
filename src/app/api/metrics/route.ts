import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { EMPTY, type Metrics } from "@/lib/reports";
import { getSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Lets a connected tool (Zapier, Make, an email or social platform) report how
 * a piece performed:
 *   POST /api/metrics   Authorization: Bearer <key from the Reports screen>
 *   { "content_id": "...", "delivered": 1200, "opens": 410, "clicks": 52 }
 * Numbers given replace the stored ones; numbers left out are kept.
 */
export async function POST(request: Request) {
  const key = await getSecret("metrics:key");
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const ok = key !== null && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
  if (!ok) return NextResponse.json({ error: "Not allowed" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.content_id === "string" ? body.content_id : "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "content_id is required" }, { status: 400 });

  const changes: Partial<Metrics> = {};
  for (const field of Object.keys(EMPTY) as (keyof Metrics)[]) {
    if (body[field] === undefined) continue;
    const value = Number(body[field]);
    if (!Number.isFinite(value) || value < 0) return NextResponse.json({ error: `${field} must be a number of 0 or more` }, { status: 400 });
    changes[field] = field === "spend" ? Math.round(value * 100) / 100 : Math.round(value);
  }
  if (!Object.keys(changes).length) return NextResponse.json({ error: "No results were given" }, { status: 400 });

  const client = createAdminClient()!;
  const { data: item } = await client.from("content_items").select("id, status").eq("id", id).maybeSingle();
  if (!item) return NextResponse.json({ error: "No piece has that id" }, { status: 404 });
  if (item.status !== "posted") return NextResponse.json({ error: "That piece has not been posted" }, { status: 409 });

  const { data: existing } = await client.from("content_metrics").select("*").eq("content_item_id", id).maybeSingle();
  const { error } = await client.from("content_metrics").upsert({
    ...(existing ?? {}),
    content_item_id: id,
    ...changes,
    source: typeof body.source === "string" ? body.source.slice(0, 40) : "connected tool",
    updated_at: new Date().toISOString(),
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ saved: true });
}
