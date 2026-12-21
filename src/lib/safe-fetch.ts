import "server-only";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import zlib from "node:zlib";

/**
 * Fetching addresses that people type in (connections, MCP apps, webhooks, web pages for the
 * knowledge base) from the hub's server. Without care, such an address could point the server at
 * something only it can reach: its own machine, the cloud provider's metadata service, or an
 * internal network. So every request here:
 *
 * - accepts only https addresses without a username or password in them;
 * - looks the name up first and refuses it if ANY address it resolves to is private or reserved;
 * - connects to exactly the address it checked, so a second lookup cannot swap in another
 *   (DNS rebinding);
 * - follows redirects itself, checking every hop the same way.
 *
 * For local development only: set ALLOW_PRIVATE_FETCH=1 (ignored when NODE_ENV is production)
 * to reach http://localhost and other private addresses, e.g. an MCP server running on your machine.
 */

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const PRIVATE_MESSAGE = "The address must be a public one, not a local or internal address.";

function allowPrivate() {
  return process.env.NODE_ENV !== "production" && process.env.ALLOW_PRIVATE_FETCH === "1";
}

// Addresses ---------------------------------------------------------------------------

/** IPv4 ranges that are never a public website: [start, prefix length]. */
const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, including cloud metadata services
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, including broadcast 255.255.255.255
];

function parseV4(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    n = n * 256 + Number(part);
  }
  return n;
}

const BLOCKED_V4_PARSED = BLOCKED_V4.map(([base, bits]) => [parseV4(base) as number, bits] as const);

