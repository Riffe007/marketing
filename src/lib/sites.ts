export const SITE_BUCKET = "site-assets";

export type Site = {
  id: string;
  owner_id: string;
  campaign_id: string | null;
  name: string;
  slug: string;
  brief: string | null;
  html: string;
  status: "draft" | "in_review" | "published";
  review_note: string | null;
  published_html: string | null;
  published_at: string | null;
  /** Goes up each time the working copy changes; publishing names the revision reviewed. */
  revision: number;
};

export type SiteAsset = { name: string; url: string; kind: "image" | "video" };

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);

/** Pulls the HTML document out of a model reply that may be wrapped in a code fence or commentary. */
export function extractHtml(reply: string) {
  const lower = reply.toLowerCase();
  const doctype = lower.indexOf("<!doctype");
  const start = doctype >= 0 ? doctype : lower.indexOf("<html");
  const end = lower.lastIndexOf("</html>");
  if (start < 0 || end < 0) return "";
  return reply.slice(start, end + "</html>".length);
}

export const SITE_DESIGNER_PROMPT = `You are an expert web designer building a web page for SAVI. Produce one complete, self-contained HTML document.

Rules for the page:
- Start with <!doctype html>. Put all CSS in a single <style> tag in the head. Do not load any external stylesheet, font or script.
- Do not use JavaScript, except a few inline lines if a mobile menu truly needs it.
- Responsive from a 360px phone to a wide desktop, using modern CSS (flexbox, grid, clamp).
- Accessible: semantic landmarks, one h1, alt text on every image, visible focus styles, text contrast of at least 4.5:1.
- SAVI's colors are navy #04235c, blue #0093d0 and gold #faa61a, on white or very light backgrounds. Use a system font stack. Generous spacing, a clear hero, and one primary call to action repeated at the end.
- Use only the pictures and videos listed under "Media you may use", with their exact URLs. Never invent a media URL. If none are listed, use CSS gradients and shapes instead of images. Videos use <video controls playsinline preload="metadata">.
- Do not build forms that collect personal details; the page has no way to receive them. Link the call to action to the address given in the brief, or to "#" with the link text in [square brackets] if none is given.
- Include a footer with "SAVI" and the current year. Do not claim or imply endorsement by the VA or any government agency.

Reply with the HTML document only: no commentary and no code fences.`;

/** The request sent with SITE_DESIGNER_PROMPT, for a new page or a change to the current one. */
export function siteRequest(input: {
  name: string;
  brief: string | null;
  assets: SiteAsset[];
  context: { title: string; content: string }[];
  current?: string;
  instruction?: string;
}) {
  const { name, brief, assets, context, current, instruction } = input;
  return [
    `Page name: ${name}`,
    `Brief: ${brief ?? "(none)"}`,
    assets.length
      ? `Media you may use:\n${assets.map((a) => `- ${a.kind}: ${a.url} (file name: ${a.name})`).join("\n")}`
      : "Media you may use: none.",
    context.length
      ? `Reference material from SAVI's knowledge base:\n\n${context.map((c, i) => `[${i + 1}] From "${c.title}":\n${c.content}`).join("\n\n")}`
      : "Reference material: none. Use [placeholders] for specific facts about SAVI.",
    current
      ? `This is the current page:\n\n${current}\n\nMake this change and return the complete updated document, keeping everything else as it is: ${instruction || "Improve the design and wording."}`
      : `Build the page.${instruction ? ` Also: ${instruction}` : ""}`,
  ].join("\n\n");
}

/**
 * Added to the page only while it is being edited in the builder (never saved
 * or published). Lets the person click text to retype it and click a picture
 * or video to swap it, and reports the changed page back to the builder.
 */
export const SITE_EDITOR_SNIPPET = `<style data-hub-editor>
  h1,h2,h3,h4,h5,h6,p,li,a,button,span,blockquote,figcaption,img,video{cursor:pointer}
  :is(h1,h2,h3,h4,h5,h6,p,li,a,button,blockquote,figcaption,img,video):hover{outline:2px dashed #faa61a;outline-offset:2px}
  [contenteditable]{outline:2px solid #04235c!important;outline-offset:2px;cursor:text}
  [data-hub-selected]{outline:3px solid #04235c!important;outline-offset:2px}
</style>
<script data-hub-editor>
(function () {
  var TEXT = "h1,h2,h3,h4,h5,h6,p,li,a,button,blockquote,figcaption,span,label,td,th";
  function send() {
    var clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll("[data-hub-editor]").forEach(function (n) { n.remove(); });
    clone.querySelectorAll("[contenteditable]").forEach(function (n) { n.removeAttribute("contenteditable"); });
    clone.querySelectorAll("[data-hub-selected]").forEach(function (n) { n.removeAttribute("data-hub-selected"); });
    parent.postMessage({ hub: "html", html: "<!doctype html>\\n" + clone.outerHTML }, "*");
  }
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (t.closest("a,button,form")) e.preventDefault();
    document.querySelectorAll("[data-hub-selected]").forEach(function (n) { n.removeAttribute("data-hub-selected"); });
    if (t.tagName === "IMG" || t.tagName === "VIDEO") {
      e.preventDefault();
      t.setAttribute("data-hub-selected", "");
      parent.postMessage({ hub: "media", kind: t.tagName === "IMG" ? "image" : "video" }, "*");
      return;
    }
    parent.postMessage({ hub: "media", kind: null }, "*");
    var el = t.closest(TEXT);
    if (!el || el.isContentEditable) return;
    el.setAttribute("contenteditable", "true");
    el.focus();
  }, true);
  document.addEventListener("blur", function (e) {
    if (e.target && e.target.getAttribute && e.target.getAttribute("contenteditable")) {
      e.target.removeAttribute("contenteditable");
      send();
    }
  }, true);
  window.addEventListener("message", function (e) {
    var d = e.data || {};
    if (d.hub !== "set-src") return;
    var el = document.querySelector("[data-hub-selected]");
    if (!el) return;
    el.querySelectorAll("source").forEach(function (s) { s.remove(); });
    el.setAttribute("src", d.src);
    if (el.tagName === "VIDEO") el.load();
    el.removeAttribute("data-hub-selected");
    send();
  });
})();
</script>`;
