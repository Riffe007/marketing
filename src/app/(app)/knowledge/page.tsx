import { requireProfile } from "@/lib/auth";
import { addKnowledge, deleteKnowledge } from "../actions";
import { can } from "@/lib/policy";

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });

export default async function KnowledgePage({ searchParams }: PageProps<"/knowledge">) {
  const { supabase, profile } = await requireProfile();
  const { error, added } = await searchParams;
  const isAdmin = can(profile, "knowledge.manage");

  const { data: docs } = await supabase
    .from("kb_documents")
    .select("id, title, created_at, kb_chunks(count)")
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Knowledge base</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          Documents here are what drafts draw their SAVI-specific facts from: mission and brand
          voice, program descriptions, event details, approved wording about benefits.
        </p>
      </div>

      {typeof error === "string" && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {added && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Document added. New drafts can use it straight away.
        </p>
      )}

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

        <div className="card h-fit">
          <h2 className="font-semibold text-brand">Documents</h2>
          {!docs?.length ? (
            <p className="mt-3 text-sm text-slate-500">
              No documents yet.{" "}
              {isAdmin ? "Add the first one to ground drafts in SAVI's own material." : "An admin can add them."}
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-200">
              {docs.map((doc) => (
                <li key={doc.id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-slate-900">{doc.title}</p>
                    <p className="text-xs text-slate-500">
                      Added {date.format(new Date(doc.created_at))} ·{" "}
                      {(doc.kb_chunks as unknown as { count: number }[])[0]?.count ?? 0} sections
                    </p>
                  </div>
                  {isAdmin && (
                    <form action={deleteKnowledge}>
                      <input type="hidden" name="id" value={doc.id} />
                      <button className="btn-danger">Remove</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
