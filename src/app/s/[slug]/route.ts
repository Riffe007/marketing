import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The public address of a published page. Serves only what an approver has
 * published. The page is sandboxed so that nothing in it can read or act on a
 * signed-in hub session, even though it is served from the same domain.
 */
export async function GET(_request: Request, { params }: RouteContext<"/s/[slug]">) {
  const { slug } = await params;
  const client = createAdminClient();
  const { data } = client
    ? await client.from("sites").select("published_html").eq("slug", slug).not("published_html", "is", null).maybeSingle()
    : { data: null };

  if (!data?.published_html) {
    return new Response("<!doctype html><title>Not found</title><p>This page is not available.</p>", {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
  // Counted for Reports; a failed count must never stop the page being served.
  void client!.rpc("count_site_view", { site_slug: slug }).then(() => undefined, () => undefined);

  return new Response(data.published_html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation; default-src 'none'; img-src https: http: data:; media-src https: http:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}
