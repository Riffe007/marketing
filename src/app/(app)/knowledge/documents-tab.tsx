import { RotateCcw } from "lucide-react";
import type { requireProfile } from "@/lib/auth";
import Link from "next/link";
import { googleAccount } from "@/lib/google";
import { addKnowledge, deleteKnowledge, importGoogleDocs, importWebPages } from "../actions";
import { rereadDocument } from "../knowledge-actions";
import { GraphStatus } from "./knowledge-ui";

type Supabase = Awaited<ReturnType<typeof requireProfile>>["supabase"];

/** savivets.org pages with SAVI's programs, results and contact details. */
const SAVI_PAGES = [
  "https://savivets.org/",
  "https://savivets.org/about-us/",
  "https://savivets.org/directors/",
  "https://savivets.org/programs/",
  "https://savivets.org/savi-transition-incubator/",
  "https://savivets.org/savi-benefits/",
  "https://savivets.org/savi-tech/",
  "https://savivets.org/veterans/",
  "https://savivets.org/organizations/",
  "https://savivets.org/partner/",
  "https://savivets.org/donate/",
  "https://savivets.org/where-your-money-goes/",
  "https://savivets.org/get-involved/",
  "https://savivets.org/get-in-touch/",
  "https://savivets.org/events/",
];

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });

export async function DocumentsTab({ supabase, isAdmin }: { supabase: Supabase; isAdmin: boolean }) {
  const [{ data: docs }, { data: facts }, google] = await Promise.all([
    supabase
      .from("kb_documents")
      .select("id, title, created_at, graph_status, graph_error, graph_parts, graph_progress, kb_chunks(count)")
      .order("created_at", { ascending: false }),
    // Facts per document, for "Read: N facts" (the view leaves out rejected ones).
    supabase.from("kg_document_stats").select("document_id, facts"),
    // Only the account's address is shown, so people know who to share a Doc with.
    isAdmin ? googleAccount().then((a) => a?.accountName ?? null) : null,
  ]);
  const factsPerDoc = new Map((facts ?? []).map((f) => [f.document_id as string, f.facts as number]));

  return (
    <div className={`grid gap-6 ${isAdmin ? "lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]" : ""}`}>
      {isAdmin && (
        <form action={addKnowledge} className="card h-fit space-y-4">
          <h2 className="font-semibold text-brand">Add a document</h2>
          <div>
            <label className="label" htmlFor="title">
              Title
            </label>
            <input id="title" name="title" className="input" placeholder="e.g. SAVI brand voice guide" />
          </div>
          <div>
            <label className="label" htmlFor="text">
              Paste text
            </label>
            <textarea id="text" name="text" className="input min-h-40" />
          </div>
          <div>
            <label className="label" htmlFor="file">
              Or upload a text file
            </label>
            <input
              id="file"
              name="file"
              type="file"
              accept=".txt,.md,.markdown,.csv,text/plain,text/markdown"
              className="block w-full text-sm text-slate-600 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium"
            />
            <p className="hint">Plain text or Markdown, up to about 1 MB. For a PDF or Word file, paste its text.</p>
          </div>
          <button className="btn">Add to knowledge base</button>
        </form>
      )}
      {isAdmin && (
        <form action={importGoogleDocs} className="card h-fit space-y-4 lg:col-start-1">
          <h2 className="font-semibold text-brand">Add Google Docs</h2>
          {google ? (
            <>
              <div>
                <label className="label" htmlFor="links">
                  Links, one per line
                </label>
                <textarea id="links" name="links" className="input min-h-20 text-sm" placeholder="https://docs.google.com/document/d/…" required />
                <p className="hint">The hub reads as {google}, so share each Doc with that address first. Adding a Doc again replaces the earlier copy.</p>
              </div>
              <button className="btn">Add Docs</button>
            </>
          ) : (
            <p className="text-sm text-slate-600">
              <Link className="underline" href="/setup?open=google#google">
                Connect Google
              </Link>{" "}
              to add Docs by pasting their links.
            </p>
          )}
        </form>
      )}
      {isAdmin && (
        <form action={importWebPages} className="card h-fit space-y-4 lg:col-start-1">
          <h2 className="font-semibold text-brand">Import from the website</h2>
          <div>
            <label className="label" htmlFor="urls">
              Web addresses, one per line
            </label>
            <textarea id="urls" name="urls" className="input min-h-40 font-mono text-sm" defaultValue={SAVI_PAGES.join("\n")} />
            <p className="hint">
              Up to 20 public pages. Importing a page again replaces the earlier copy, so re-import after the website changes
              (events, program status).
            </p>
          </div>
          <button className="btn">Import pages</button>
        </form>
      )}

      <div className={`card h-fit ${isAdmin ? "lg:col-start-2 lg:row-span-3 lg:row-start-1" : ""}`}>
        <h2 className="font-semibold text-brand">Documents</h2>
        <p className="mt-1 text-xs text-slate-500">
          After a document is added, the AI reads it for facts (what each program offers, who it serves, what it requires) and
          adds them to the graph. That happens in the background within about 10 minutes.
        </p>
        {!docs?.length ? (
          <p className="mt-3 text-sm text-slate-500">
            No documents yet. {isAdmin ? "Add the first one to ground drafts in SAVI's own material." : "An admin can add them."}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-200">
            {docs.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-900">{doc.title}</p>
                  <p className="text-xs text-slate-500">
                    Added {date.format(new Date(doc.created_at))} ·{" "}
                    {(doc.kb_chunks as unknown as { count: number }[])[0]?.count ?? 0} sections
                  </p>
                  <div className="mt-1.5">
                    <GraphStatus status={doc.graph_status} facts={factsPerDoc.get(doc.id) ?? 0} error={doc.graph_error} parts={doc.graph_parts} progress={doc.graph_progress} />
                  </div>
                  {doc.graph_status === "failed" && doc.graph_error && (
                    <p className="mt-1 text-xs text-red-700">{doc.graph_error}</p>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex items-center gap-2">
                    {(doc.graph_status === "done" || doc.graph_status === "failed") && (
                      <form action={rereadDocument}>
                        <input type="hidden" name="id" value={doc.id} />
                        <input type="hidden" name="returnTo" value="/knowledge" />
                        <button className="btn-ghost" title="Read this document for facts again. It will be read within 10 minutes.">
                          <RotateCcw className="size-4" aria-hidden />
                          Read again
                        </button>
                      </form>
                    )}
                    <form action={deleteKnowledge}>
                      <input type="hidden" name="id" value={doc.id} />
                      <button className="btn-danger">Remove</button>
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
