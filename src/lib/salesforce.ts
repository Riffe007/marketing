import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { httpsUrl } from "@/lib/integrations/types";
import { getJsonSecret } from "@/lib/secrets";
import { saveSocialAccount, socialAccount } from "@/lib/social/store";
import { PostError, type SocialAccount } from "@/lib/social/types";
import { createAdminClient } from "@/lib/supabase/admin";

const API = "/services/data/v61.0";
const SIGN_IN_AGAIN = "The Salesforce sign-in has ended. An admin can sign in again under Integrations.";
type Config = Record<string, string>;

const origin = (address: string) => httpsUrl(address, ".salesforce.com").origin;

async function send(url: string, init: RequestInit) {
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new PostError("Salesforce could not be reached.");
  }
  const text = await res.text().catch(() => "");
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON; the status decides.
  }
  return { ok: res.ok, status: res.status, data };
}

function problem(status: number, data: unknown) {
  const first = (Array.isArray(data) ? data[0] : data) as { message?: string; error_description?: string } | null;
  return new PostError(`Salesforce: ${(first?.message ?? first?.error_description ?? `error ${status}`).slice(0, 300)}`);
}

async function token(base: string, values: Record<string, string>) {
  const { ok, status, data } = await send(`${base}/services/oauth2/token`, { method: "POST", body: new URLSearchParams(values) });
  const reply = data as { access_token?: string; refresh_token?: string; error?: string } | null;
  if (reply?.error === "invalid_grant" && values.grant_type === "refresh_token") throw new PostError(SIGN_IN_AGAIN, true);
  if (!ok || !reply?.access_token) throw problem(status, data);
  return { access: reply.access_token, refresh: reply.refresh_token };
}

// Signing in ----------------------------------------------------------------------

export function authorizeUrl(config: Config, redirectUri: string, state: string, verifier: string) {
  return `${origin(config.instance_url)}/services/oauth2/authorize?${new URLSearchParams({
    response_type: "code", client_id: config.client_id, redirect_uri: redirectUri, state, scope: "api refresh_token",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  })}`;
}

export async function finishSignIn(config: Config, code: string, redirectUri: string, verifier: string): Promise<SocialAccount> {
  const base = origin(config.instance_url);
  const got = await token(base, {
    grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: config.client_id, client_secret: config.client_secret, code_verifier: verifier,
  });
  if (!got.refresh) throw new PostError('Salesforce did not allow the hub to stay signed in. Add the "refresh_token" scope to the app, then sign in again.');
  const host = new URL(base).hostname;
  const account: SocialAccount = { token: got.access, refreshToken: got.refresh, instanceUrl: base, accountId: host, accountName: host };
  return { ...account, accountName: await check(account).catch(() => host) };
}

export async function check(account: SocialAccount) {
  const { ok, status, data } = await get(account.instanceUrl!, account.token, "/query?q=" + encodeURIComponent("SELECT Name FROM Organization LIMIT 1"));
  if (!ok) throw problem(status, data);
  return String((data as Rows).records?.[0]?.Name ?? account.accountId);
}

const get = (base: string, access: string, path: string, init: RequestInit = {}) =>
  send(`${base}${API}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${access}` } });

/**
 * A new access token. Each refresh token works once and using it twice ends the sign-in, so only
 * one request refreshes at a time and the others pick up what it saved.
 */
