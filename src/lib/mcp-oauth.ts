import "server-only";
import { randomBytes } from "node:crypto";
import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { safeFetch as publicFetch } from "@/lib/safe-fetch";
import { getSecret, setSecret } from "@/lib/secrets";

/** Where one MCP app's sign-in (client registration, tokens, the sign-in in progress) is kept, encrypted. */
export const mcpOAuthKeyFor = (id: string) => `mcp-oauth:${id}`;

export const OAUTH_CALLBACK_PATH = "/api/mcp/oauth/callback";
export const OAUTH_CLIENT_METADATA_PATH = "/api/mcp/oauth/client";

type Stored = {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  verifier?: string;
  state?: string;
  discovery?: OAuthDiscoveryState;
};

/** What the hub tells sign-in servers about itself. Also served at OAUTH_CLIENT_METADATA_PATH. */
export function clientMetadata(origin: string): OAuthClientMetadata {
  return {
    client_name: "SAVI Marketing Hub",
    client_uri: origin,
    redirect_uris: [`${origin}${OAUTH_CALLBACK_PATH}`],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/**
 * Every address the sign-in steps reach comes from the app's server, so each
 * is held to the same rule as connections: public https only (checked after looking
 * the name up, see safe-fetch.ts), no redirects.
 */
export const safeFetch = (url: string | URL, init?: RequestInit) =>
  publicFetch(url, { ...init, redirect: "error" });

/**
 * Signs the hub in to one MCP app on behalf of the whole organisation and keeps
 * the result in encrypted storage. An admin starts it; everyone then uses it.
 */
export class HubOAuthProvider implements OAuthClientProvider {
  /** Set when a sign-in has to continue in the browser. */
  authorizationUrl?: URL;
  private stored?: Stored;

  constructor(
    private serverId: string,
    private origin: string,
    /** A client registered with the app by hand (Google needs this); otherwise the hub registers itself. */
    private preRegistered?: { client_id: string; client_secret?: string },
    private scope?: string,
  ) {}

  private async load(): Promise<Stored> {
    if (!this.stored) {
      const raw = await getSecret(mcpOAuthKeyFor(this.serverId));
      try {
        this.stored = raw ? (JSON.parse(raw) as Stored) : {};
      } catch {
        this.stored = {};
      }
    }
    return this.stored;
  }

  private async save(change: Partial<Stored>) {
    this.stored = { ...(await this.load()), ...change };
    await setSecret(mcpOAuthKeyFor(this.serverId), JSON.stringify(this.stored));
  }

  get redirectUrl() {
    return `${this.origin}${OAUTH_CALLBACK_PATH}`;
  }

  get clientMetadataUrl() {
    // Only an https address can serve as a client id; local development registers instead.
    return this.preRegistered || !this.origin.startsWith("https://")
      ? undefined
      : `${this.origin}${OAUTH_CLIENT_METADATA_PATH}`;
  }

  get clientMetadata(): OAuthClientMetadata {
    const metadata = clientMetadata(this.origin);
    return {
      ...metadata,
      ...(this.preRegistered?.client_secret ? { token_endpoint_auth_method: "client_secret_post" } : {}),
      ...(this.scope ? { scope: this.scope } : {}),
    };
  }

  /** Names the app in the state, so the callback knows which sign-in it is finishing. */
  async state() {
    const state = `${this.serverId}.${randomBytes(16).toString("hex")}`;
    await this.save({ state });
    return state;
  }

  async expectedState() {
    return (await this.load()).state;
  }

  async clientInformation() {
    if (this.preRegistered) return this.preRegistered;
    return (await this.load()).client;
  }

  async saveClientInformation(client: OAuthClientInformationMixed) {
    await this.save({ client });
  }

  async tokens() {
    return (await this.load()).tokens;
  }

  async saveTokens(tokens: OAuthTokens) {
    await this.save({ tokens, verifier: undefined, state: undefined });
  }

  redirectToAuthorization(url: URL) {
    // Google only gives a refresh token when asked for offline access; without one the
    // connection would stop working after an hour.
    if (url.hostname === "accounts.google.com") {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
    }
    this.authorizationUrl = url;
  }

  async saveCodeVerifier(verifier: string) {
    await this.save({ verifier });
  }

  async codeVerifier() {
    const verifier = (await this.load()).verifier;
    if (!verifier) throw new Error("The sign-in expired. Start it again.");
    return verifier;
  }

  async saveDiscoveryState(discovery: OAuthDiscoveryState) {
    await this.save({ discovery });
  }

  async discoveryState() {
    return (await this.load()).discovery;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all") return this.save({ client: undefined, tokens: undefined, verifier: undefined, discovery: undefined });
    if (scope === "client") return this.save({ client: undefined });
    if (scope === "tokens") return this.save({ tokens: undefined });
    if (scope === "verifier") return this.save({ verifier: undefined });
    return this.save({ discovery: undefined });
  }

  async signedIn() {
    return Boolean((await this.load()).tokens);
  }
}
