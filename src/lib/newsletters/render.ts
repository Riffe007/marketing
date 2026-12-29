/** Turns a piece's text into an email. Pure functions, so the rules can be tested on their own. */

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const plain = (line: string) => line.replace(/^#{1,4}\s+/, "").replace(/\*\*/g, "").trim();

/** The subject line, and what goes under it. Emails open with "Subject: ..."; newsletters with a headline. */
export function splitSubject(piece: { channel: string; title: string; body: string }) {
  const text = piece.body.replace(/\r\n/g, "\n").trim();
  const [first = "", ...rest] = text.split("\n");
  const named = first.replace(/\*\*/g, "").match(/^subject(?: line)?:\s*(.+)$/i);
  const after = rest.join("\n").trim();
  if (named) return { subject: named[1].trim().slice(0, 200), body: after };
  if (piece.channel === "newsletter" && after && plain(first).length <= 150) {
    return { subject: plain(first), body: `# ${plain(first)}\n\n${after}` };
  }
  return { subject: piece.title, body: text };
}

/** Bold, italics, [links](https://…) and bare web addresses, in text that is already escaped. */
function inline(text: string) {
  const link = (href: string, label: string) => `<a href="${href}" style="color:#0077ab">${label}</a>`;
  return text
    .split(/(\[[^\[\]\n]+\]\(https?:\/\/[^\s()]+\)|https?:\/\/[^\s<]+[^\s<.,;:!?)])/)
    .map((part, i) => {
      if (i % 2) {
        const named = part.match(/^\[([^\]]+)\]\((.+)\)$/);
        return named ? link(named[2], named[1]) : link(part, part);
      }
      return part.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
    })
    .join("");
}

const P = 'style="margin:0 0 16px;font-size:16px;line-height:1.6"';

function toHtml(body: string) {
  return escape(body)
    .split(/\n{2,}/)
    .flatMap((block) => {
      const heading = block.match(/^(#{1,4})\s+([^\n]+)\n?([\s\S]*)$/);
      return heading ? [{ level: heading[1].length, text: heading[2] }, { level: 0, text: heading[3] }] : [{ level: 0, text: block }];
    })
    .filter((b) => b.text.trim())
    .map(({ level, text }) => {
      if (level) return `<h${level} style="margin:${level === 1 ? "0" : "24px"} 0 12px;font-size:${level === 1 ? 26 : 19}px;line-height:1.3;color:#04235c">${inline(text)}</h${level}>`;
      const lines = text.split("\n").filter((l) => l.trim());
      const items = (marker: RegExp) => (lines.every((l) => marker.test(l)) ? lines.map((l) => `<li style="margin:0 0 6px">${inline(l.replace(marker, ""))}</li>`).join("") : null);
      const bullets = items(/^\s*[-*•]\s+/);
      if (bullets) return `<ul style="margin:0 0 16px;padding-left:22px;font-size:16px;line-height:1.6">${bullets}</ul>`;
      const numbers = items(/^\s*\d+[.)]\s+/);
      if (numbers) return `<ol style="margin:0 0 16px;padding-left:22px;font-size:16px;line-height:1.6">${numbers}</ol>`;
      return `<p ${P}>${lines.map(inline).join("<br>")}</p>`;
    })
    .join("\n");
}

const toText = (body: string) =>
  body.replace(/^#{1,4}\s+/gm, "").replace(/\*\*/g, "").replace(/\[([^\[\]\n]+)\]\((https?:\/\/[^\s()]+)\)/g, "$1: $2");

export type Newsletter = {
  piece: { channel: string; title: string; body: string };
  imageUrl?: string | null;
  imageAlt?: string;
  /** Replaces {first_name}. A first name, or a Mailchimp merge tag. */
  firstName: string;
  /** Why this person gets it, SAVI's postal address, and how to stop it. The law asks for the last two. */
  reason: string;
  address: string;
  unsubscribeUrl: string;
  /** The values above are Mailchimp merge tags, so they are left exactly as they are. */
  mergeTags?: boolean;
};

export function renderNewsletter(n: Newsletter) {
  const { subject, body } = splitSubject(n.piece);
  const safe = n.mergeTags ? (v: string) => v : escape;
  const name = /\{first_name\}/gi;
  const image = n.imageUrl
    ? `<img src="${escape(n.imageUrl)}" alt="${escape(n.imageAlt ?? "")}" width="600" style="display:block;width:100%;height:auto">`
    : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f4f6fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td>${image}</td></tr>
<tr><td style="padding:28px">${toHtml(body).replace(name, () => safe(n.firstName))}</td></tr>
<tr><td style="padding:20px 28px;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.5;color:#64748b">
<p style="margin:0 0 6px">${safe(n.reason)}</p><p style="margin:0 0 6px">${safe(n.address)}</p>
<p style="margin:0"><a href="${safe(n.unsubscribeUrl)}" style="color:#64748b">Unsubscribe</a></p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${toText(body).replace(name, () => n.firstName)}\n\n--\n${n.reason}\n${n.address}\nUnsubscribe: ${n.unsubscribeUrl}`;
  return { subject: subject.replace(name, () => n.firstName), html, text };
}
