/** What a signed-in account lets the hub post to. Kept encrypted; never sent to the browser. */
export type SocialAccount = {
  token: string;
  /** The Page or organization that posts. */
  accountId: string;
  accountName: string;
  /** The Instagram account linked to the Facebook Page, if there is one. */
  instagramId?: string;
  instagramName?: string;
  /** When the sign-in stops working (ms since epoch); absent when it does not expire. */
  expiresAt?: number;
  /** Salesforce only: where the organization lives. Salesforce and X: what renews the short-lived token. */
  instanceUrl?: string;
  refreshToken?: string;
  /** LinkedIn only: the version of its API to use. */
  apiVersion?: string;
};

export type SocialPlatform = "facebook" | "instagram" | "linkedin" | "x";

export type OutgoingPost = {
  text: string;
  /** Gives the picture in the form a platform needs; null when the piece has none. */
  image: { url: () => Promise<string>; jpegUrl: () => Promise<string>; bytes: () => Promise<ArrayBuffer> } | null;
};

export type SocialResults = { impressions?: number; clicks?: number; engagements?: number };

/** `final` means trying again would not help, or could post the same piece twice. */
export class PostError extends Error {
  constructor(
    message: string,
    readonly final = false,
    /** The platform's own status code, when it answered. */
    readonly status?: number,
  ) {
    super(message);
  }
}

type Reply = { data: Record<string, unknown>; headers: Headers };

const errorText = (data: unknown, status: number) => {
  const d = data as { error?: { message?: string } | string; error_description?: string; message?: string; detail?: string; errors?: { message?: string; detail?: string }[] } | null;
  const nested = typeof d?.error === "object" ? d.error?.message : undefined;
  return (nested ?? d?.error_description ?? d?.message ?? d?.detail ?? d?.errors?.[0]?.message ?? d?.errors?.[0]?.detail ?? `error ${status}`).slice(0, 300);
};

/**
 * One call to a platform. With `publishes`, no clear answer (a timeout or the platform's own
 * failure) means the post may already be out, so it is never retried automatically.
 */
export async function call(name: string, url: string, init: RequestInit, publishes = false): Promise<Reply> {
  const unsure = `${name} did not confirm this post. Check the page before scheduling it again, because it may already be out.`;
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw publishes ? new PostError(unsure, true) : new PostError(`${name} could not be reached.`);
  }
  const text = await res.text().catch(() => "");
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    // Not JSON; the status decides.
  }
  if (!res.ok) {
    if (publishes && res.status >= 500) throw new PostError(unsure, true);
    throw new PostError(`${name}: ${errorText(data, res.status)}`, false, res.status);
  }
  return { data, headers: res.headers };
}

/** The account someone asked for by name or ID, or the only one there is. */
export function chooseAccount<T extends { id: string; name: string }>(found: T[], wanted: string | undefined, kind: string): T {
  if (!found.length) throw new PostError(`This sign-in does not manage any ${kind}. Sign in as someone who is an admin of it, and allow every permission asked for.`);
  const want = wanted?.trim().toLowerCase();
  if (want) {
    const match = found.find((a) => a.id === want || a.name.toLowerCase() === want);
    if (match) return match;
  } else if (found.length === 1) return found[0];
  throw new PostError(`Enter which ${kind} to use, save, then sign in again. This sign-in manages: ${found.map((a) => `${a.name} (${a.id})`).join(", ")}.`);
}

/** Writers leave themselves a picture suggestion at the end of an Instagram caption; it is not for the public. */
export const publicText = (body: string) => body.replace(/\n+\s*Image idea:[^\n]*\s*$/i, "").trim();