async function refresh(config: Config, stale: string): Promise<SocialAccount> {
  const db = createAdminClient();
  if (!db) throw new PostError("Server is not configured.");
  for (let i = 0; i < 20; i++) {
    const { data: mine, error } = await db.rpc("take_hub_lock", { lock_name: "salesforce-refresh", seconds: 60 });
    if (error) throw new Error(error.message);
    if (mine) {
      try {
        const account = await socialAccount("salesforce");
        if (!account?.refreshToken || !account.instanceUrl) throw new PostError(SIGN_IN_AGAIN, true);
        if (account.token !== stale) return account;
        const got = await token(account.instanceUrl, {
          grant_type: "refresh_token", refresh_token: account.refreshToken, client_id: config.client_id, client_secret: config.client_secret,
        });
        const next = { ...account, token: got.access, refreshToken: got.refresh ?? account.refreshToken };
        await saveSocialAccount("salesforce", next);
        return next;
      } finally {
        await db.from("hub_locks").delete().eq("name", "salesforce-refresh");
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    const account = await socialAccount("salesforce");
    if (account && account.token !== stale) return account;
  }
  throw new PostError("Salesforce is busy. Try again in a minute.");
}

/** One call to Salesforce: as the admin who signed in, or as the app itself when nobody has. */
export async function salesforceRequest(config: Config, path: string, init: RequestInit = {}): Promise<unknown> {
  const account = await socialAccount("salesforce");
  let base: string;
  let reply;
  if (account?.instanceUrl) {
    base = account.instanceUrl;
    reply = await get(base, account.token, path, init);
    if (reply.status === 401) reply = await get(base, (await refresh(config, account.token)).token, path, init);
  } else {
    base = origin(config.instance_url);
    const { access } = await token(base, { grant_type: "client_credentials", client_id: config.client_id, client_secret: config.client_secret });
    reply = await get(base, access, path, init);
  }
  if (!reply.ok) throw problem(reply.status, reply.data);
  return reply.data;
}

// Campaign totals -------------------------------------------------------------------

type Rows = { records?: Record<string, unknown>[] };

/** The only fields read. All are about the campaign, none about a person. */
const FIELDS = [
  "Id", "Name", "Type", "Status", "IsActive", "StartDate", "EndDate", "NumberSent", "NumberOfLeads", "NumberOfContacts", "NumberOfResponses",
  "NumberOfOpportunities", "NumberOfWonOpportunities", "AmountWonOpportunities", "BudgetedCost", "ActualCost",
];
const MAX_CAMPAIGNS = 500;
const LEADS_BY_SOURCE = "SELECT LeadSource, COUNT(Id) total FROM Lead WHERE CreatedDate = LAST_N_DAYS:90 GROUP BY LeadSource ORDER BY COUNT(Id) DESC LIMIT 12";

const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const optional = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const words = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 200) : null);

export function toCampaignRow(r: Record<string, unknown>) {
  return {
    id: String(r.Id),
    name: words(r.Name) ?? "Unnamed campaign",
    type: words(r.Type),
    status: words(r.Status),
    is_active: typeof r.IsActive === "boolean" ? r.IsActive : null,
    start_date: words(r.StartDate),
    end_date: words(r.EndDate),
    sent: number(r.NumberSent),
    people: number(r.NumberOfLeads) + number(r.NumberOfContacts),
    responses: number(r.NumberOfResponses),
    opportunities: number(r.NumberOfOpportunities),
    won: number(r.NumberOfWonOpportunities),
    amount_won: number(r.AmountWonOpportunities),
    budget: optional(r.BudgetedCost),
    cost: optional(r.ActualCost),
  };
}

const HOUR = 60 * 60 * 1000;

