import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MEDIA_BUCKET } from "@/lib/media";
import { hubOrigin } from "@/lib/origin";
import * as google from "@/lib/google";
import * as salesforce from "@/lib/salesforce";
import { deleteSecret, setSecret } from "@/lib/secrets";
import * as linkedin from "./linkedin";
import * as meta from "./meta";
import * as x from "./x";
import { accountKey, readJsonSecret, saveSocialAccount, socialAccount } from "./store";
import { PostError, publicText, type OutgoingPost, type SocialAccount, type SocialPlatform, type SocialResults } from "./types";

/** The integrations a person signs in to. Their app's ID and secret are ordinary integration fields. */
type Connection = {
  authorizeUrl: (config: Record<string, string>, redirectUri: string, state: string, verifier: string) => string;
  finishSignIn: (config: Record<string, string>, code: string, redirectUri: string, verifier: string) => Promise<SocialAccount>;
  check: (account: SocialAccount) => Promise<string>;
};
export type SocialConnection = "meta" | "linkedin" | "x" | "salesforce" | "google";
export const SOCIAL_CONNECTIONS: Record<SocialConnection, Connection> = { meta, linkedin, x, salesforce, google };
export const isSocial = (id: string): id is SocialConnection => Object.hasOwn(SOCIAL_CONNECTIONS, id);

export const socialCallbackUrl = () => `${hubOrigin()}/api/social/callback`;

const stateKey = (id: SocialConnection) => `social-state:${id}`;
export { saveSocialAccount, socialAccount };

export const forgetSocialAccount = (id: SocialConnection) => Promise.all([deleteSecret(accountKey(id)), deleteSecret(stateKey(id))]);
export const expired = (account: SocialAccount) => account.expiresAt !== undefined && account.expiresAt < Date.now();

/**
 * A one-time code tying the sign-in to the admin who started it, good for ten minutes. The
 * verifier stays here and proves to the platform that the same hub finishes it (PKCE).
 */
export async function startState(id: SocialConnection, userId: string) {
  const state = `${id}.${randomBytes(24).toString("base64url")}`;
  const verifier = randomBytes(48).toString("base64url");
  await setSecret(stateKey(id), JSON.stringify({ state, verifier, userId, until: Date.now() + 10 * 60_000 }));
  return { state, verifier };
}

/** The verifier, if this is the sign-in that person started; otherwise null. Works once. */
export async function takeState(id: SocialConnection, given: string, userId: string): Promise<string | null> {
  const saved = await readJsonSecret<{ state: string; verifier: string; userId: string; until: number }>(stateKey(id));
  await deleteSecret(stateKey(id));
  const valid =
    saved && saved.userId === userId && saved.until > Date.now() && saved.state.length === given.length &&
    timingSafeEqual(Buffer.from(saved.state), Buffer.from(given));
  return valid ? saved.verifier : null;
}

type Route = { platform: SocialPlatform; account: SocialAccount };

/** Which channels can be posted to directly right now. An expired sign-in stays listed, so its pieces fail with the reason. */
export async function socialRoutes(connectedIds: string[]): Promise<Map<string, Route>> {
  const routes = new Map<string, Route>();
  const [m, l, xAccount] = await Promise.all([
    connectedIds.includes("meta") ? socialAccount("meta") : null,
    connectedIds.includes("linkedin") ? socialAccount("linkedin") : null,
    connectedIds.includes("x") ? socialAccount("x") : null,
  ]);
  if (m) routes.set("facebook", { platform: "facebook", account: m });
  if (m?.instagramId) routes.set("instagram", { platform: "instagram", account: m });
  if (l) routes.set("linkedin", { platform: "linkedin", account: l });
  if (xAccount) routes.set("x", { platform: "x", account: xAccount });
  return routes;
}

const POST = { facebook: meta.postToFacebook, instagram: meta.postToInstagram, linkedin: linkedin.postToLinkedIn, x: x.postToX };
const RESULTS = { facebook: meta.facebookResults, instagram: meta.instagramResults, linkedin: linkedin.linkedInResults, x: x.xResults };
const NAMES: Record<SocialPlatform, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", x: "X" };

