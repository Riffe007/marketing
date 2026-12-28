import "server-only";
import { getSecret, setSecret } from "@/lib/secrets";
import type { SocialAccount } from "./types";

export const accountKey = (id: string) => `social:${id}`;

export async function readJsonSecret<T>(name: string): Promise<T | null> {
  const raw = await getSecret(name);
  try {
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export const socialAccount = (id: string) => readJsonSecret<SocialAccount>(accountKey(id));
export const saveSocialAccount = (id: string, account: SocialAccount) => setSecret(accountKey(id), JSON.stringify(account));
