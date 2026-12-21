import Link from "next/link";
import { Check, Info, X } from "lucide-react";
import { Panel } from "@/components/charts/figures";
import type { requireProfile } from "@/lib/auth";
import type { Ontology } from "@/lib/knowledge/ontology";
import { reviewFacts } from "../knowledge-actions";
import { SelectAllBox } from "./graph-controls";
import { classLabel, EntityLink, Evidence, percent } from "./knowledge-ui";

type Supabase = Awaited<ReturnType<typeof requireProfile>>["supabase"];

const PAGE_SIZE = 50;

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });

type End = { id: string; name: string; class_id: string } | null;

export async function ReviewTab({
  supabase,
  ontology,
  isAdmin,
  page,
}: {
  supabase: Supabase;
  ontology: Ontology;
  isAdmin: boolean;
  page: number;
}) {
  const { data, count } = await supabase
    .from("kg_relations")
    .select(
      "id, property_id, confidence, evidence, created_at, subject:kg_entities!kg_relations_subject_id_fkey(id, name, class_id), object:kg_entities!kg_relations_object_id_fkey(id, name, class_id), document:kb_documents(id, title)",
      { count: "exact" },
    )
    .eq("status", "extracted")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  const facts = data ?? [];
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const returnTo = `/knowledge?tab=review${page > 1 ? `&page=${page}` : ""}`;

  const intro = (
    <p className="flex items-start gap-2 text-sm text-slate-600">
      <Info className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden />
      <span>
        These facts were read from SAVI&apos;s documents by the AI and no one has checked them yet. Agents still use them, marked
        &ldquo;unconfirmed&rdquo;. Confirming one tells agents a person agrees; rejecting one stops agents using it and keeps it from
        coming back when the document is read again.
        {!isAdmin && " Only admins can confirm or reject facts; this list is here so you can see what is waiting."}
      </span>
    </p>
  );

  const table = (
    <div className="overflow-x-auto">
      <table className="data-table min-w-[48rem]">
        <thead>
          <tr>
            {isAdmin && (
              <th className="w-8">
                <SelectAllBox label="Tick every fact on this page" />
              </th>
            )}
            <th>Fact</th>
            <th>Source</th>
            <th className="num">Confidence</th>
            {isAdmin && <th className="w-44">Decide</th>}
          </tr>
        </thead>
        <tbody>
          {facts.map((f) => {
            const s = f.subject as unknown as End;
            const o = f.object as unknown as End;
            const doc = f.document as unknown as { id: string; title: string } | null;
            const label = ontology.properties.get(f.property_id)?.label ?? f.property_id;
            return (
              <tr key={f.id}>
                {isAdmin && (
                  <td>
                    <input type="checkbox" name="id" value={f.id} aria-label={`Tick: ${s?.name} ${label} ${o?.name}`} className="size-4 accent-[#1f7fd1]" />
                  </td>
                )}
                <td className="max-w-[28rem]">
                  <p className="text-sm">
                    {s ? <EntityLink id={s.id} name={s.name} cls={classLabel(ontology, s.class_id)} /> : "?"}
                    <span className="mx-1.5 text-slate-500">—{label}→</span>
                    {o ? <EntityLink id={o.id} name={o.name} cls={classLabel(ontology, o.class_id)} /> : "?"}
                  </p>
                  <Evidence text={f.evidence} />
                </td>
                <td className="max-w-56 text-xs text-slate-500">
                  <p className="truncate" title={doc?.title}>
                    {doc?.title ?? "Entered by hand"}
                  </p>
                  <p>{when.format(new Date(f.created_at))}</p>
                </td>
                <td className="num">{percent(f.confidence)}</td>
                {isAdmin && (
                  <td>
                    <div className="flex gap-1.5">
                      <button className="btn-secondary px-2" name="decide" value={`confirm:${f.id}`}>
                        <Check className="size-4" aria-hidden />
                        Confirm
                      </button>
                      <button className="btn-ghost px-2" name="decide" value={`reject:${f.id}`}>
                        <X className="size-4" aria-hidden />
                        Reject
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      {intro}
      <Panel
        title={`Waiting for review${count ? ` (${count})` : ""}`}
        flush
        action={<span className="text-xs text-slate-500">Newest first</span>}
      >
        {!facts.length ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">
            Nothing is waiting. New facts appear here after documents are read.
          </p>
        ) : isAdmin ? (
          // One form for the whole page: each row's buttons act on that fact, the buttons below on the ticked ones.
          <form action={reviewFacts}>
            <input type="hidden" name="returnTo" value={returnTo} />
            {table}
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
              <span className="text-xs text-slate-500">With the ticked facts:</span>
              <button className="btn" name="decide" value="confirm">
                <Check className="size-4" aria-hidden />
                Confirm ticked
              </button>
              <button className="btn-secondary" name="decide" value="reject">
                <X className="size-4" aria-hidden />
                Reject ticked
              </button>
            </div>
          </form>
        ) : (
          table
        )}
      </Panel>

      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm text-slate-500">
          <span>
            Page {page} of {pages}
          </span>
          <span className="flex gap-2">
            {page > 1 && (
              <Link href={`/knowledge?tab=review${page > 2 ? `&page=${page - 1}` : ""}`} className="btn-secondary">
                Newer
              </Link>
            )}
            {page < pages && (
              <Link href={`/knowledge?tab=review&page=${page + 1}`} className="btn-secondary">
                Older
              </Link>
            )}
          </span>
        </nav>
      )}
    </div>
  );
}
