import { beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for Supabase, so the real server actions run without a database.
const h = vi.hoisted(() => ({
  user: { id: "u1", email: "admin@test.dev", app_metadata: {} as Record<string, unknown> } as {
    id: string; email: string; app_metadata: Record<string, unknown>;
  } | null,
  profile: { id: "u1", email: "admin@test.dev", role: "admin", active: true } as Record<string, unknown>,
  found: null as Record<string, unknown> | null,
  tokenHash: "",
  createUser: vi.fn(),
  updateUserById: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock("react", async (original) => ({ ...(await original<object>()), cache: (fn: unknown) => fn }));
vi.mock("next/server", () => ({
  after: () => {},
  NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ insert: async () => ({ error: null }) }),
    auth: { admin: { createUser: h.createUser, updateUserById: h.updateUserById } },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user } }), updateUser: h.updateUser, signOut: async () => {} },
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, value: string) => ({
          maybeSingle: async () => ({ data: table === "profiles" && column === "id" && value === h.user?.id ? h.profile : h.found }),
        }),
      }),
      upsert: async () => ({ error: null }),
      update: (row: { token_hash: string }) => {
        h.tokenHash = row.token_hash;
        return { eq: () => ({ is: () => ({ select: async () => ({ data: [{}], error: null }) }) }) };
      },
    }),
  }),
}));

const { mustChangePassword, newTemporaryPassword } = await import("@/lib/temp-password");
const { requireProfile } = await import("@/lib/auth");
const { requireApiUser } = await import("@/lib/api-auth");
const { handleAgentRequest } = await import("@/lib/agent-request");
const { createAccount, resetToTemporaryPassword } = await import("@/app/(app)/user-actions");
const { setNewPassword } = await import("@/app/login/actions");
const { createHash } = await import("node:crypto");

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { id: "u1", email: "admin@test.dev", app_metadata: {} };
  h.profile = { id: "u1", email: "admin@test.dev", role: "admin", active: true };
  h.found = null;
  for (const call of [h.createUser, h.updateUserById, h.updateUser]) call.mockResolvedValue({ data: {}, error: null });
});

describe("temporary passwords", () => {
  it("are readable and different every time", () => {
    const made = new Set(Array.from({ length: 200 }, newTemporaryPassword));
    expect(made.size).toBe(200);
    for (const password of made) expect(password).toMatch(/^Savi(-[A-HJKMNP-Z2-9]{4}){3}$/);
  });

  it("are marked only by the server's own data, not what the person can edit", () => {
    expect(mustChangePassword({ app_metadata: { must_change_password: true } })).toBe(true);
    expect(mustChangePassword({ app_metadata: { must_change_password: false } })).toBe(false);
    expect(mustChangePassword({})).toBe(false);
  });
});

describe("someone still on a temporary password", () => {
  beforeEach(() => {
    h.user!.app_metadata = { must_change_password: true };
  });

  it("is sent to choose their own from every page and action", async () => {
    await expect(requireProfile()).rejects.toThrow("REDIRECT /reset-password");
  });

  it("is refused by the API and the assistant", async () => {
    expect((await requireApiUser()).error?.status).toBe(403);
    const request = new Request("http://localhost/api/chat", { method: "POST", body: "{}" });
    expect((await handleAgentRequest(request, null)).status).toBe(403);
  });

  it("gets in once they have chosen one", async () => {
    await expect(setNewPassword(form({ password: "my-own-password" }))).rejects.toThrow(/REDIRECT \/$/);
    expect(h.updateUserById).toHaveBeenCalledWith("u1", { app_metadata: { must_change_password: false } });
  });

  it("cannot keep the temporary one", async () => {
    h.updateUser.mockResolvedValue({ data: {}, error: { code: "same_password", message: "same" } });
    await expect(setNewPassword(form({ password: "Savi-AAAA-BBBB-CCCC" }))).rejects.toThrow("REDIRECT /reset-password?error=");
    expect(h.updateUserById).not.toHaveBeenCalled();
  });
});

describe("an admin", () => {
  it("creates an account through a one-off invitation", async () => {
    const result = await createAccount({}, form({ email: "Board@Example.org", role: "board", full_name: "Pat" }));
    expect(result).toMatchObject({ email: "board@example.org", password: expect.stringMatching(/^Savi-/) });
    const made = h.createUser.mock.calls[0][0];
    expect(made).toMatchObject({ email: "board@example.org", password: result.password, email_confirm: true, app_metadata: { must_change_password: true } });
    // The database compares this token with the stored hash before it allows the account.
    expect(createHash("sha256").update(made.user_metadata.invite_token).digest("hex")).toBe(h.tokenHash);
  });

  it("does not touch an existing account when creating", async () => {
    h.found = { id: "u2" };
    expect((await createAccount({}, form({ email: "b@example.org", role: "board" }))).error).toMatch(/already has an account/);
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it("resets someone else's password", async () => {
    h.found = { email: "b@example.org" };
    const result = await resetToTemporaryPassword({}, form({ id: "u2" }));
    expect(h.updateUserById).toHaveBeenCalledWith("u2", { password: result.password, app_metadata: { must_change_password: true } });
  });
});

it("not even an admin can reset the supreme admin's password", async () => {
  h.found = { email: "top@example.org", supreme: true };
  expect((await resetToTemporaryPassword({}, form({ id: "u2" }))).error).toMatch(/supreme admin/);
  expect(h.updateUserById).not.toHaveBeenCalled();
});

it("nobody but an admin can create accounts or reset passwords", async () => {
  h.profile.role = "board";
  expect((await createAccount({}, form({ email: "b@example.org", role: "admin" }))).error).toMatch(/Only admins/);
  expect((await resetToTemporaryPassword({}, form({ id: "u2" }))).error).toMatch(/Only admins/);
  expect(h.createUser).not.toHaveBeenCalled();
  expect(h.updateUserById).not.toHaveBeenCalled();
});