function isPrivateV4(n: number) {
  return BLOCKED_V4_PARSED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

/** The eight 16-bit groups of an IPv6 address, or null if it is not one. */
function parseV6(ip: string): number[] | null {
  let text = ip.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  // An IPv4 tail, as in ::ffff:127.0.0.1, becomes two groups.
  const tail = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const v4 = parseV4(tail[2]);
    if (v4 === null) return null;
    text = `${tail[1]}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const read = (part: string) => (part === "" ? [] : part.split(":"));
  const head = read(halves[0]);
  const rest = halves.length === 2 ? read(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

function isPrivateV6(g: number[]) {
  const v4At = (i: number) => g[i] * 65536 + g[i + 1];
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);

  // IPv4 carried inside IPv6: judged by the IPv4 address.
  if (zero(0, 5) && g[5] === 0xffff) return isPrivateV4(v4At(6)); // ::ffff:a.b.c.d (mapped)
  if (zero(0, 6)) return isPrivateV4(v4At(6)); // ::a.b.c.d (compatible), also :: and ::1
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return isPrivateV4(v4At(6)); // ::ffff:0:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return isPrivateV4(v4At(6)); // NAT64
  if (g[0] === 0x2002) return isPrivateV4(v4At(1)); // 6to4

  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true; // local-use NAT64
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo: hides an IPv4 address
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((g[0] & 0xffc0) === 0xfec0) return true; // old site-local fec0::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true; // documentation
  if (g[0] === 0x3fff && (g[1] & 0xf000) === 0) return true; // documentation 3fff::/20
  if (g[0] === 0x2001 && g[1] === 2 && g[2] === 0) return true; // benchmarking
  if (g[0] === 0x100 && zero(1, 4)) return true; // discard-only
  return false;
}

/**
 * True when an IP address is not a public internet address: loopback, private, link-local,
 * carrier-grade NAT, unique-local, unspecified, multicast, broadcast, documentation or
 * benchmarking ranges, and IPv6 forms that wrap one of those. Anything unreadable counts as private.
 */
export function isPrivateAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "");
  if (isIP(bare) === 4) {
    const n = parseV4(bare);
    return n === null || isPrivateV4(n);
  }
  const groups = parseV6(bare);
  return groups === null || isPrivateV6(groups);
}

/** Names that only mean something inside a network. */
function isLocalName(host: string) {
  return (
    !host.includes(".") ||
    /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home\.arpa)$/.test(host)
  );
}

/**
 * Checks an address before anything is fetched: a valid https address, no username or password,
 * and not a local name or private IP. Throws a plain-language error; returns the parsed URL.
 * Names are only resolved later, in safeFetch.
 */
export function assertPublicUrl(value: string | URL): URL {
  let url: URL;
  try {
    url = new URL(String(value));
  } catch {
    throw new Error("That is not a valid web address.");
  }
  const dev = allowPrivate();
  if (url.protocol !== "https:" && !(dev && url.protocol === "http:")) {
    throw new Error("The address must start with https://");
  }
  if (url.username || url.password) throw new Error("The address must not contain a username or password.");
  if (dev) return url;
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (isIP(host) ? isPrivateAddress(host) : isLocalName(host)) throw new Error(PRIVATE_MESSAGE);
  return url;
}

type Target = { address: string; family: number };

/** Looks the name up and returns an address to connect to, refusing if any address is private. */
async function resolvePublic(url: URL): Promise<Target> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  let addresses: Target[];
  if (family) {
    addresses = [{ address: host, family }];
  } else {
    try {
      addresses = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw new Error(`Could not find ${host}. Check the web address.`);
    }
  }
  if (addresses.length === 0) throw new Error(`Could not find ${host}. Check the web address.`);
  if (!allowPrivate() && addresses.some((a) => isPrivateAddress(a.address))) throw new Error(PRIVATE_MESSAGE);
  return addresses[0];
}

// Requests ------------------------------------------------------------------------------

function decoderFor(encoding: string) {
  if (encoding === "gzip" || encoding === "x-gzip") return zlib.createGunzip();
  if (encoding === "deflate") return zlib.createInflate();
  if (encoding === "br") return zlib.createBrotliDecompress();
  return null;
}

/** One request, connected to the address that was checked. */
async function requestOnce(
  url: URL,
  method: string,
  headers: Headers,
  body: Buffer | undefined,
  signal: AbortSignal,
): Promise<Response> {
  signal.throwIfAborted();
  const target = await resolvePublic(url);
  // The connection uses this answer instead of looking the name up again.
  const pinned = ((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    if (options?.all) callback(null, [target]);
    else callback(null, target.address, target.family);
  }) as unknown as LookupFunction;

  const outgoing: Record<string, string> = {};
  headers.forEach((value, key) => {
    outgoing[key] = value;
  });
  outgoing["accept-encoding"] ??= "gzip, br";
  outgoing["user-agent"] ??= "SAVI-Marketing-Hub/1.0";
  if (body) outgoing["content-length"] = String(body.length);

  const client = url.protocol === "http:" ? http : https;
  return new Promise<Response>((resolve, reject) => {
    const req = client.request(url, { method, headers: outgoing, lookup: pinned, signal, agent: false }, (res) => {
      try {
        const status = res.statusCode ?? 502;
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined) continue;
          for (const v of Array.isArray(value) ? value : [value]) responseHeaders.append(key, v);
        }
        const noBody = method === "HEAD" || status === 204 || status === 205 || status === 304;
        let stream: Readable = res;
        const decoder = noBody ? null : decoderFor(String(res.headers["content-encoding"] ?? "").trim().toLowerCase());
        if (decoder) {
          res.on("error", (error) => decoder.destroy(error));
          stream = res.pipe(decoder);
          responseHeaders.delete("content-encoding");
          responseHeaders.delete("content-length");
        }
        if (noBody) res.resume();
        const response = new Response(noBody ? null : (Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>), {
          status,
          statusText: res.statusMessage,
          headers: responseHeaders,
        });
        // Callers (the MCP SDK among them) read the address a response came from.
        Object.defineProperty(response, "url", { value: url.href });
        resolve(response);
      } catch (error) {
        res.destroy();
        reject(error);
      }
    });
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * A drop-in for fetch() for addresses that come from people or from other servers. See the note
 * at the top of this file. Times out after 15 seconds unless the caller passes its own signal.
 */
export async function safeFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  let url = assertPublicUrl(input);
  const signal = init.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
  let method = (init.method ?? "GET").toUpperCase();
  let headers = new Headers(init.headers);
  let body: Buffer | undefined;
  if (init.body != null) {
    // Let the platform turn any kind of body (text, form data, bytes) into bytes and a content type.
    const normalised = new Request(url, { method, headers, body: init.body, duplex: "half" } as RequestInit);
    body = Buffer.from(await normalised.arrayBuffer());
    headers = new Headers(normalised.headers);
  }
  const mode = init.redirect ?? "follow";

  for (let hop = 0; ; hop++) {
    const res = await requestOnce(url, method, headers, body, signal);
    if (!REDIRECT_STATUSES.has(res.status) || mode === "manual") return res;
    const location = res.headers.get("location");
    if (!location) return res;
    await res.body?.cancel().catch(() => {});
    if (mode === "error") throw new TypeError("The address redirected somewhere else, which is not allowed here.");
    if (hop >= MAX_REDIRECTS) throw new Error("The address redirected too many times.");

    const next = assertPublicUrl(new URL(location, url));
    // As browsers do: sign-in details are not passed on to a different site.
    if (next.origin !== url.origin) {
      headers.delete("authorization");
      headers.delete("proxy-authorization");
      headers.delete("cookie");
    }
    if ((res.status === 303 && method !== "HEAD") || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
      headers.delete("content-type");
      headers.delete("content-length");
    }
    url = next;
  }
}
