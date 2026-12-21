import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, ChevronRight, ExternalLink, Trash2, X } from "lucide-react";
import { Panel } from "@/components/charts/figures";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { loadOntology, type OntoProperty } from "@/lib/knowledge/ontology";
import { neighbourhood, type Fact } from "@/lib/knowledge/search";
import { can } from "@/lib/policy";
import { confirmEntity, deleteEntity, reviewFacts, updateEntity } from "../../../knowledge-actions";
import { AddFactForm, ConfirmSubmit, MergeForm, type FactPropertyOption } from "../../graph-controls";
import { classLabel, EntityLink, Evidence, percent, ReviewStatus } from "../../knowledge-ui";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The part of a passage around the first place it names the thing, so the mention is visible. */
function excerpt(content: string, names: string[], size = 320) {
  const lower = content.toLowerCase();
  const at = names.map((n) => lower.indexOf(n.toLowerCase())).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - Math.floor(size / 3));
  const text = content.slice(start, start + size).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${text}${start + size < content.length ? "…" : ""}`;
}

type Group = { label: string; facts: Fact[] };

function groupFacts(facts: Fact[], labelOf: (f: Fact) => string): Group[] {
  const groups = new Map<string, Fact[]>();
  for (const f of facts) groups.set(labelOf(f), [...(groups.get(labelOf(f)) ?? []), f]);
  return [...groups.entries()].map(([label, list]) => ({ label, facts: list })).sort((a, b) => a.label.localeCompare(b.label));
}

export default async function EntityPage({ params, searchParams }: PageProps<"/knowledge/entities/[id]">) {
  const { id } = await params;
  const query = await searchParams;
  if (!UUID.test(id)) notFound();
  const { supabase, profile } = await requireProfile();
  const isAdmin = can(profile, "knowledge.manage");

  const [{ data: entity }, ontology] = await Promise.all([
    supabase
      .from("kg_entities")
      .select("id, class_id, name, aliases, description, attributes, status, created_at, updated_at")
      .eq("id", id)
      .maybeSingle(),
    loadOntology(supabase),
  ]);
  if (!entity) notFound();

  const [factsResult, { data: mentionRows, count: mentionCount }] = await Promise.all([
    neighbourhood(supabase, id, 1, 300).then(
      (facts) => ({ facts, error: null as string | null }),
      (error: unknown) => ({ facts: [] as Fact[], error: error instanceof Error ? error.message : "Could not load the facts." }),
    ),
    supabase
      .from("kg_mentions")
      .select("chunk_id, kb_chunks(id, content, document_id, kb_documents(title))", { count: "exact" })
      .eq("entity_id", id)
      .order("chunk_id")
      .limit(8),
  ]);
  // Only the facts that touch this thing (depth 1 can include none further out, but be sure).
  const facts = factsResult.facts.filter((f) => f.subject_id === id || f.object_id === id);

  const outgoing = groupFacts(
    facts.filter((f) => f.subject_id === id),
    (f) => f.property_label,
  );
  const incoming = groupFacts(
    facts.filter((f) => f.object_id === id),
    (f) => ontology.properties.get(f.property_id)?.inverse_label ?? f.property_label,
  );

  // The class and everything above it, for the breadcrumb: Thing › Offering › Program.
  const ancestors: { id: string; label: string }[] = [];
  for (let c = ontology.classes.get(entity.class_id); c && ancestors.length < 32; c = c.parent_id ? ontology.classes.get(c.parent_id) : undefined) {
    ancestors.unshift({ id: c.id, label: c.label });
  }

  const attributeProps = [...ontology.properties.values()].filter((p) => p.kind === "data" && ontology.isA(entity.class_id, p.domain_id));
  const attributes = Object.entries((entity.attributes ?? {}) as Record<string, string | number>);

  const objectProps = [...ontology.properties.values()].filter((p) => p.kind === "object" && p.range_id);
  const outgoingOptions: FactPropertyOption[] = objectProps
    .filter((p) => ontology.isA(entity.class_id, p.domain_id))
    .map((p) => ({ id: p.id, label: p.label, otherClassIds: [p.range_id!], otherClassLabel: classLabel(ontology, p.range_id!) }));
  // A two-way link already reads the same from either side, so it is only offered once.
  const incomingOptions: FactPropertyOption[] = objectProps
    .filter((p) => !p.is_symmetric && ontology.isA(entity.class_id, p.range_id!))
    .map((p) => ({ id: p.id, label: p.inverse_label ?? p.label, otherClassIds: [p.domain_id], otherClassLabel: classLabel(ontology, p.domain_id) }));

  const returnTo = `/knowledge/entities/${id}`;
  const names = [entity.name, ...(entity.aliases ?? [])];

  const factList = (groups: Group[], direction: "out" | "in") =>
    groups.map((g) => (
      <div key={`${direction}-${g.label}`} className="py-3 first:pt-0 last:pb-0">
        <h3 className="eyebrow">{direction === "out" ? g.label : `${g.label} (from the other side)`}</h3>
        <ul className="mt-2 space-y-3">
          {g.facts.map((f) => {
            const otherId = direction === "out" ? f.object_id : f.subject_id;
            const otherName = direction === "out" ? f.object_name : f.subject_name;
            const otherClass = direction === "out" ? f.object_class : f.subject_class;
            return (
              <li key={f.relation_id} className="flex flex-wrap items-start gap-x-3 gap-y-1">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <EntityLink id={otherId} name={otherName} cls={classLabel(ontology, otherClass)} />
                    <ReviewStatus status={f.status} />
                    {f.confidence !== null && <span className="text-xs text-slate-500">{percent(f.confidence)} sure</span>}
                  </div>
                  <Evidence text={f.evidence} />
                  <p className="mt-0.5 text-xs text-slate-500">{f.document_title ? `From “${f.document_title}”` : "Entered by hand"}</p>
                </div>
                {isAdmin && (
                  <form action={reviewFacts} className="flex gap-1">
                    <input type="hidden" name="returnTo" value={returnTo} />
                    {f.status !== "confirmed" && (
                      <button className="btn-ghost px-2 text-xs" name="decide" value={`confirm:${f.relation_id}`}>
                        <Check className="size-3.5" aria-hidden />
                        Confirm
                      </button>
                    )}
                    <button className="btn-ghost px-2 text-xs" name="decide" value={`reject:${f.relation_id}`}>
                      <X className="size-3.5" aria-hidden />
                      Reject
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    ));

  return (
    <div className="space-y-6">
      <div>
        <Link href="/knowledge?tab=graph" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
          <ArrowLeft className="size-3.5" aria-hidden />
          Knowledge graph
        </Link>
        <nav aria-label="Class" className="mt-3 flex flex-wrap items-center gap-1 text-xs text-slate-500">
          {ancestors.map((a, i) => (
            <span key={a.id} className="inline-flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3" aria-hidden />}
              <Link href={`/knowledge?tab=graph&class=${a.id}`} className="hover:text-slate-800 hover:underline">
                {a.label}
              </Link>
            </span>
          ))}
        </nav>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h2 className="font-display text-xl font-semibold text-white sm:text-2xl">{entity.name}</h2>
          <ReviewStatus status={entity.status} />
          {isAdmin && entity.status !== "confirmed" && (
            <form action={confirmEntity}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <button className="btn-secondary">
                <Check className="size-4" aria-hidden />
                Confirm
              </button>
            </form>
          )}
        </div>
        {entity.aliases?.length > 0 && <p className="mt-1 text-sm text-slate-500">Also called: {entity.aliases.join(", ")}</p>}
      </div>

      <Notice ok={query.ok} error={query.error} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <div className="space-y-6">
          <Panel title="What we know" action={<span className="text-xs text-slate-500">{facts.length} facts</span>}>
            {factsResult.error ? (
              <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                {factsResult.error}
              </p>
            ) : facts.length ? (
              <div className="divide-y divide-slate-200">
                {factList(outgoing, "out")}
                {factList(incoming, "in")}
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                No facts yet.{isAdmin ? " Add one on the right, or wait for more documents to be read." : ""}
              </p>
            )}
            <p className="hint mt-4">
              Unconfirmed facts were read from documents by the AI and no one has checked them yet. Agents use them too, marked
              &ldquo;unconfirmed&rdquo;.
            </p>
          </Panel>

          <Panel
            title="Mentioned in"
            action={
              mentionCount ? (
                <span className="text-xs text-slate-500">
                  {mentionCount > (mentionRows?.length ?? 0) ? `First ${mentionRows?.length} of ${mentionCount}` : `${mentionCount}`} passages
                </span>
              ) : undefined
            }
          >
            {mentionRows?.length ? (
              <ul className="space-y-4">
                {mentionRows.map((m) => {
                  const chunk = m.kb_chunks as unknown as { id: number; content: string; kb_documents: { title: string } | null } | null;
                  if (!chunk) return null;
                  return (
                    <li key={m.chunk_id}>
                      <p className="text-xs font-medium text-slate-700">{chunk.kb_documents?.title ?? "A document"}</p>
                      <p className="mt-1 text-sm text-slate-600">{excerpt(chunk.content, names)}</p>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No passages are linked to it yet.</p>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Details">
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="eyebrow">Class</dt>
                <dd className="mt-0.5 text-slate-700" title={ontology.classes.get(entity.class_id)?.definition}>
                  {classLabel(ontology, entity.class_id)}
                </dd>
              </div>
              <div>
                <dt className="eyebrow">Description</dt>
                <dd className="mt-0.5 whitespace-pre-line text-slate-700">{entity.description || <span className="text-slate-500">None yet</span>}</dd>
              </div>
              {attributes.map(([key, value]) => {
                const p = ontology.properties.get(key);
                return (
                  <div key={key}>
                    <dt className="eyebrow">{p?.label ?? key}</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {p?.datatype === "url" && /^https?:\/\//.test(String(value)) ? (
                        <a href={String(value)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all hover:underline">
                          {String(value)}
                          <ExternalLink className="size-3 shrink-0" aria-hidden />
                        </a>
                      ) : (
                        String(value)
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </Panel>

          {isAdmin && (
            <>
              <Panel title="Edit">
                <details>
                  <summary className="cursor-pointer text-sm text-slate-600 hover:text-slate-800">Change the name, class or details</summary>
                  <EditForm
                    entity={entity}
                    ontology={ontology}
                    attributeProps={attributeProps}
                    returnTo={returnTo}
                  />
                </details>
              </Panel>

              <Panel title="Add a fact">
                <AddFactForm entityId={id} entityName={entity.name} outgoing={outgoingOptions} incoming={incomingOptions} />
              </Panel>

              <Panel title="Merge into another">
                <p className="mb-3 text-xs text-slate-500">
                  When the same thing appears twice under different names, merge this one into the other. Its facts, names and
                  passages move across.
                </p>
                <MergeForm entityId={id} entityName={entity.name} />
              </Panel>

              <Panel title="Delete">
                <p className="mb-3 text-xs text-slate-500">Removes it and every fact about it. Re-reading a document may add it again.</p>
                <form action={deleteEntity}>
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <ConfirmSubmit message={`Delete "${entity.name}" and its ${facts.length} facts? This cannot be undone.`}>
                    <Trash2 className="size-4" aria-hidden />
                    Delete
                  </ConfirmSubmit>
                </form>
              </Panel>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function EditForm({
  entity,
  ontology,
  attributeProps,
  returnTo,
}: {
  entity: { id: string; class_id: string; name: string; aliases: string[]; description: string | null; attributes: Record<string, unknown> };
  ontology: Awaited<ReturnType<typeof loadOntology>>;
  attributeProps: OntoProperty[];
  returnTo: string;
}) {
  return (
    <form action={updateEntity} className="mt-4 space-y-4">
      <input type="hidden" name="id" value={entity.id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <div>
        <label className="label" htmlFor="entity-name">
          Name
        </label>
        <input id="entity-name" name="name" className="input" required maxLength={200} defaultValue={entity.name} />
      </div>
      <div>
        <label className="label" htmlFor="entity-aliases">
          Other names
        </label>
        <input id="entity-aliases" name="aliases" className="input" defaultValue={(entity.aliases ?? []).join(", ")} />
        <p className="hint">Separate with commas, e.g. VA, Veterans Affairs. Up to 20.</p>
      </div>
      <div>
        <label className="label" htmlFor="entity-class">
          Class
        </label>
        <select id="entity-class" name="class_id" className="input" defaultValue={entity.class_id}>
          {ontology.tree().map(({ cls, depth }) => (
            <option key={cls.id} value={cls.id}>
              {"   ".repeat(depth)}
              {cls.label}
            </option>
          ))}
        </select>
        <p className="hint">Checked against its facts first: a class its facts do not fit is refused.</p>
      </div>
      <div>
        <label className="label" htmlFor="entity-description">
          Description
        </label>
        <textarea id="entity-description" name="description" className="input min-h-24" maxLength={2000} defaultValue={entity.description ?? ""} />
      </div>
      {attributeProps.map((p) => {
        const value = entity.attributes?.[p.id];
        const current = value === undefined || value === null ? "" : String(value);
        // Dates written as words (e.g. "spring 2027") stay editable as text rather than being cleared.
        const type =
          p.datatype === "date" ? (!current || /^\d{4}-\d{2}-\d{2}$/.test(current) ? "date" : "text") : p.datatype === "url" ? "url" : p.datatype === "number" ? "number" : "text";
        return (
          <div key={p.id}>
            <label className="label" htmlFor={`attr-${p.id}`}>
              {p.label[0].toUpperCase() + p.label.slice(1)}
            </label>
            <input
              id={`attr-${p.id}`}
              name={`attr_${p.id}`}
              type={type}
              step={type === "number" ? "any" : undefined}
              className="input"
              defaultValue={current}
            />
            <p className="hint">{p.definition}</p>
          </div>
        );
      })}
      {attributeProps.length > 0 && <p className="hint">Leave a value blank to remove it. After changing the class, save first to see its values.</p>}
      <button className="btn">Save changes</button>
    </form>
  );
}
