"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { StatusBadge } from "@/components/status-badge";
import { streamGenerate } from "@/lib/stream-client";
import { deleteContent, saveToGoogleDocs, setContentStatus, updateContent } from "../../actions";
import { sendTest } from "../../list-actions";

type Item = {
  id: string;
  channel: string;
  title: string;
  body: string;
  status: string;
  scheduled_for: string | null;
  review_note: string | null;
  publish_result: string | null;
  revision: number;
  list_id: string | null;
  send_started_at: string | null;
};

export type ListChoice = { id: string; name: string; people: number };

const QUICK_EDITS = ["Make it shorter", "Make it warmer", "Make it more direct", "Add a stronger call to action"];

/** ISO timestamp -> value for a datetime-local input, in the viewer's timezone. */
function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** `lists` is given only for emails and newsletters. */
type Props = { item: Item; isOwner: boolean; canApprove: boolean; lists?: ListChoice[]; googleDocs?: boolean };

export function Editor({ item, isOwner, canApprove, lists, googleDocs }: Props) {
  const router = useRouter();
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body);
  const [scheduledFor, setScheduledFor] = useState(() => toLocalInput(item.scheduled_for));
  const [listId, setListId] = useState(item.list_id ?? "");
  const [doc, setDoc] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [note, setNote] = useState("");
  const [refining, setRefining] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  const sending = Boolean(item.send_started_at) && item.status !== "posted";
  const locked = item.status === "posted" || sending;
  const canEdit = (isOwner || canApprove) && !locked;
  const wordsChanged = title !== item.title || body !== item.body || listId !== (item.list_id ?? "");
  const dirty = wordsChanged || scheduledFor !== toLocalInput(item.scheduled_for);

  const save = () =>
    updateContent(item.id, {
      title,
      body,
      scheduledFor: scheduledFor ? new Date(scheduledFor).toISOString() : null,
      ...(lists ? { listId: listId || null } : {}),
    });

  /** Saves any edits, then optionally moves the item to its next step. */
  function run(step: Parameters<typeof setContentStatus>[1] | null, done: string) {
    setNotice(null);
    startTransition(async () => {
      if (dirty && (canEdit || sending)) {
        const saved = await save();
        if (saved.error) return setNotice({ kind: "error", text: saved.error });
      }
      if (step) {
        // Approving names the revision on screen; if the approver just saved changes, the
        // database decides whether they may approve their own edit.
        const result = await setContentStatus(item.id, step, note, dirty && canEdit ? undefined : item.revision);
        if (result.error) return setNotice({ kind: "error", text: result.error });
      }
      setNotice({ kind: "ok", text: done });
      router.refresh();
    });
  }

  async function refine(text: string) {
    if (!text.trim() || refining) return;
    const original = body;
    setRefining(true);
    setNotice(null);
    try {
      await streamGenerate({ channel: item.channel, draft: original, instruction: text }, setBody);
      setInstruction("");
      setNotice({ kind: "ok", text: "Revised. Review it, then save." });
    } catch (error) {
      setBody(original);
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Revision failed" });
    } finally {
      setRefining(false);
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(body);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function toGoogleDocs() {
    setNotice(null);
    startTransition(async () => {
      const result = await saveToGoogleDocs(item.id);
      setDoc(result.url ?? null);
      setNotice(result.error ? { kind: "error", text: result.error } : { kind: "ok", text: `Saved as a Google Doc. ${result.note ?? ""}`.trim() });
    });
  }

  /** Sends the saved version to the person asking. */
  function test() {
    setNotice(null);
    startTransition(async () => {
      if (dirty && canEdit) {
        const saved = await save();
        if (saved.error) return setNotice({ kind: "error", text: saved.error });
        router.refresh();
      }
      const result = await sendTest(item.id);
      setNotice(result.error ? { kind: "error", text: result.error } : { kind: "ok", text: result.ok ?? "Test sent." });
    });
  }

  function remove() {
    if (!window.confirm("Delete this content? This cannot be undone.")) return;
    startTransition(() => deleteContent(item.id));
  }

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <StatusBadge status={item.status} scheduledFor={item.scheduled_for} />
        <span>
          {item.status === "draft" && "Only you can see this until you send it for approval."}
          {item.status === "in_review" && "Waiting for an approver. It will not go out until approved."}
          {item.status === "approved" &&
            (sending
              ? (item.publish_result ?? "Going out now. Large lists take a few minutes.")
              : item.scheduled_for
              ? "Approved. It goes out on its own at the scheduled time."
              : "Approved. Set a time to send it automatically, or post it yourself.")}
          {item.status === "posted" && (item.publish_result ?? "This has gone out.")}
        </span>
      </div>
      {item.review_note && item.status === "draft" && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Reviewer&apos;s note: {item.review_note}</p>
      )}
      {item.status === "approved" && wordsChanged && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You have changed the wording or the mailing list. Saving will send this back to draft, and it will need approving again.
        </p>
      )}

      <div>
        <label className="label" htmlFor="title">
          Title
        </label>
        <input id="title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} readOnly={!canEdit} />
      </div>

      <div>
        <label className="label" htmlFor="body">
          Content
        </label>
        <textarea
          id="body"
          className="input min-h-80 leading-relaxed"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          readOnly={!canEdit || refining}
        />
        <p className="hint text-right">{body.length} characters</p>
      </div>

      {canEdit && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
          <label className="label" htmlFor="instruction">
            Revise with AI
          </label>
          <div className="flex gap-2">
            <input
              id="instruction"
              className="input"
              placeholder="e.g. Mention that spouses are welcome"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void refine(instruction);
                }
              }}
              disabled={refining}
            />
            <button type="button" className="btn shrink-0" onClick={() => refine(instruction)} disabled={refining || !instruction.trim()}>
              {refining ? "Revising…" : "Revise"}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_EDITS.map((edit) => (
              <button key={edit} type="button" className="btn-secondary !py-1 !text-xs" onClick={() => refine(edit)} disabled={refining}>
                {edit}
              </button>
            ))}
          </div>
        </div>
      )}

      {lists && (
        <div className="space-y-2">
          <div className="max-w-md">
            <label className="label" htmlFor="list">
              Send to mailing list
            </label>
            <select id="list" className="input" value={listId} onChange={(e) => setListId(e.target.value)} disabled={!canEdit}>
              <option value="">No list (not sent by the hub)</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.people.toLocaleString("en-US")})
                </option>
              ))}
            </select>
            <p className="hint">Write {"{first_name}"} to greet each person by name. Start the text with &quot;Subject:&quot; to set the subject line.</p>
          </div>
          <button type="button" className="btn-secondary" onClick={test} disabled={pending || refining}>
            Send me a test
          </button>
        </div>
      )}

      <div className="max-w-xs">
        <label className="label" htmlFor="scheduled">
          Send or post at
        </label>
        <input
          id="scheduled"
          type="datetime-local"
          className="input"
          value={scheduledFor}
          onChange={(e) => setScheduledFor(e.target.value)}
          disabled={!(isOwner || canApprove) || item.status === "posted"}
        />
        <p className="hint">In your own time zone. Nothing goes out before it is approved, whatever time is set.</p>
      </div>

      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-md px-3 py-2 text-sm ${notice.kind === "error" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}
        >
          {notice.text}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
        {(canEdit || sending) && (
          <button type="button" className="btn-secondary" onClick={() => run(null, "Saved.")} disabled={pending || refining || !dirty}>
            {pending ? "Working…" : "Save changes"}
          </button>
        )}
        {isOwner && item.status === "draft" && (
          <button type="button" className="btn" onClick={() => run("submit", "Sent for approval.")} disabled={pending || refining}>
            Send for approval
          </button>
        )}
        {isOwner && item.status === "in_review" && (
          <button type="button" className="btn-secondary" onClick={() => run("withdraw", "Withdrawn. It is a draft again.")} disabled={pending}>
            Withdraw
          </button>
        )}
        {canApprove && (item.status === "in_review" || item.status === "draft") && (
          <button type="button" className="btn" onClick={() => run("approve", "Approved.")} disabled={pending || refining}>
            Approve
          </button>
        )}
        {canApprove && (item.status === "in_review" || item.status === "approved") && (
          <>
            <input
              className="input w-56"
              placeholder="Note for the author"
              aria-label="Note for the author"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button type="button" className="btn-secondary" onClick={() => run("request-changes", "Sent back to the author.")} disabled={pending}>
              Send back
            </button>
          </>
        )}
        {(isOwner || canApprove) && item.status === "approved" && !item.list_id && (
          <button type="button" className="btn-secondary" onClick={() => run("posted", "Marked as posted.")} disabled={pending}>
            I posted this myself
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={copy}>
          {copied ? "Copied" : "Copy content"}
        </button>
        {googleDocs && (
          <button type="button" className="btn-secondary" onClick={toGoogleDocs} disabled={pending || refining || dirty} title={dirty ? "Save your changes first" : undefined}>
            Save to Google Docs
          </button>
        )}
        {doc && (
          <a className="text-sm underline" href={doc} target="_blank" rel="noreferrer">
            Open the Google Doc
          </a>
        )}
        {isOwner && !locked && (
          <button type="button" className="btn-danger ml-auto" onClick={remove} disabled={pending}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
