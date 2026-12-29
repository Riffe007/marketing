import { createAdminClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function page(message: string, button = false, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>SAVI email</title></head>
<body style="margin:0;padding:48px 16px;background:#f4f6fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1e293b;text-align:center">
<main style="max-width:460px;margin:auto;background:#fff;border-radius:12px;padding:32px"><h1 style="font-size:22px;color:#04235c">SAVI email</h1><p style="font-size:16px;line-height:1.6">${message}</p>
${button ? '<form method="post"><button style="background:#04235c;color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:16px;font-weight:600;cursor:pointer">Unsubscribe</button></form>' : ""}</main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}

/** Asks first: mail scanners open every link, and must not unsubscribe people by doing so. */
export async function GET(_request: Request, { params }: RouteContext<"/u/[token]">) {
  const { token } = await params;
  if (token === "test") return page("This was a test copy, so there is nothing to unsubscribe from.");
  if (!UUID.test(token)) return page("This link is not complete. Use the link in your most recent email from SAVI.", false, 404);
  return page("Stop receiving newsletters from SAVI?", true);
}

/** Also what a mail app's own Unsubscribe button calls (RFC 8058). */
export async function POST(request: Request, { params }: RouteContext<"/u/[token]">) {
  const { token } = await params;
  const recipient = new URL(request.url).searchParams.get("r") ?? "";
  const client = createAdminClient();
  if (!UUID.test(token)) return page("This link is not complete. Use the link in your most recent email from SAVI.", false, 404);
  const { data: found, error } = client
    ? await client.rpc("unsubscribe_contact", { link: token, recipient: UUID.test(recipient) ? recipient : null })
    : { data: null, error: { message: "no server key" } };
  if (error) {
    console.error("[unsubscribe] failed", error.message);
    return page("Something went wrong, and you are still subscribed. Please try again in a few minutes.", false, 500);
  }
  if (!found) return page("This address is no longer on SAVI's lists.");
  return page("You are unsubscribed. SAVI will not send you any more newsletters.");
}
