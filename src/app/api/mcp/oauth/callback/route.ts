import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { NextResponse, type NextRequest } from "next/server";
import { requireProfile } from "@/lib/auth";
import { hubOrigin, oauthProviderFor, type McpServer } from "@/lib/mcp";
import { safeFetch } from "@/lib/mcp-oauth";
import { audit, can } from "@/lib/policy";

/** Where an app sends the admin back after they sign in to it. Finishes the sign-in for the whole hub. */
export async function GET(request: NextRequest) {
  const back = (kind: "ok" | "error", message: string) =>
    NextResponse.redirect(`${hubOrigin()}/integrations?${kind}=${encodeURIComponent(message)}`);

  const { supabase, user, profile } = await requireProfile();

  const params = request.nextUrl.searchParams;
  const state = params.get("state") ?? "";
  const serverId = state.split(".")[0];
  if (!/^[0-9a-f-]{36}$/.test(serverId)) return back("error", "That sign-in link is not valid. Start again.");

  const { data } = await supabase.from("mcp_servers").select("*").eq("id", serverId).maybeSingle();
  const server = data as McpServer | null;
  if (!server) return back("error", "That app is no longer connected.");
  // The same people who may start the sign-in (an approver, or whoever asked for the app) finish it.
  if (server.status !== "approved" || (!can(profile, "integrations.approve") && server.requested_by !== user.id)) {
    return back("error", "You cannot sign in to this app.");
  }
  if (params.get("error")) {
    return back("error", `${server.name}: ${params.get("error_description") ?? params.get("error")}`);
  }

  const provider = await oauthProviderFor(server);
  // The state proves this is the sign-in the hub started, not a link from somewhere else.
  if (!state || state !== (await provider.expectedState())) {
    return back("error", "That sign-in has expired or was not started here. Start again.");
  }
  const code = params.get("code");
  if (!code) return back("error", "The app did not finish the sign-in. Start again.");

  let outcome: { kind: "ok" | "error"; text: string };
  try {
    const result = await auth(provider, {
      serverUrl: server.url,
      authorizationCode: code,
      scope: server.oauth_scope ?? undefined,
      fetchFn: safeFetch,
    });
    outcome =
      result === "AUTHORIZED"
        ? { kind: "ok", text: `${server.name} is signed in. Use Test to see its tools.` }
        : { kind: "error", text: `${server.name} did not finish the sign-in. Start again.` };
  } catch (error) {
    console.error("MCP sign-in failed", error);
    outcome = { kind: "error", text: `${server.name}: ${error instanceof Error ? error.message : "The sign-in failed."}` };
  }
  void audit(supabase, { actorId: user.id, type: "mcp.signed_in", detail: { id: server.id, name: server.name }, ok: outcome.kind === "ok" });
  return back(outcome.kind, outcome.text);
}