/** Posts one approved piece and returns the platform's ID for it. */
export async function postDirect(client: SupabaseClient, route: Route, item: { body: string; media_id: string | null }) {
  if (expired(route.account)) {
    throw new PostError(`The ${NAMES[route.platform]} sign-in has expired. An admin can sign in again under Integrations, then reschedule this.`, true);
  }
  const text = publicText(item.body);
  if (!text) throw new PostError("There is no text to post.", true);
  return { id: await POST[route.platform](route.account, { text, image: await imageFor(client, item.media_id) }), name: NAMES[route.platform] };
}

async function imageFor(client: SupabaseClient, mediaId: string | null): Promise<OutgoingPost["image"]> {
  if (!mediaId) return null;
  const { data } = await client.from("media_items").select("storage_path").eq("id", mediaId).maybeSingle();
  const path = data?.storage_path as string | undefined;
  // Never post without the picture an approver saw.
  if (!path) throw new PostError("The image for this piece is missing. Add it again, then reschedule.", true);
  const bucket = client.storage.from(MEDIA_BUCKET);
  const link = async (file: string) => {
    const { data: signed } = await bucket.createSignedUrl(file, 60 * 60);
    if (!signed) throw new PostError("The image could not be read.");
    return signed.signedUrl;
  };
  const bytes = async () => {
    const { data: file } = await bucket.download(path);
    if (!file) throw new PostError("The image could not be read.");
    return file.arrayBuffer();
  };
  return {
    bytes,
    url: () => link(path),
    // Instagram accepts only JPEG, and the hub's own images are PNG.
    async jpegUrl() {
      if (/\.jpe?g$/i.test(path)) return link(path);
      const { default: sharp } = await import("sharp");
      const jpeg = await sharp(Buffer.from(await bytes())).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer();
      const copy = `${path.replace(/\.[^./]+$/, "")}.jpg`;
      const { error } = await bucket.upload(copy, jpeg, { contentType: "image/jpeg", upsert: true });
      if (error) throw new PostError("The image could not be prepared for Instagram.");
      return link(copy);
    },
  };
}

/** Whole numbers of 0 or more; a number the platform did not give is left as it was. */
export function toMetrics(results: SocialResults) {
  return Object.fromEntries(
    Object.entries(results).filter(([, v]) => typeof v === "number" && Number.isFinite(v)).map(([k, v]) => [k, Math.max(0, Math.round(v as number))]),
  );
}

/**
 * Brings back results for posts from the last 30 days, each at most every six hours (daily for X,
 * which charges for every reading). Sign-ups and
 * spend typed in by people are kept: the platforms do not know them.
 */
export async function collectResults(client: SupabaseClient, limit = 20): Promise<{ updated: number; failed: number }> {
  const { data: connections } = await client.from("integration_connections").select("id").eq("enabled", true).eq("status", "approved");
  const routes = await socialRoutes((connections ?? []).map((c) => c.id as string));
  const usable = [...routes.values()].filter((r) => !expired(r.account));
  if (!usable.length) return { updated: 0, failed: 0 };
  const day = 24 * 60 * 60 * 1000;
  const { data: posts } = await client
    .from("social_posts")
    .select("content_item_id, platform, external_id")
    .in("platform", usable.map((r) => r.platform))
    .gte("posted_at", new Date(Date.now() - 30 * day).toISOString())
    .or(
      `checked_at.is.null,checked_at.lt.${new Date(Date.now() - day).toISOString()},and(platform.neq.x,checked_at.lt.${new Date(Date.now() - day / 4).toISOString()})`,
    )
    .order("checked_at", { nullsFirst: true })
    .limit(limit);
  let updated = 0;
  let failed = 0;
  await Promise.all(
    ((posts ?? []) as { content_item_id: string; platform: SocialPlatform; external_id: string }[]).map(async (post) => {
      const now = new Date().toISOString();
      let problem: string | null = null;
      try {
        const metrics = toMetrics(await RESULTS[post.platform](routes.get(post.platform)!.account, post.external_id));
        const { error } = await client
          .from("content_metrics")
          .upsert({ content_item_id: post.content_item_id, ...metrics, source: NAMES[post.platform], updated_at: now });
        if (error) throw new Error(error.message);
        updated++;
      } catch (error) {
        failed++;
        problem = error instanceof Error ? error.message : "Results could not be read.";
        console.error(`[social] results from ${post.platform} failed: ${problem}`);
      }
      await client.from("social_posts").update({ checked_at: now, check_error: problem }).eq("content_item_id", post.content_item_id);
    }),
  );
  return { updated, failed };
}
