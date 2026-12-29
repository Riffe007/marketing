import { NextResponse, type NextRequest } from "next/server";
import { requireProfile } from "@/lib/auth";
import { getIntegration } from "@/lib/integrations";
import { hubOrigin } from "@/lib/origin";
import { audit, can } from "@/lib/policy";
import { syncSalesforce } from "@/lib/salesforce";
import { getJsonSecret } from "@/lib/secrets";
import { SOCIAL_CONNECTIONS, isSocial, saveSocialAccount, socialCallbackUrl, takeState } from "@/lib/social";
import { PostError } from "@/lib/social/types";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 120;

/** Where Facebook, LinkedIn and Salesforce send the admin back after signing in. */
export async function GET(request: NextRequest) {
  const back = (kind: "ok" | "error", message: string) =>
    NextResponse.redirect(`${hubOrigin()}/integrations?${kind}=${encodeURIComponent(message)}`);

  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "integrations.manage")) return back("error", "Only an admin can sign in to this.");

  const params = request.nextUrl.searchParams;
  const state = params.get("state") ?? "";
  const id = state.split(".")[0];
  const verifier = isSocial(id) ? await takeState(id, state, user.id) : null;
  if (!isSocial(id) || !verifier) {
    return back("error", "That sign-in has expired or was not started here. Start again.");
  }
  const name = getIntegration(id)!.name;
  const code = params.get("code");
  if (!code) return back("error", `${name}: ${(params.get("error_description") ?? "the sign-in was cancelled.").slice(0, 300)}`);

  const { data: row } = await supabase.from("integration_connections").select("config").eq("id", id).maybeSingle();
  if (!row) return back("error", `${name} is no longer connected.`);
  let outcome: { kind: "ok" | "error"; text: string };
  try {
    const config = { ...(row.config as Record<string, string>), ...(await getJsonSecret(`integration:${id}`)) };
    const account = await SOCIAL_CONNECTIONS[id].finishSignIn(config, code, socialCallbackUrl(), verifier);
    await saveSocialAccount(id, account);
    if (id === "salesforce") {
      // Bring the totals in now, so Insights has them straight away.
      const client = createAdminClient();
      const pulled = client ? await syncSalesforce(client, true) : null;
      outcome =
        pulled && "error" in pulled
          ? { kind: "error", text: `Signed in to ${account.accountName}, but its data could not be read. ${pulled.error}` }
          : { kind: "ok", text: `Signed in to ${account.accountName}.${pulled ? ` ${pulled.campaigns} campaigns are now in Insights.` : ""}` };
    } else if (id === "google") {
      outcome = { kind: "ok", text: `Signed in as ${account.accountName}. Gmail and Google Docs are ready.` };
    } else outcome = { kind: "ok", text: `Signed in. Approved posts will go to ${account.accountName}${account.instagramName ? ` and @${account.instagramName}` : ""}.` };
  } catch (error) {
    outcome = { kind: "error", text: `${name}: ${error instanceof PostError ? error.message : "The sign-in failed. Try again."}` };
    if (!(error instanceof PostError)) console.error("[social] sign-in failed", error);
  }
  void audit(supabase, { actorId: user.id, type: "integration.signed_in", detail: { id }, ok: outcome.kind === "ok" });
  return back(outcome.kind, outcome.text);
}
