import { describe, expect, it } from "vitest";
import { parseDomains, resolveSettings } from "@/lib/settings";

describe("hub settings", () => {
  const empty = { hub_url: null, allowed_email_domains: [], ai_daily_request_limit: null, ai_daily_media_limit: null };

  it("use what an admin saved over the environment", () => {
    const s = resolveSettings(
      { hub_url: "https://hub.savivets.org", allowed_email_domains: ["savivets.org"], ai_daily_request_limit: 0, ai_daily_media_limit: 5, personal_ai_keys: true },
      { ALLOWED_EMAIL_DOMAINS: "other.org", AI_DAILY_REQUEST_LIMIT: "10" },
    );
    expect(s).toEqual({ hubUrl: "https://hub.savivets.org", allowedEmailDomains: ["savivets.org"], aiDailyRequestLimit: 0, aiDailyMediaLimit: 5, personalAiKeys: true });
  });

  it("fall back to the environment, then to the defaults", () => {
    expect(resolveSettings(empty, { ALLOWED_EMAIL_DOMAINS: " SAVIvets.org, ,x.org", AI_DAILY_MEDIA_LIMIT: "12" })).toEqual({
      hubUrl: null,
      allowedEmailDomains: ["savivets.org", "x.org"],
      aiDailyRequestLimit: 300,
      aiDailyMediaLimit: 12,
      personalAiKeys: false,
    });
    expect(resolveSettings(null, {}).aiDailyRequestLimit).toBe(300);
    expect(resolveSettings(null, { AI_DAILY_REQUEST_LIMIT: "lots" }).aiDailyRequestLimit).toBe(300);
  });

  it("read email domains as people type them", () => {
    expect(parseDomains("savivets.org, @Example.com; savivets.org\nmail.army.mil")).toEqual(["savivets.org", "example.com", "mail.army.mil"]);
    expect(parseDomains("")).toEqual([]);
    expect(parseDomains("savivets")).toBeNull();
    expect(parseDomains("https://savivets.org")).toBeNull();
  });
});
