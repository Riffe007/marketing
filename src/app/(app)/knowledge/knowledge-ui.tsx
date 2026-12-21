import Link from "next/link";
import { AlertOctagon, CheckCircle2, CircleDashed, Loader2, XCircle, type LucideIcon } from "lucide-react";
import type { Ontology } from "@/lib/knowledge/ontology";

/*
 * Small pieces shared by the Knowledge tabs and the entity pages. Every status is an icon and
 * a word, never colour alone.
 */

type Tone = "ok" | "warn" | "bad" | "neutral";

const TONES: Record<Tone, string> = {
  ok: "text-emerald-700 bg-emerald-50 ring-emerald-200",
  warn: "text-amber-900 bg-amber-50 ring-amber-200",
  bad: "text-red-700 bg-red-50 ring-red-200",
  neutral: "text-slate-600 bg-slate-50 ring-slate-200",
};

export function Pill({ icon: Icon, label, tone, title, spin }: { icon: LucideIcon; label: string; tone: Tone; title?: string; spin?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ring-1 ring-inset ${TONES[tone]}`}
      title={title}
    >
      <Icon className={`size-3 ${spin ? "motion-safe:animate-spin" : ""}`} aria-hidden />
      {label}
    </span>
  );
}

/** A fact or a thing: confirmed by a person, or read by the AI and not yet checked. */
export function ReviewStatus({ status }: { status: string }) {
  if (status === "confirmed") return <Pill icon={CheckCircle2} label="Confirmed" tone="ok" title="Checked by a person" />;
  if (status === "rejected") return <Pill icon={XCircle} label="Rejected" tone="bad" title="Marked wrong; agents do not use it" />;
  return <Pill icon={CircleDashed} label="Unconfirmed" tone="warn" title="Read from a document by the AI and not yet checked" />;
}

/** Where a document is in having its facts read into the graph. */
export function GraphStatus({
  status,
  facts,
  error,
  parts = 0,
  progress = 0,
}: {
  status: string;
  facts: number;
  error?: string | null;
  parts?: number | null;
  progress?: number | null;
}) {
  // Long documents are read in parts, over several scheduler runs if need be.
  const partway = parts && progress && progress < parts ? ` (${progress} of ${parts} parts)` : "";
  switch (status) {
    case "running":
      return <Pill icon={Loader2} label={`Reading${partway}`} tone="neutral" spin />;
    case "done":
      return <Pill icon={CheckCircle2} label={`Read: ${facts} ${facts === 1 ? "fact" : "facts"}`} tone="ok" />;
    case "failed":
      return <Pill icon={AlertOctagon} label="Could not be read" tone="bad" title={error ?? undefined} />;
    default:
      return <Pill icon={CircleDashed} label={partway ? `Partly read${partway}` : "Waiting to be read"} tone="neutral" title={error ?? undefined} />;
  }
}

export const percent = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${Math.round(value * 100)}%`);

export function classLabel(ontology: Ontology, id: string) {
  return ontology.classes.get(id)?.label ?? id;
}

/** The class tree as <option>s, indented by depth, for class pickers. */
export function ClassOptions({ ontology, exclude }: { ontology: Ontology; exclude?: (id: string) => boolean }) {
  return (
    <>
      {ontology.tree().map(({ cls, depth }) =>
        exclude?.(cls.id) ? null : (
          <option key={cls.id} value={cls.id}>
            {"   ".repeat(depth)}
            {cls.label}
          </option>
        ),
      )}
    </>
  );
}

export function EntityLink({ id, name, cls }: { id: string; name: string; cls?: string }) {
  return (
    <span className="min-w-0">
      <Link href={`/knowledge/entities/${id}`} className="font-medium text-white hover:underline">
        {name}
      </Link>
      {cls && <span className="ml-1 text-xs text-slate-500">({cls})</span>}
    </span>
  );
}

/** A quote from a source document, shown as the reason a fact is believed. */
export function Evidence({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return <blockquote className="mt-1 border-l-2 border-slate-200 pl-2 text-xs italic text-slate-600">“{text}”</blockquote>;
}
