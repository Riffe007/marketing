"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { SITE_BUCKET, SITE_EDITOR_SNIPPET, extractHtml, type Site, type SiteAsset } from "@/lib/sites";
import { streamText } from "@/lib/stream-client";
import { createClient } from "@/lib/supabase/client";
import { deleteSite, publishSite, saveSite, submitSite } from "../../site-actions";

type Props = {
  site: Site;
  userId: string;
  isOwner: boolean;
  canApprove: boolean;
  models: { id: string; label: string }[];
};

const SUGGESTIONS = ["Make the hero more striking", "Shorten the text", "Add a section answering common questions", "Use a warmer tone"];
const MAX_UPLOAD = 45 * 1024 * 1024;

/** Adds the click-to-edit helper to a page for display in the builder only. */
const withEditor = (html: string) =>
  html.includes("</body>") ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${SITE_EDITOR_SNIPPET}</body>`) : html + SITE_EDITOR_SNIPPET;

export function Builder({ site, userId, isOwner, canApprove, models }: Props) {
  const router = useRouter();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const started = useRef(false);

  // `html` is the latest page; `frameHtml` is what the preview was last loaded
  // with. Edits made by clicking in the preview update `html` only, so the
  // preview is not reloaded under the person's cursor.
  const [html, setHtml] = useState(site.html);
  const [frameHtml, setFrameHtml] = useState(site.html);
  const [history, setHistory] = useState<string[]>([]);
  const [savedHtml, setSavedHtml] = useState(site.html);
  // The revision of the working copy on screen, which is what an approver publishes.
  const revision = useRef(site.revision);
  const [status, setStatus] = useState(site.status);
  const [assets, setAssets] = useState<SiteAsset[]>([]);
  const [instruction, setInstruction] = useState("");
  const [modelId] = useState(models[0]?.id ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [editing, setEditing] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [selectedMedia, setSelectedMedia] = useState<"image" | "video" | null>(null);
  const [note, setNote] = useState("");

  const canEdit = isOwner || canApprove;
  const folder = `${userId}/${site.id}`;
  const unsaved = html !== savedHtml;
  const unpublished = Boolean(site.published_html) && savedHtml !== site.published_html;

  // Reloads the preview with a given page. The counter forces a reload even when
  // the preview was last loaded with the same page and then edited by clicking.
  const [frameVersion, setFrameVersion] = useState(0);
  const show = useCallback((next: string) => {
    setHtml(next);
    setFrameHtml(next);
    setFrameVersion((v) => v + 1);
  }, []);

  const loadAssets = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase.storage.from(SITE_BUCKET).list(folder, { limit: 100, sortBy: { column: "created_at", order: "desc" } });
    setAssets(
      (data ?? [])
        .filter((f) => f.id)
        .map((f) => ({
          name: f.name.replace(/^\d+-/, ""),
          url: supabase.storage.from(SITE_BUCKET).getPublicUrl(`${folder}/${f.name}`).data.publicUrl,
          kind: /\.(mp4|webm|mov)$/i.test(f.name) ? ("video" as const) : ("image" as const),
        })),
    );
  }, [folder]);

  const generate = useCallback(
    async (request: string, currentHtml: string, currentAssets: SiteAsset[]) => {
      setBusy(currentHtml ? "Updating the page…" : "Building your page…");
      setProgress(0);
      setNotice(null);
      try {
        const { text } = await streamText(
          `/api/sites/${site.id}/generate`,
          { instruction: request, html: currentHtml, assets: currentAssets, modelId },
          (partial) => setProgress(partial.length),
        );
        const next = extractHtml(text);
        if (!next) throw new Error("The AI did not return a usable page. Please try again.");
        if (currentHtml) setHistory((h) => [...h.slice(-19), currentHtml]);
        show(next);
        setInstruction("");
        const saved = await saveSite(site.id, next);
        if (saved.error) throw new Error(saved.error);
        if (saved.revision) revision.current = saved.revision;
        setSavedHtml(next);
      } catch (error) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "The page could not be built." });
      } finally {
        setBusy(null);
      }
    },
    [site.id, modelId, show],
  );

  // First visit: load the uploaded files and, if the page has not been built yet, build it from the brief.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Deferred a tick so these state updates happen outside the effect itself.
    setTimeout(() => {
      void loadAssets();
      if (!site.html && canEdit) void generate("", "", []);
    }, 0);
  }, [loadAssets, generate, site.html, canEdit]);

  // Messages from the click-to-edit helper inside the preview.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { hub?: string; html?: string; kind?: "image" | "video" | null };
      if (data.hub === "html" && typeof data.html === "string") {
        setHistory((h) => [...h.slice(-19), html]);
        setHtml(data.html);
      } else if (data.hub === "media") {
        setSelectedMedia(data.kind ?? null);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [html]);

  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (!files.length) return;
    setBusy("Uploading…");
    setNotice(null);
    const supabase = createClient();
    try {
      for (const file of files) {
        if (!/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime))$/.test(file.type)) {
          throw new Error(`${file.name}: use a PNG, JPEG, WebP or GIF picture, or an MP4, WebM or MOV video.`);
        }
        if (file.size > MAX_UPLOAD) throw new Error(`${file.name} is over 45 MB.`);
        const safe = file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-");
        const { error } = await supabase.storage.from(SITE_BUCKET).upload(`${folder}/${Date.now()}-${safe}`, file, { contentType: file.type });
        if (error) throw new Error(`${file.name}: ${error.message}`);
      }
      await loadAssets();
      setNotice({ kind: "ok", text: "Uploaded. Ask the AI to use it, or click a picture on the page and choose it." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Upload failed." });
    } finally {
      setBusy(null);
    }
  }

  async function act(label: string, work: () => Promise<{ error?: string; status?: string }>, done: string) {
    setBusy(label);
    setNotice(null);
    if (unsaved) {
      const saved = await saveSite(site.id, html);
      if (saved.error) {
        setBusy(null);
        return setNotice({ kind: "error", text: saved.error });
      }
      if (saved.revision) revision.current = saved.revision;
      setSavedHtml(html);
    }
    const result = await work();
    setBusy(null);
    if (result.error) return setNotice({ kind: "error", text: result.error });
    if (result.status) setStatus(result.status as Site["status"]);
    setNotice({ kind: "ok", text: done });
    router.refresh();
  }

  function undo() {
    const previous = history[history.length - 1];
    if (previous === undefined) return;
    setHistory((h) => h.slice(0, -1));
    show(previous);
  }

  const placeAsset = (asset: SiteAsset) =>
    frameRef.current?.contentWindow?.postMessage({ hub: "set-src", src: asset.url }, "*");

  return (
    <div className="app-fill grid gap-3 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
      <aside className="card flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
        <div>
          <Link href="/sites" className="text-xs text-slate-600 hover:text-brand">
            ← All pages
          </Link>
          <div className="mt-1 flex items-start justify-between gap-2">
            <h1 className="text-lg font-semibold text-brand">{site.name}</h1>
            <StatusBadge status={status} />
          </div>
          <p className="font-mono text-xs text-slate-500">/s/{site.slug}</p>
        </div>

        {site.review_note && status === "draft" && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Reviewer&apos;s note: {site.review_note}</p>
        )}
        {unpublished && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
            The public page still shows the last approved version. These changes need approving before they go live.
          </p>
        )}

        {canEdit && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (instruction.trim() && !busy) void generate(instruction.trim(), html, assets);
            }}
          >
            <label className="label" htmlFor="instruction">
              Ask for a change
            </label>
            <textarea
              id="instruction"
              className="input min-h-24"
              placeholder="e.g. Put the workshop photo at the top and add a section about who should come"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              disabled={Boolean(busy)}
            />
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="btn-secondary !px-2 !py-1 !text-xs" onClick={() => setInstruction(s)} disabled={Boolean(busy)}>
                  {s}
                </button>
              ))}
            </div>
            <button className="btn w-full" disabled={Boolean(busy) || !instruction.trim()}>
              Update page
            </button>
          </form>
        )}

        {canEdit && (
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <label className="label" htmlFor="upload">
              Pictures and videos
            </label>
            <input
              id="upload"
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
              onChange={upload}
              disabled={Boolean(busy)}
              className="block w-full text-sm text-slate-600 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium"
            />
            <p className="hint">
              Up to 45 MB each. Uploaded files can be loaded by anyone who has their link, so only add
              material that is cleared for public use.
            </p>
            {selectedMedia && (
              <p className="rounded-md bg-brand/5 px-3 py-2 text-xs text-brand">
                A {selectedMedia === "image" ? "picture" : "video"} is selected on the page. Choose a file below to replace it.
              </p>
            )}
            <ul className="grid grid-cols-3 gap-2">
              {assets.map((asset) => (
                <li key={asset.url}>
                  <button
                    type="button"
                    title={selectedMedia ? `Use ${asset.name} here` : asset.name}
                    onClick={() => (selectedMedia ? placeAsset(asset) : setInstruction((v) => `${v}${v ? " " : ""}Use the ${asset.kind} "${asset.name}" `))}
                    className="block w-full overflow-hidden rounded-md border border-slate-200 hover:border-brand"
                  >
                    {asset.kind === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element -- files the person just uploaded
                      <img src={asset.url} alt={asset.name} className="aspect-square w-full object-cover" />
                    ) : (
                      <span className="flex aspect-square items-center justify-center bg-black/50 text-xs text-white">Video</span>
                    )}
                    <span className="block truncate px-1 py-0.5 text-[11px] text-slate-600">{asset.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {notice && (
          <p
            role={notice.kind === "error" ? "alert" : "status"}
            className={`rounded-md px-3 py-2 text-sm ${notice.kind === "error" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}
          >
            {notice.text}
          </p>
        )}

        <div className="mt-auto space-y-2 border-t border-slate-200 pt-3">
          {isOwner && !canApprove && status !== "in_review" && (
            <button
              type="button"
              className="btn w-full"
              disabled={Boolean(busy) || !html}
              onClick={() => act("Sending…", () => submitSite(site.id), "Sent for approval. It goes public once an approver publishes it.")}
            >
              Send for approval
            </button>
          )}
          {status === "in_review" && !canApprove && (
            <p className="text-sm text-slate-600">Waiting for an approver. The page is not public until it is approved.</p>
          )}
          {canApprove && (
            <>
              <button
                type="button"
                className="btn w-full"
                disabled={Boolean(busy) || !html}
                onClick={() => act("Publishing…", () => publishSite(site.id, "approve", "", revision.current), "Published. The public page now shows this version.")}
              >
                {site.published_html ? "Approve and publish changes" : "Approve and publish"}
              </button>
              {status === "in_review" && (
                <div className="flex gap-2">
                  <input className="input" placeholder="Note for the author" aria-label="Note for the author" value={note} onChange={(e) => setNote(e.target.value)} />
                  <button
                    type="button"
                    className="btn-secondary shrink-0"
                    disabled={Boolean(busy)}
                    onClick={() => act("Sending back…", () => publishSite(site.id, "request-changes", note), "Sent back to the author.")}
                  >
                    Send back
                  </button>
                </div>
              )}
              {site.published_html && (
                <button
                  type="button"
                  className="btn-secondary w-full"
                  disabled={Boolean(busy)}
                  onClick={() => act("Taking down…", () => publishSite(site.id, "unpublish"), "Taken down. The public address no longer shows this page.")}
                >
                  Take the public page down
                </button>
              )}
            </>
          )}
          {site.published_html && (
            <a className="btn-secondary w-full" href={`/s/${site.slug}`} target="_blank" rel="noreferrer">
              View the public page
            </a>
          )}
          {isOwner && (
            <form action={deleteSite} onSubmit={(e) => !window.confirm("Delete this page? This cannot be undone.") && e.preventDefault()}>
              <input type="hidden" name="id" value={site.id} />
              <button className="btn-danger w-full">Delete page</button>
            </form>
          )}
        </div>
      </aside>

      <section className="card flex min-h-0 flex-col overflow-hidden p-0">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2">
          {canEdit && (
            <label className="flex cursor-pointer items-center gap-1.5 text-sm text-slate-700">
              <input
                type="checkbox"
                className="accent-brand"
                checked={editing}
                onChange={(e) => {
                  setEditing(e.target.checked);
                  setSelectedMedia(null);
                  show(html);
                }}
              />
              Click to edit
            </label>
          )}
          <button type="button" className="btn-secondary !py-1" onClick={() => setNarrow((v) => !v)}>
            {narrow ? "Show computer size" : "Show phone size"}
          </button>
          {canEdit && (
            <button type="button" className="btn-secondary !py-1" onClick={undo} disabled={!history.length || Boolean(busy)}>
              Undo
            </button>
          )}
          <span className="ml-auto text-xs text-slate-500">
            {busy ? `${busy}${progress ? ` ${progress.toLocaleString()} characters` : ""}` : unsaved ? "Unsaved changes" : html ? "Saved" : ""}
          </span>
          {canEdit && (
            <button
              type="button"
              className="btn !py-1"
              disabled={Boolean(busy) || !unsaved}
              onClick={() => act("Saving…", async () => ({}), "Saved.")}
            >
              Save
            </button>
          )}
        </div>
        <div className="flex min-h-0 flex-1 justify-center bg-slate-200">
          {frameHtml ? (
            <iframe
              key={frameVersion}
              ref={frameRef}
              title={`Preview of ${site.name}`}
              // No same-origin access: the page cannot read anything from the hub.
              sandbox="allow-scripts"
              srcDoc={editing && canEdit ? withEditor(frameHtml) : frameHtml}
              className={`h-full bg-white ${narrow ? "w-[390px] max-w-full shadow-lg" : "w-full"}`}
            />
          ) : (
            <p className="m-auto max-w-sm p-6 text-center text-sm text-slate-600">
              {busy ?? "Nothing built yet."} {busy && "This usually takes under a minute."}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
