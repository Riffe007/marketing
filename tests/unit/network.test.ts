import { afterEach, describe, expect, it, vi } from "vitest";
import { assertPublicUrl, isPrivateAddress } from "@/lib/safe-fetch";

describe("addresses the server may fetch", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1"])(
    "refuses %s",
    (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );

  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])("allows %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  it.each(["http://example.com", "https://user:pw@example.com", "https://localhost/x", "https://127.0.0.1/", "https://[::1]/", "https://intranet/", "https://db.internal/"])(
    "rejects %s before fetching",
    (url) => expect(() => assertPublicUrl(url)).toThrow(),
  );

  it("accepts a normal https address", () => {
    expect(assertPublicUrl("https://hooks.zapier.com/hooks/catch/1/abc").hostname).toBe("hooks.zapier.com");
  });
});

describe("the scheduler's secret", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is required, and compared exactly", async () => {
    const { fromScheduler } = await import("@/lib/cron");
    const call = (auth?: string) => new Request("https://hub/api/cron/publish", { headers: auth ? { authorization: auth } : {} });
    // No database here, so only the environment's secret can match.
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    vi.stubEnv("CRON_SECRET", "");
    expect(await fromScheduler(call("Bearer "))).toBe(false);

    vi.stubEnv("CRON_SECRET", "s3cret-value");
    expect(await fromScheduler(call("Bearer s3cret-value"))).toBe(true);
    expect(await fromScheduler(call("Bearer s3cret-valuX"))).toBe(false);
    expect(await fromScheduler(call())).toBe(false);
  });
});
