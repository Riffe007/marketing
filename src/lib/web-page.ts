import "server-only";
import { safeFetch } from "@/lib/safe-fetch";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };

function decode(text: string) {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

/**
 * Reads a public web page and returns its title and readable text, without menus, scripts or
 * styling, for the knowledge base. Only public https addresses are fetched, redirects included.
 */
export async function readWebPage(address: string): Promise<{ title: string; text: string }> {
  const res = await safeFetch(address, {
    headers: { Accept: "text/html,text/plain", "User-Agent": "SAVI-Marketing-Hub/1.0 (knowledge import)" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`the page returned ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (!/text\/(html|plain)/.test(type)) throw new Error("it is not a web page or text");
  const raw = (await res.text()).slice(0, 2_000_000);
  if (type.includes("text/plain")) return { title: new URL(address).pathname, text: raw };

  const title = decode(raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const body = raw.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? raw.match(/<body[\s\S]*<\/body>/i)?.[0] ?? raw;
  const text = decode(
    body
      .replace(/<(script|style|noscript|svg|template|iframe|nav|header|footer|form)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|hr)\b[^>]*>/gi, "\n")
      .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote|dd|dt|table|ul|ol)>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<(td|th)\b[^>]*>/gi, " | ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text: text.slice(0, 80_000) };
}
