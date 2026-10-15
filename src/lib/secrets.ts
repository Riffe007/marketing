import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Credentials entered in the hub's screens, stored encrypted in Supabase Vault.
 * Callers must check the person's permission first: these functions run with
 * the server's service role. Never send a value read here to the browser.
 *
 * Names: "provider:<id>" (AI provider key), "integration:<id>" (JSON of an
 * integration's secret fields), "api:<id>" (custom API credential).
 */

export const SECRETS_SETUP_MESSAGE =
  "Saving keys in the hub needs SUPABASE_SERVICE_ROLE_KEY to be set on the server.";

export function secretsAvailable() {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.NEXT_PUBLIC_SUPABASE_URL);
}

function admin() {
  const client = createAdminClient();
  if (!client) throw new Error(SECRETS_SETUP_MESSAGE);
  return client;
}

export async function setSecret(name: string, value: string) {
  const { error } = await admin().rpc("hub_set_secret", { secret_name: name, secret_value: value });
  if (error) throw new Error(`Could not save the key: ${error.message}`);
}

/** Returns null when nothing is saved, or when secret storage is not set up. */
export async function getSecret(name: string): Promise<string | null> {
  if (!secretsAvailable()) return null;
  const { data, error } = await admin().rpc("hub_get_secret", { secret_name: name });
  if (error) throw new Error(`Could not read a saved key: ${error.message}`);
  return (data as string | null) ?? null;
}

export async function deleteSecret(name: string) {
  if (!secretsAvailable()) return;
  await admin().rpc("hub_delete_secret", { secret_name: name });
}

/** Which secrets exist under a prefix, without revealing their values. */
export async function savedSecretNames(prefix: string): Promise<Set<string>> {
  if (!secretsAvailable()) return new Set();
  const { data } = await admin().rpc("hub_secret_names", { prefix });
  return new Set((data as string[] | null) ?? []);
}

export async function getJsonSecret(name: string): Promise<Record<string, string>> {
  const raw = await getSecret(name);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
