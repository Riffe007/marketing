import { MEDIA_BUCKET } from "@/lib/media";
import { createAdminClient } from "@/lib/supabase/admin";

/** The picture in a newsletter. Public, because mail apps fetch it, but only once the piece is approved. */
export async function GET(_request: Request, { params }: RouteContext<"/n/[id]">) {
  const { id } = await params;
  const client = createAdminClient();
  const missing = new Response("Not found", { status: 404 });
  if (!client || !/^[0-9a-f-]{36}$/i.test(id)) return missing;
  const { data } = await client
    .from("content_items")
    .select("media_items(storage_path)")
    .eq("id", id)
    .in("channel", ["email", "newsletter"])
    .in("status", ["approved", "posted"])
    .maybeSingle();
  const path = (data?.media_items as unknown as { storage_path: string | null } | null)?.storage_path;
  const { data: file } = path ? await client.storage.from(MEDIA_BUCKET).download(path) : { data: null };
  if (!file) return missing;
  // Small enough for a phone's mail app; the originals can be several megabytes.
  const { default: sharp } = await import("sharp");
  const jpeg = await sharp(Buffer.from(await file.arrayBuffer())).resize({ width: 1200, withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer();
  return new Response(new Uint8Array(jpeg), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400, s-maxage=604800", "X-Content-Type-Options": "nosniff" },
  });
}
