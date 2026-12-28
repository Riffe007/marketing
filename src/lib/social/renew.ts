import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { saveSocialAccount, socialAccount } from "./store";
import { PostError, type SocialAccount } from "./types";

/**
 * A new access token for a sign-in whose token `stale` has run out. A refresh token may work only
 * once, and using it twice can end the sign-in, so one request renews at a time and the others
 * pick up what it saved.
 */
export async function renewAccount(
  id: string,
  stale: string,
  ended: string,
  exchange: (account: SocialAccount & { refreshToken: string }) => Promise<{ access: string; refresh?: string }>,
): Promise<SocialAccount> {
  const db = createAdminClient();
  if (!db) throw new PostError("Server is not configured.");
  const lock = `${id}-refresh`;
  for (let i = 0; i < 20; i++) {
    const { data: mine, error } = await db.rpc("take_hub_lock", { lock_name: lock, seconds: 60 });
    if (error) throw new Error(error.message);
    if (mine) {
      try {
        const account = await socialAccount(id);
        if (!account?.refreshToken) throw new PostError(ended, true);
        if (account.token !== stale) return account;
        const got = await exchange({ ...account, refreshToken: account.refreshToken });
        const next = { ...account, token: got.access, refreshToken: got.refresh ?? account.refreshToken };
        await saveSocialAccount(id, next);
        return next;
      } finally {
        await db.from("hub_locks").delete().eq("name", lock);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    const account = await socialAccount(id);
    if (account && account.token !== stale) return account;
  }
  throw new PostError("The connection is busy. Try again in a minute.");
}
