import Link from "next/link";
import { Search } from "lucide-react";
import { Panel, StatTile } from "@/components/charts/figures";
import type { requireProfile } from "@/lib/auth";
import type { Ontology } from "@/lib/knowledge/ontology";
import { findEntities } from "@/lib/knowledge/search";
import { ClassOptions, classLabel, EntityLink, ReviewStatus } from "./knowledge-ui";

type Supabase = Awaited<ReturnType<typeof requireProfile>>["supabase"];

const PAGE_SIZE = 50;

type EntityRow = { id: string; name: string; class_id: string; status: "extracted" | "confirmed"; aliases: string[]; facts: number; documents: number };

export async function GraphTab({
  supabase,
  ontology,
  q,
  classFilter,
  statusFilter,
  page,
}: {
  supabase: Supabase;
  ontology: Ontology;
  q: string;
  classFilter: string;
  statusFilter: string;
  page: number;
}) {
  const classIds = classFilter && ontology.classes.has(classFilter) ? ontology.descendants(classFilter) : null;
  const status = statusFilter === "confirmed" ? "confirmed" : statusFilter === "unconfirmed" ? "extracted" : null;

  // Counts come from the kg_entity_stats view, so nothing is read row by row.
  const [{ count: entityCount }, { count: factTotal }, { count: confirmed }, { count: docsRead }] = await Promise.all([
    supabase.from("kg_entities").select("id", { count: "exact", head: true }),
    supabase.from("kg_relations").select("id", { count: "exact", head: true }).neq("status", "rejected"),
    supabase.from("kg_relations").select("id", { count: "exact", head: true }).eq("status", "confirmed"),
    supabase.from("kb_documents").select("id", { count: "exact", head: true }).eq("graph_status", "done"),
  ]);
  const facts = factTotal ?? 0;
  const confirmedFacts = confirmed ?? 0;

  // A search ranks by name first, then by meaning; without one, the most connected come first.
  let rows: EntityRow[] = [];
  let total = 0;
  let searchProblem: string | null = null;
  if (q) {
    let byName = supabase
      .from("kg_entity_stats")
      .select("id, name, class_id, status, aliases, facts, documents")
      .ilike("name", `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
      .limit(20);
    if (classIds) byName = byName.in("class_id", classIds);
    if (status) byName = byName.eq("status", status);
    const { data: named } = await byName;
    let similarIds: string[] = [];
    try {
      similarIds = (await findEntities(supabase, q, { count: 30, classIds: classIds ?? undefined, minSimilarity: 0.25 }))
        .filter((e) => !status || e.status === status)
        .map((e) => e.id);
    } catch (error) {
      console.error("[knowledge] graph search by meaning failed", error);
      searchProblem = "Search by meaning is not available just now, so only names containing your words are shown.";
    }
    const { data: similar } = similarIds.length
      ? await supabase.from("kg_entity_stats").select("id, name, class_id, status, aliases, facts, documents").in("id", similarIds)
      : { data: [] };
    // Meaning matches keep their similarity order.
    const order = new Map(similarIds.map((id, i) => [id, i]));
    const bySimilarity = ((similar ?? []) as EntityRow[]).sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
    const seen = new Set<string>();
    rows = [...((named ?? []) as EntityRow[]), ...bySimilarity].filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
    total = rows.length;
  } else {
    let query = supabase
      .from("kg_entity_stats")
      .select("id, name, class_id, status, aliases, facts, documents", { count: "exact" })
      .order("facts", { ascending: false })
      .order("name")
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (classIds) query = query.in("class_id", classIds);
    if (status) query = query.eq("status", status);
    const { data, count } = await query;
    rows = (data ?? []) as EntityRow[];
    total = count ?? 0;
  }

  const pages = q ? 1 : Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageLink = (n: number) => {
    const params = new URLSearchParams({ tab: "graph" });
    if (classFilter) params.set("class", classFilter);
    if (statusFilter) params.set("status", statusFilter);
    if (n > 1) params.set("page", String(n));
    return `/knowledge?${params}`;
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Things" value={entityCount ?? 0} note="Programs, benefits, organizations…" />
        <StatTile label="Facts" value={facts} note="Links between things, not counting rejected ones" />
        <StatTile
          label="Confirmed"
          value={facts ? (confirmedFacts / facts) * 100 : null}
          format="pct"
          note={`${confirmedFacts} checked by a person`}
        />
        <StatTile label="Documents read" value={docsRead ?? 0} note="Read by the AI for facts" />
      </div>

      <form action="/knowledge" className="flex flex-wrap items-end gap-3" role="search">
        <input type="hidden" name="tab" value="graph" />
        <div className="min-w-56 flex-1">
          <label className="label" htmlFor="graph-q">
            Search
          </label>
          <input id="graph-q" name="q" className="input" defaultValue={q} placeholder="e.g. help with a disability claim" />
        </div>
        <div>
          <label className="label" htmlFor="graph-class">
            Class
          </label>
          <select id="graph-class" name="class" className="input" defaultValue={classFilter}>
            <option value="">All classes</option>
            <ClassOptions ontology={ontology} />
          </select>
        </div>
        <div>
          <label className="label" htmlFor="graph-status">
            Status
          </label>
          <select id="graph-status" name="status" className="input" defaultValue={statusFilter}>
            <option value="">All</option>
            <option value="confirmed">Confirmed</option>
            <option value="unconfirmed">Unconfirmed</option>
          </select>
        </div>
        <button className="btn">
          <Search className="size-4" aria-hidden />
          Search
        </button>
        {(q || classFilter || statusFilter) && (
          <Link href="/knowledge?tab=graph" className="btn-ghost">
            Clear
          </Link>
        )}
      </form>
      <p className="hint -mt-4">Search finds things by meaning as well as by name. A class includes the classes under it.</p>

      {searchProblem && (
        <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {searchProblem}
        </p>
      )}

      <Panel
        title={q ? `Results for “${q}”` : "Things in the graph"}
        flush
        action={<span className="text-xs text-slate-500">{q ? "Best match first" : "Most facts first"}</span>}
      >
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[40rem]">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Class</th>
                  <th>Status</th>
                  <th className="num">Facts</th>
                  <th className="num">Source documents</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="max-w-80">
                      <EntityLink id={e.id} name={e.name} />
                      {e.aliases?.length > 0 && <p className="truncate text-xs text-slate-500">Also: {e.aliases.join(", ")}</p>}
                    </td>
                    <td className="text-slate-600">{classLabel(ontology, e.class_id)}</td>
                    <td>
                      <ReviewStatus status={e.status} />
                    </td>
                    <td className="num text-white">{e.facts}</td>
                    <td className="num">{e.documents}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-10 text-center text-sm text-slate-500">
            {q || classFilter || statusFilter
              ? "Nothing matches. Try other words or clear the filters."
              : "The graph is empty. Things appear here once documents have been read for facts."}
          </p>
        )}
      </Panel>

      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm text-slate-500">
          <span>
            Page {page} of {pages} · {total} things
          </span>
          <span className="flex gap-2">
            {page > 1 && (
              <Link href={pageLink(page - 1)} className="btn-secondary">
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={pageLink(page + 1)} className="btn-secondary">
                Next
              </Link>
            )}
          </span>
        </nav>
      )}
    </div>
  );
}
