import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => null }));

const { approvalsRequired, can, reviewOutgoingText, toolAllowed } = await import("@/lib/policy");

const advisor = { id: "a", role: "advisor" as const };
const manager = { id: "m", role: "manager" as const };
const board = { id: "b", role: "board" as const };
const admin = { id: "x", role: "admin" as const };

describe("who may do what", () => {
  it("lets only approvers approve", () => {
    expect(can(advisor, "content.approve")).toBe(false);
    expect(can(manager, "content.approve")).toBe(true);
    expect(can(board, "content.approve")).toBe(true);
    expect(can(admin, "content.approve")).toBe(true);
  });

  it("keeps people management with admins", () => {
    expect(can(manager, "users.manage")).toBe(false);
    expect(can(admin, "users.manage")).toBe(true);
  });

  it("lets owners and admins edit an agent", () => {
    expect(can(advisor, "agent.edit", { ownerId: "a" })).toBe(true);
    expect(can(advisor, "agent.edit", { ownerId: "someone" })).toBe(false);
    expect(can(admin, "agent.edit", { ownerId: "someone" })).toBe(true);
  });
});

describe("tools that publish as SAVI", () => {
  const publishing = { name: "send_to_webhook", label: "Send", sideEffect: true, publishes: true };
  const creating = { name: "salesforce_create_record", label: "Create", sideEffect: true, publishes: false };
  const reading = { name: "search_knowledge_base", label: "Search", sideEffect: false };

  it("are never offered to advisors, so the approval gate cannot be skipped", () => {
    expect(toolAllowed(advisor, publishing)).toBe(false);
    expect(toolAllowed(manager, publishing)).toBe(true);
    expect(toolAllowed(advisor, creating)).toBe(true);
  });

  it("need an approver if an advisor's run calls one anyway", () => {
    expect(approvalsRequired({ actor: advisor, tool: publishing, args: {} })).toEqual([
      expect.objectContaining({ by: "manager" }),
    ]);
  });

  it("ask the person themselves for other actions, and nothing for reads", () => {
    expect(approvalsRequired({ actor: manager, tool: publishing, args: {} })).toEqual([
      expect.objectContaining({ by: "self" }),
    ]);
    expect(approvalsRequired({ actor: advisor, tool: creating, args: {} })).toEqual([
      expect.objectContaining({ by: "self" }),
    ]);
    expect(approvalsRequired({ actor: advisor, tool: reading, args: {} })).toEqual([]);
  });
});

describe("personal details sent to the AI", () => {
  const blocked = (text: string) => reviewOutgoingText(text, advisor).blocked;

  it.each([
    "His SSN is 123-45-6789",
    "ssn: 123456789",
    "Social Security number 123 45 6789",
    "VA file number C12345678",
    "claim number: 123456789",
    "DOB 04/12/1975",
    "date of birth: March 4, 1980",
    "DoD ID 1234567890",
  ])("blocks %s", (text) => {
    expect(blocked(text)).toMatch(/must not be sent/);
  });

  it.each([
    "Join us for PTSD Awareness Month on June 27",
    "Call 949-555-0100 for help with your benefits",
    "Over 1,200 Veterans served since 2019",
    "Order number 2024-11-15",
    "The event is on 11/11/2026 at 10am",
    "Read more at savivets.org/events/123456789",
  ])("allows %s", (text) => {
    expect(blocked(text)).toBeNull();
  });

  it("warns about health details together with contact details", () => {
    const review = reviewOutgoingText("John was diagnosed last year, email john@example.com", advisor);
    expect(review.blocked).toBeNull();
    expect(review.warnings).toHaveLength(1);
  });
});
