import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/secrets", () => ({
  getJsonSecret: async (name: string) => ({ api_key: name === "integration:mailchimp" ? "abc-us21" : "re_1" }),
}));
const { readPeople } = await import("@/lib/newsletters/contacts");
const { renderNewsletter, splitSubject } = await import("@/lib/newsletters/render");
const { readEvent, signedByResend } = await import("@/lib/newsletters/tracking");
const { importMailchimpOptOuts, sendWithMailchimp, toResults } = await import("@/lib/newsletters/mailchimp");
const { sendNewsletters } = await import("@/lib/newsletters/send");

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("reading people", () => {
  it("reads a spreadsheet with headings in any order", () => {
    expect(readPeople("Last Name,Email Address,Phone,First Name\nLee, SAM@x.org ,555,Sam\nBad,nope,1,No").people).toEqual([{ email: "sam@x.org", first_name: "Sam", last_name: "Lee" }]);
    expect(readPeople("Email\nnope\na@x.org").rejected).toBe(1);
  });
  it("reads pasted addresses and drops repeats", () => {
    const { people, rejected } = readPeople('a@x.org\nSam Lee <sam@x.org>\nJo,Day,jo@x.org\nA@x.org\nb@x.org; c@x.org\nnobody');
    expect(people.map((p) => p.email)).toEqual(["a@x.org", "sam@x.org", "jo@x.org", "b@x.org", "c@x.org"]);
    expect(people[1]).toMatchObject({ first_name: "Sam", last_name: "Lee" });
    expect(people[2]).toMatchObject({ first_name: "Jo", last_name: "Day" });
    expect(rejected).toBe(1);
  });
});

describe("rendering", () => {
  const base = { firstName: "Sam", reason: "Why", address: "1 Main St", unsubscribeUrl: "https://hub.test/u/1" };
  it("finds the subject", () => {
    expect(splitSubject({ channel: "email", title: "T", body: "Subject: Hello\n\nHi" })).toEqual({ subject: "Hello", body: "Hi" });
    expect(splitSubject({ channel: "newsletter", title: "T", body: "# News\n\nHi" })).toEqual({ subject: "News", body: "# News\n\nHi" });
    expect(splitSubject({ channel: "email", title: "T", body: "Hi there" }).subject).toBe("T");
  });
  it("makes links and lists, greets by name, and never lets markup through", () => {
    const { html, text } = renderNewsletter({ ...base, firstName: "<b>Sam", piece: { channel: "email", title: "T", body: "Hi {first_name},\n\n<script>x</script>\n\n- **One**\n- [Join](https://x.org/a?b=1&c=2)\n\nSee https://x.org." } });
    expect(html).toContain("Hi &lt;b&gt;Sam,");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<strong>One</strong>");
    expect(html).toContain('<a href="https://x.org/a?b=1&amp;c=2"');
    expect(html).toContain('href="https://x.org"');
    expect(html).toContain("1 Main St");
    expect(html).toContain('href="https://hub.test/u/1"');
    expect(text).toContain("Join: https://x.org/a?b=1&c=2");
    expect(text).toContain("Unsubscribe: https://hub.test/u/1");
  });
});

describe("delivery reports", () => {
  const secret = `whsec_${Buffer.from("key").toString("base64")}`;
  const now = 1_800_000_000_000;
  const signed = (body: string, time = now / 1000) =>
    new Headers({ "svix-id": "m", "svix-timestamp": String(time), "svix-signature": `v1,${createHmac("sha256", "key").update(`m.${time}.${body}`).digest("base64")}` });
  it("accepts only fresh reports signed by Resend", () => {
    expect(signedByResend(secret, signed("{}"), "{}", now)).toBe(true);
    expect(signedByResend(secret, signed("{}"), '{"a":1}', now)).toBe(false);
    expect(signedByResend(secret, signed("{}", now / 1000 - 600), "{}", now)).toBe(false);
    expect(signedByResend(secret, new Headers(), "{}", now)).toBe(false);
  });
  it("keeps an address that bounced only for now", () => {
    const report = (type: string, bounce?: string) => JSON.stringify({ type, created_at: "2026-12-28T00:00:00Z", data: { tags: { recipient: "00000000-0000-0000-0000-000000000001" }, bounce: { type: bounce } } });
    expect(readEvent(report("email.bounced", "Permanent"))?.event).toBe("bounced");
    expect(readEvent(report("email.bounced", "Temporary"))).toBeNull();
    expect(readEvent(report("email.sent"))).toBeNull();
    expect(readEvent("nonsense")).toBeNull();
  });
});

