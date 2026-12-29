"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { deleteMedia } from "@/app/(app)/actions";
import type { MediaView } from "@/lib/media";

type Option = { id: string; label: string };

type Props = {
  kind: "image" | "video";
  models: Option[];
  sizes: readonly Option[];
  /** Clip lengths in seconds; videos only. */
  lengths?: readonly string[];
  items: MediaView[];
};

const COPY = {
  image: {
    endpoint: "/api/images",
    promptLabel: "Describe the image",
    placeholder: "e.g. A warm, candid photo of a veteran shaking hands with an employer at a job fair, natural light",
    referenceHelp: "Optional. The image is changed or restyled according to your description.",
    button: "Create image",
    working: "Creating… this can take up to a minute",
    empty: "Your images will appear here.",
    noModel: "No image model is set up yet. An admin can add one under Models.",
  },
  video: {
    endpoint: "/api/videos",
    promptLabel: "Describe the video",
    placeholder: "e.g. A slow pan across a community hall as veterans and families arrive for a workshop, hopeful mood",
    referenceHelp: "Optional. The image becomes the opening frame of the video.",
    button: "Create video",
    working: "Starting…",
    empty: "Your videos will appear here.",
    noModel: "No video model is set up yet. An admin can add one under Models.",
  },
};

/** Asks the server about a video in progress until it is finished, then refreshes the page. */
function VideoProgress({ id }: { id: string }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch(`/api/videos/${id}`);
        const data = await res.json();
        if (stopped) return;
        if (data.item?.status && data.item.status !== "processing") return router.refresh();
      } catch {
        // A failed check is retried on the next tick.
      }
      if (!stopped) timer = setTimeout(check, 6000);
    };
    let timer = setTimeout(check, 3000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, router]);

  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-slate-100 p-4 text-center text-sm text-slate-600">
      <span>Making your video…</span>
      <span className="text-xs text-slate-500">This takes a few minutes. You can leave this page and come back.</span>
    </div>
  );
}

export function MediaStudio({ kind, models, sizes, lengths, items }: Props) {
  const copy = COPY[kind];
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  /** Turns a rough idea in the box into a scene the video model can film. */
  async function writeScene() {
    const form = formRef.current!;
    const box = form.elements.namedItem("prompt") as HTMLTextAreaElement;
    setWriting(true);
    setError(null);
    try {
      const res = await fetch("/api/videos/describe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea: box.value, seconds: new FormData(form).get("seconds") }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.text) throw new Error(data?.error ?? `The request failed (${res.status}).`);
      box.value = data.text;
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request failed.");
    } finally {
      setWriting(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(copy.endpoint, { method: "POST", body: new FormData(form) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? `The request failed (${res.status}).`);
      form.reset();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
      <form ref={formRef} onSubmit={submit} className="card h-fit space-y-4">
        {models.length === 0 && (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {copy.noModel}
          </p>
        )}
        <div>
          <label className="label" htmlFor="prompt">
            {copy.promptLabel}
          </label>
          <textarea id="prompt" name="prompt" className="input min-h-32" placeholder={copy.placeholder} required readOnly={writing} />
          {kind === "video" && (
            <>
              <button type="button" className="btn-secondary mt-2 !py-1 !text-xs" onClick={writeScene} disabled={writing || busy}>
                {writing ? "Writing…" : "Write the scene for me"}
              </button>
              <p className="hint">Type a rough idea, and the hub&apos;s writing AI turns it into a full scene you can edit.</p>
            </>
          )}
        </div>
        <div>
          <label className="label" htmlFor="image">
            Start from an image
          </label>
          <input
            id="image"
            name="image"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="block w-full text-sm text-slate-600 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium"
          />
          <p className="hint">{copy.referenceHelp} PNG, JPEG or WebP under 4 MB.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="size">
              Shape
            </label>
            <select id="size" name="size" className="input">
              {sizes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          {lengths && (
            <div>
              <label className="label" htmlFor="seconds">
                Length
              </label>
              <select id="seconds" name="seconds" className="input">
                {lengths.map((s) => (
                  <option key={s} value={s}>
                    {s} seconds
                  </option>
                ))}
              </select>
            </div>
          )}
          {models.length > 1 && (
            <div className={lengths ? "col-span-2" : ""}>
              <label className="label" htmlFor="modelId">
                Model
              </label>
              <select id="modelId" name="modelId" className="input">
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <button className="btn w-full" disabled={busy || writing || models.length === 0}>
          {busy ? copy.working : copy.button}
        </button>
        <p className="hint">
          Do not use real people&apos;s names or photos without a signed release. Check every result
          before sharing it.
        </p>
      </form>

      {items.length === 0 ? (
        <div className="card flex min-h-64 items-center justify-center text-sm text-slate-500">{copy.empty}</div>
      ) : (
        <ul className="grid h-fit gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <li key={item.id} className="card overflow-hidden p-0">
              {item.status === "processing" ? (
                <VideoProgress id={item.id} />
              ) : item.status === "failed" || !item.url ? (
                <div className="flex aspect-video items-center justify-center bg-red-50 p-4 text-center text-sm text-red-700">
                  {item.error ?? "This could not be made."}
                </div>
              ) : kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived storage links
                <img src={item.url} alt={item.prompt} className="w-full bg-slate-100 object-contain" />
              ) : (
                <video src={item.url} controls preload="metadata" className="w-full bg-black" />
              )}
              <div className="space-y-2 p-3">
                <p className="line-clamp-3 text-sm text-slate-700">{item.prompt}</p>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="mr-auto truncate">{item.model_label}</span>
                  {item.url && (
                    <a className="btn-secondary !py-1 !text-xs" href={item.url} download target="_blank" rel="noreferrer">
                      Download
                    </a>
                  )}
                  <form action={deleteMedia}>
                    <input type="hidden" name="id" value={item.id} />
                    <button className="btn-danger !py-1 !text-xs">Delete</button>
                  </form>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
