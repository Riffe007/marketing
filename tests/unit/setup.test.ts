import { describe, expect, it, vi } from "vitest";
import { INTEGRATIONS } from "@/lib/integrations";
import { setupGuides } from "@/lib/setup-guide";

vi.mock("@/lib/secrets", () => ({ getSecret: async () => null, getJsonSecret: async () => ({}) }));
const { loadReminders, reminderFor } = await import("@/lib/reminders");

const DAY = 24 * 60 * 60 * 1000;

describe("setup guide", () => {
  const guides = setupGuides("https://hub.test/api/social/callback");
  it("covers every connection except the developer's webhook", () => {
    const ids = guides.map((g) => g.id);
    for (const { id } of INTEGRATIONS.filter((i) => i.id !== "webhook")) expect(ids).toContain(id);
  });
  it("gives the return address wherever someone signs in", () => {
    for (const { id } of INTEGRATIONS.filter((i) => i.signIn)) {
      const copies = guides.find((g) => g.id === id)!.steps.flatMap((s) => s.copy ?? []);
      expect(copies.map((c) => c.value)).toContain("https://hub.test/api/social/callback");
    }
  });
});

describe("reminders", () => {
  it("speaks up two weeks before, and after", () => {
    expect(reminderFor("It", "Fix it.", 20 * DAY, 0)).toBeNull();
    expect(reminderFor("It", "Fix it.", 10 * DAY, 0)).toBe("It ends in 10 days. Fix it.");
    expect(reminderFor("It", "Fix it.", DAY, 0)).toBe("It ends tomorrow. Fix it.");
    expect(reminderFor("It", "Fix it.", 0, DAY)).toBe("It has ended. Fix it.");
  });
  it("knows a Mailchimp key lasts a year", async () => {
    const saved = Date.parse("2026-12-28T00:00:00Z");
    const query = { select: () => query, eq: () => query, then: (done: (r: unknown) => unknown) => Promise.resolve({ data: [{ id: "mailchimp", config: { key_saved_at: new Date(saved).toISOString() } }] }).then(done) };
    const client = { from: () => query } as never;
    expect(await loadReminders(client, saved + 300 * DAY)).toEqual([]);
    expect((await loadReminders(client, saved + 360 * DAY))[0].text).toMatch(/Mailchimp key ends in 5 days/);
  });
});