type Write = { table: string; op: string; values: Record<string, unknown> };
/** A database that answers reads from `rows` and remembers every write. */
function db(rows: Record<string, unknown>, rpcs: Record<string, unknown[]> = {}) {
  const writes: Write[] = [];
  const client = {
    rpc: async (name: string) => ({ data: rpcs[name]?.shift() ?? [], error: null }),
    from(table: string) {
      const answer = { data: rows[table] ?? null, error: null };
      const query: Record<string, unknown> = { then: (done: (r: unknown) => unknown) => Promise.resolve(answer).then(done) };
      for (const step of ["select", "eq", "is", "not", "lte", "in", "match", "order", "limit"]) query[step] = () => query;
      for (const step of ["single", "maybeSingle"]) query[step] = async () => ({ data: Array.isArray(answer.data) ? answer.data[0] : answer.data, error: null });
      for (const op of ["insert", "update", "upsert"]) {
        query[op] = (values: Record<string, unknown>) => {
          writes.push({ table, op, values });
          return query;
        };
      }
      return query;
    },
  };
  return { client: client as unknown as SupabaseClient, writes };
}

const piece = { id: "p1", channel: "email", title: "T", body: "Subject: Hi\n\nHello", media_id: null, publish_attempts: 1, send_started_at: "x", mailing_lists: { provider: "hub", name: "News", external_id: null } };
const person = (id: string, status = "subscribed") => ({ id, contacts: { email: `${id}@x.org`, first_name: null, status, token: `t-${id}` } });
const batch = { content_item_id: "p1", number: 1, attempts: 1, generation: 1, asked_at: null };
const connection = { config: { from: "SAVI <a@x.org>", postal_address: "1 Main St" } };
const states = (writes: Write[], table: string) => writes.filter((w) => w.table === table).map((w) => w.values);

