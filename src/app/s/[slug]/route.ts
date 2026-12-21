import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/** Crawlers, link previews and monitoring tools: served the page, but not counted as visits. */
const NOT_A_VISITOR =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|slack|discord|linkedin|curl|wget|python|httpclient|axios|node-fetch|headless|lighthouse|pingdom|uptime|monitor/i;

/** Whether this request is a person opening the page, rather than a bot or a browser prefetch. */
function isVisit(request: Request) {
  const agent = request.headers.get("user-agent") ?? "";
  if (!agent || NOT_A_VISITOR.test(agent)) return false;
  const purpose = `${request.headers.get("purpose") ?? ""} ${request.headers.get("sec-purpose") ?? ""}`;
  return !/prefetch|prerender/i.test(purpose);
}

/**
 * The public address of a published page. Serves only what an approver has
 * published. The page is sandboxed so that nothing in it can read or act on a
 * signed-in hub session, even though it is served from the same domain.
 */
export async function GET(request: Request, { params }: RouteContext<"/s/[slug]">) {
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
  // Counted for Reports after the page is sent; a failed count must never stop the page being served.
  if (isVisit(request)) {
    after(async () => {
      const { error } = await client!.rpc("count_site_view", { site_slug: slug });
      if (error) console.error("[sites] visit not counted", error.message);
    });
  }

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