/** Brings in campaign totals, at most every six hours unless `force`. Returns null when there was nothing to do. */
export async function syncSalesforce(client: SupabaseClient, force = false): Promise<{ campaigns: number } | { error: string } | null> {
  const { data: connection } = await client
    .from("integration_connections").select("config").eq("id", "salesforce").eq("enabled", true).eq("status", "approved").maybeSingle();
  if (!connection) return null;
  const { data: last } = await client.from("salesforce_sync").select("attempted_at").maybeSingle();
  if (!force && last?.attempted_at && Date.now() - Date.parse(last.attempted_at) < 6 * HOUR) return null;

  const now = new Date().toISOString();
  const done = async (values: Record<string, unknown>) => {
    const { error } = await client.from("salesforce_sync").upsert({ id: true, attempted_at: now, ...values });
    if (error) console.error("[salesforce] could not record the sync", error.message);
  };
  const saved = ({ error }: { error: { message: string } | null }) => {
    if (error) throw new Error(error.message);
  };
  try {
    const config = { ...(connection.config as Config), ...(await getJsonSecret("integration:salesforce")) };
    const query = async (soql: string) => ((await salesforceRequest(config, `/query?q=${encodeURIComponent(soql)}`)) as Rows).records ?? [];

    // Salesforce refuses a whole query over one field the person may not see, so ask first.
    const shape = (await salesforceRequest(config, "/sobjects/Campaign/describe")) as { fields?: { name: string }[] };
    const visible = new Set((shape.fields ?? []).map((f) => f.name));
    const records = await query(`SELECT ${FIELDS.filter((f) => visible.has(f)).join(", ")} FROM Campaign ORDER BY LastModifiedDate DESC LIMIT ${MAX_CAMPAIGNS}`);
    const rows = records.map((r) => ({ ...toCampaignRow(r), synced_at: now }));
    if (rows.length) saved(await client.from("salesforce_campaigns").upsert(rows));
    // Gone from Salesforce, so gone here. Not when the list was cut short.
    if (rows.length < MAX_CAMPAIGNS) saved(await client.from("salesforce_campaigns").delete().lt("synced_at", now));

    // Same name in both places means the same campaign, unless a person has decided otherwise.
    const [{ data: ours }, { data: unlinked }] = await Promise.all([
      client.from("campaigns").select("id, name"),
      client.from("salesforce_campaigns").select("id, name").is("campaign_id", null).eq("link_manual", false),
    ]);
    const key = (name: string) => name.trim().toLowerCase();
    const byName = new Map((ours ?? []).map((c) => [key(c.name as string), c.id as string]));
    for (const c of unlinked ?? []) {
      const match = byName.get(key(c.name as string));
      if (match) saved(await client.from("salesforce_campaigns").update({ campaign_id: match }).eq("id", c.id).eq("link_manual", false));
    }

    // Some teams do not use leads, or do not share them; the campaigns still count.
    const leads = await query(LEADS_BY_SOURCE).catch(() => []);
    await done({ synced_at: now, error: null, lead_sources: leads.map((l) => ({ source: words(l.LeadSource) ?? "Not recorded", count: number(l.total) })) });
    return { campaigns: rows.length };
  } catch (error) {
    if (!(error instanceof PostError)) console.error("[salesforce] sync failed", error);
    const text = error instanceof PostError ? error.message : "Salesforce data could not be saved.";
    await done({ error: text });
    return { error: text };
  }
}

/** Removes what was brought in, when Salesforce is disconnected. */
export async function forgetSalesforceData() {
  const client = createAdminClient();
  if (!client) return;
  await Promise.all([client.from("salesforce_campaigns").delete().not("id", "is", null), client.from("salesforce_sync").delete().eq("id", true)]);
}

export type SalesforceCampaign = ReturnType<typeof toCampaignRow> & { campaign_id: string | null; campaigns: { name: string } | null };

/**
 * Salesforce totals for the AI. Only campaigns linked to one in the hub, under the hub's own name
 * for them, so nothing typed into Salesforce reaches a model.
 */
export function salesforceDigest(rows: SalesforceCampaign[]): string {
  const linked = rows.filter((r) => r.campaign_id && r.campaigns);
  if (!linked.length) return "";
  return `\n\nSalesforce totals for SAVI's campaigns (since each began, not only this period):\n${linked
    .map((r) => `- ${r.campaigns!.name}: ${r.sent} sent, ${r.people} people in the campaign, ${r.responses} responses, ${r.won} won opportunities worth $${r.amount_won}${r.cost === null ? "" : `, cost $${r.cost}`}`)
    .join("\n")}`;
}

export async function loadSalesforce(supabase: SupabaseClient, campaign?: string, limit = 200): Promise<SalesforceCampaign[]> {
  let query = supabase.from("salesforce_campaigns").select("*, campaigns(name)").order("start_date", { ascending: false, nullsFirst: false }).order("id").limit(limit);
  if (campaign) query = query.eq("campaign_id", campaign);
  const { data } = await query;
  return ((data ?? []) as unknown as SalesforceCampaign[]).map((r) => ({ ...r, sent: Number(r.sent), amount_won: Number(r.amount_won), cost: r.cost === null ? null : Number(r.cost) }));
}