describe("sending from the hub", () => {
  const setup = (over: Partial<Record<"batch" | "people", unknown>> = {}, config: unknown = connection) =>
    db(
      { content_items: [piece], integration_connections: config, newsletter_recipients: over.people ?? [person("a"), person("b", "unsubscribed")] },
      { claim_newsletter_batch: [[{ ...batch, ...(over.batch as object) }]], newsletter_progress: [[{ recipients: 2, waiting: 0, sent: 1, skipped: 1, failed: 0 }]] },
    );

  it("leaves out people who opted out, and gives everyone their own unsubscribe link", async () => {
    fetchMock.mockResolvedValueOnce(reply({ data: [] }));
    const { client, writes } = setup();
    expect(await sendNewsletters(client)).toMatchObject({ due: 1, sent: 1, failed: 0 });
    const [url, init] = fetchMock.mock.calls[0];
    const emails = JSON.parse(init.body);
    expect(url).toBe("https://api.resend.com/emails/batch");
    expect(init.headers["Idempotency-Key"]).toBe("newsletter/p1/1/1");
    expect(emails.map((e: { to: string[] }) => e.to[0])).toEqual(["a@x.org"]);
    expect(emails[0].headers["List-Unsubscribe"]).toContain("/u/t-a?r=a");
    expect(states(writes, "newsletter_recipients")).toEqual([{ state: "skipped" }, { state: "sent" }]);
    expect(states(writes, "content_items").at(-1)).toMatchObject({ status: "posted", publish_result: "Sent to 1 person (1 had unsubscribed)." });
  });

  it("repeats an unanswered batch exactly, with the same key", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    const first = setup();
    await sendNewsletters(first.client);
    expect(states(first.writes, "newsletter_batches").at(-1)).toEqual({ error: "Resend could not be reached." });
    fetchMock.mockResolvedValueOnce(reply({ data: [] }));
    const again = setup({ batch: { attempts: 2, asked_at: new Date().toISOString() } });
    await sendNewsletters(again.client);
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe("newsletter/p1/1/1");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toHaveLength(2);
  });

  it("does not ask again once Resend may have forgotten the first request", async () => {
    const { client, writes } = setup({ batch: { asked_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() } });
    await sendNewsletters(client);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(states(writes, "newsletter_batches")[0]).toMatchObject({ state: "failed" });
  });

  it("waits when the quota is used up, and stops when Resend refuses", async () => {
    fetchMock.mockResolvedValueOnce(reply({ name: "daily_quota_exceeded", message: "Daily quota" }, 429));
    const paused = await sendNewsletters(setup().client);
    expect(paused).toMatchObject({ gaveUp: 0, failed: 0 });
    expect(paused.reason).toMatch(/Daily quota.*will follow/);
    fetchMock.mockResolvedValueOnce(reply({ message: "The domain is not verified" }, 403));
    const refused = setup();
    expect(await sendNewsletters(refused.client)).toMatchObject({ gaveUp: 1 });
    expect(states(refused.writes, "newsletter_batches")).toContainEqual({ error: "Resend: The domain is not verified", asked_at: null, generation: 2 });
  });

  it("sends nothing without a postal address", async () => {
    const summary = await sendNewsletters(setup({}, { config: { from: "a@x.org" } }).client);
    expect(summary.reason).toMatch(/mailing address/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("sending with Mailchimp", () => {
  const audience = { campaign_defaults: { from_name: "SAVI", from_email: "a@x.org" } };
  const calls = () => fetchMock.mock.calls.map(([url, init]) => `${init.method} ${String(url).split("/3.0/")[1].split("?")[0]}`);

  it("makes the campaign, remembers it, then sends it", async () => {
    fetchMock.mockResolvedValueOnce(reply(audience)).mockResolvedValueOnce(reply({ id: "c1" })).mockResolvedValueOnce(reply({})).mockResolvedValueOnce(reply(null, 204));
    const { client, writes } = db({ social_posts: null });
    await sendWithMailchimp(client, "abc-us21", piece, "aud", null);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/^https:\/\/us21\.api\.mailchimp\.com\/3\.0\//);
    expect(calls()).toEqual(["GET lists/aud", "POST campaigns", "PUT campaigns/c1/content", "POST campaigns/c1/actions/send"]);
    expect(writes[0].values).toMatchObject({ platform: "mailchimp", external_id: "c1" });
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).html).toContain('href="*|UNSUB|*"');
  });

  it("never sends a campaign that has already gone", async () => {
    fetchMock.mockResolvedValueOnce(reply({ status: "sent" }));
    await sendWithMailchimp(db({ social_posts: { external_id: "c1" } }).client, "abc-us21", piece, "aud", null);
    expect(calls()).toEqual(["GET campaigns/c1"]);
  });

  it("asks Mailchimp what happened when sending gave no answer", async () => {
    const upTo = () => fetchMock.mockResolvedValueOnce(reply(audience)).mockResolvedValueOnce(reply({ id: "c1" })).mockResolvedValueOnce(reply({})).mockRejectedValueOnce(new Error("timeout"));
    upTo().mockResolvedValueOnce(reply({ status: "sending" }));
    await expect(sendWithMailchimp(db({}).client, "abc-us21", piece, "aud", null)).resolves.toMatch(/Mailchimp/);
    upTo().mockResolvedValueOnce(reply({ status: "save" }));
    await expect(sendWithMailchimp(db({}).client, "abc-us21", piece, "aud", null)).rejects.toThrow(/could not be reached/);
  });

  it("brings over everyone who opted out, page by page", async () => {
    const people = (n: number) => reply({ members: Array.from({ length: n }, (_, i) => ({ email_address: `p${i}@x.org` })) });
    fetchMock.mockResolvedValueOnce(reply({ lists: [{ id: "aud" }] })).mockResolvedValueOnce(people(1000)).mockResolvedValueOnce(people(2)).mockResolvedValueOnce(people(1));
    const rpc = vi.fn(async (_name: string, args: { emails: string[] }) => ({ data: args.emails.length, error: null }));
    expect(await importMailchimpOptOuts({ rpc } as unknown as SupabaseClient)).toBe(1003);
    expect(rpc.mock.calls.map(([, args]) => (args as unknown as { wanted: string }).wanted)).toEqual(["unsubscribed", "unsubscribed", "bounced"]);
    expect(String(fetchMock.mock.calls[2][0])).toContain("offset=1000");
  });

  it("counts people, not repeats", () => {
    expect(toResults({ emails_sent: 100, unsubscribed: 2, bounces: { hard_bounces: 3, soft_bounces: 1 }, opens: { opens_total: 90, unique_opens: 40 }, clicks: { unique_subscriber_clicks: 7 } })).toEqual({ delivered: 96, opens: 40, clicks: 7, unsubscribes: 2 });
  });
});
