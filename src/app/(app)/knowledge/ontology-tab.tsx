import Link from "next/link";
import { ArrowRight, Download, ExternalLink, Pencil, Plus, Repeat } from "lucide-react";
import { Panel } from "@/components/charts/figures";
import type { requireProfile } from "@/lib/auth";
import type { Ontology } from "@/lib/knowledge/ontology";
import { deleteClass, deleteProperty, saveClass } from "../knowledge-actions";
import { ConfirmSubmit, PropertyForm, type PropertyDraft } from "./graph-controls";
import { ClassOptions, classLabel } from "./knowledge-ui";

type Supabase = Awaited<ReturnType<typeof requireProfile>>["supabase"];

const DATATYPE_WORDS: Record<string, string> = { text: "words", date: "a date", url: "a web address", number: "a number" };

function IriLink({ iri }: { iri: string | null }) {
  if (!iri) return <span className="text-slate-500">–</span>;
  const short = iri.replace(/^https?:\/\/(www\.)?/, "");
  return (
    <a href={iri} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-slate-600 hover:underline" title={iri}>
      <span className="max-w-48 truncate">{short}</span>
      <ExternalLink className="size-3 shrink-0" aria-hidden />
    </a>
  );
}

export async function OntologyTab({
  supabase,
  ontology,
  isAdmin,
  editClass,
  editProperty,
}: {
  supabase: Supabase;
  ontology: Ontology;
  isAdmin: boolean;
  editClass: string;
  editProperty: string;
}) {
  // How much each class and property is used, so people see what matters and what is safe to delete.
  const [{ data: classStats }, { data: propertyStats }] = await Promise.all([
    supabase.from("kg_class_stats").select("class_id, entities"),
    supabase.from("kg_property_stats").select("property_id, uses"),
  ]);
  const perClass = new Map((classStats ?? []).map((c) => [c.class_id as string, c.entities as number]));
  // A property's links and attribute values arrive as separate rows; add them up.
  const perProperty = new Map<string, number>();
  for (const p of propertyStats ?? []) perProperty.set(p.property_id, (perProperty.get(p.property_id) ?? 0) + (p.uses as number));

  const tree = ontology.tree();
  const hasChildren = new Set([...ontology.classes.values()].map((c) => c.parent_id).filter(Boolean));
  const usedByProperty = new Set([...ontology.properties.values()].flatMap((p) => [p.domain_id, p.range_id]).filter(Boolean));
  const properties = [...ontology.properties.values()].sort(
    (a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === "object" ? -1 : 1),
  );

  const editingClass = editClass ? (ontology.classes.get(editClass) ?? null) : null;
  const editingProperty = editProperty ? (ontology.properties.get(editProperty) ?? null) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-3xl text-sm text-slate-600">
          The ontology is the agreed vocabulary of the graph: the kinds of things SAVI&apos;s knowledge is about (classes) and the
          ways they can be linked or described (properties). The AI may only record facts that fit it, so agents can rely on what
          they find.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/knowledge/ontology.ttl" className="btn-secondary" download>
            <Download className="size-4" aria-hidden />
            Download (OWL/Turtle)
          </a>
          <a href="/api/knowledge/graph.ttl" className="btn-secondary" download>
            <Download className="size-4" aria-hidden />
            Download graph (Turtle)
          </a>
        </div>
      </div>

      <div className={`grid gap-6 ${isAdmin ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]" : ""}`}>
        <Panel title={`Classes (${tree.length})`} flush>
          <div className="overflow-x-auto">
            <table className="data-table min-w-[44rem]">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>What belongs in it</th>
                  <th>Standard term</th>
                  <th className="num">Things</th>
                  {isAdmin && <th className="w-32" />}
                </tr>
              </thead>
              <tbody>
                {tree.map(({ cls, depth }) => {
                  const unused = !perClass.get(cls.id) && !hasChildren.has(cls.id) && !usedByProperty.has(cls.id);
                  return (
                    <tr key={cls.id}>
                      <td className="whitespace-nowrap">
                        <span style={{ paddingLeft: `${depth * 1.25}rem` }} className="inline-block">
                          {depth > 0 && (
                            <span className="mr-1 text-slate-500" aria-hidden>
                              └
                            </span>
                          )}
                          <Link href={`/knowledge?tab=graph&class=${cls.id}`} className="font-medium text-white hover:underline">
                            {cls.label}
                          </Link>
                          <span className="ml-2 font-mono text-[0.6875rem] text-slate-500">{cls.id}</span>
                        </span>
                      </td>
                      <td className="min-w-64 text-xs text-slate-600">{cls.definition}</td>
                      <td>
                        <IriLink iri={cls.equivalent_iri} />
                      </td>
                      <td className="num">{perClass.get(cls.id) ?? 0}</td>
                      {isAdmin && (
                        <td>
                          <div className="flex justify-end gap-1">
                            <Link
                              href={`/knowledge?tab=ontology&editClass=${cls.id}#class-form`}
                              className="btn-ghost px-2"
                              aria-label={`Edit ${cls.label}`}
                            >
                              <Pencil className="size-4" aria-hidden />
                            </Link>
                            {unused && (
                              <form action={deleteClass}>
                                <input type="hidden" name="id" value={cls.id} />
                                <input type="hidden" name="returnTo" value="/knowledge?tab=ontology" />
                                <ConfirmSubmit message={`Delete the class "${cls.label}"?`} className="btn-ghost px-2 text-red-700">
                                  Delete
                                </ConfirmSubmit>
                              </form>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        {isAdmin && (
          <div id="class-form" className="scroll-mt-6">
            <Panel
              title={editingClass ? `Edit “${editingClass.label}”` : "Add a class"}
              action={
                editingClass && (
                  <Link href="/knowledge?tab=ontology#class-form" className="btn-ghost px-2 text-xs">
                    <Plus className="size-3.5" aria-hidden />
                    New instead
                  </Link>
                )
              }
              className="h-fit"
            >
              <form action={saveClass} className="space-y-4" key={editingClass?.id ?? "new"}>
                <input type="hidden" name="original_id" value={editingClass?.id ?? ""} />
                <input type="hidden" name="returnTo" value="/knowledge?tab=ontology" />
                <div>
                  <label className="label" htmlFor="class-label">
                    Name
                  </label>
                  <input
                    id="class-label"
                    name="label"
                    className="input"
                    required
                    maxLength={80}
                    defaultValue={editingClass?.label}
                    placeholder="e.g. Veteran service officer"
                  />
                  <p className="hint">
                    {editingClass
                      ? `ID: ${editingClass.id} (stays the same when the name changes).`
                      : "Its ID is made from the name, e.g. “Veteran service officer” becomes VeteranServiceOfficer."}
                  </p>
                </div>
                {(!editingClass || editingClass.parent_id) && (
                  <div>
                    <label className="label" htmlFor="class-parent">
                      Sits under
                    </label>
                    <select id="class-parent" name="parent_id" className="input" defaultValue={editingClass?.parent_id ?? "Thing"}>
                      <ClassOptions
                        ontology={ontology}
                        // A class cannot sit under itself or anything beneath it.
                        exclude={editingClass ? (id) => ontology.isA(id, editingClass.id) : undefined}
                      />
                    </select>
                    <p className="hint">Anything allowed for the class above is allowed for this one too.</p>
                  </div>
                )}
                <div>
                  <label className="label" htmlFor="class-definition">
                    What belongs in it
                  </label>
                  <textarea
                    id="class-definition"
                    name="definition"
                    className="input min-h-20"
                    required
                    maxLength={1000}
                    defaultValue={editingClass?.definition}
                  />
                  <p className="hint">The AI reads this to decide what counts as one, so give an example or two.</p>
                </div>
                <div>
                  <label className="label" htmlFor="class-iri">
                    Standard term (optional)
                  </label>
                  <input
                    id="class-iri"
                    name="equivalent_iri"
                    type="url"
                    className="input"
                    defaultValue={editingClass?.equivalent_iri ?? ""}
                    placeholder="https://schema.org/…"
                  />
                  <p className="hint">The same idea in a shared vocabulary such as schema.org, used when the graph is downloaded.</p>
                </div>
                <button className="btn">{editingClass ? "Save changes" : "Add class"}</button>
              </form>
            </Panel>
          </div>
        )}
      </div>

      <div className={`grid gap-6 ${isAdmin ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]" : ""}`}>
        <Panel title={`Properties (${properties.length})`} flush>
          <div className="overflow-x-auto">
            <table className="data-table min-w-[56rem]">
              <thead>
                <tr>
                  <th>Property</th>
                  <th>Connects</th>
                  <th>Read the other way</th>
                  <th>Meaning</th>
                  <th>Standard term</th>
                  <th className="num">Used</th>
                  {isAdmin && <th className="w-32" />}
                </tr>
              </thead>
              <tbody>
                {properties.map((p) => {
                  const used = perProperty.get(p.id) ?? 0;
                  return (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">
                        <p className="font-medium text-white">{p.label}</p>
                        <p className="font-mono text-[0.6875rem] text-slate-500">{p.id}</p>
                      </td>
                      <td className="whitespace-nowrap text-xs text-slate-600">
                        {p.kind === "object" ? (
                          <span className="inline-flex items-center gap-1">
                            from {classLabel(ontology, p.domain_id)}
                            <ArrowRight className="size-3" aria-label="to" />
                            {classLabel(ontology, p.range_id ?? "")}
                          </span>
                        ) : (
                          <span>
                            on {classLabel(ontology, p.domain_id)} · value: {DATATYPE_WORDS[p.datatype ?? ""] ?? p.datatype}
                          </span>
                        )}
                      </td>
                      <td className="text-xs text-slate-600">
                        {p.is_symmetric ? (
                          <span className="inline-flex items-center gap-1" title="Works both ways">
                            <Repeat className="size-3" aria-hidden />
                            Both ways
                          </span>
                        ) : (
                          (p.inverse_label ?? <span className="text-slate-500">–</span>)
                        )}
                      </td>
                      <td className="min-w-56 text-xs text-slate-600">{p.definition}</td>
                      <td>
                        <IriLink iri={p.equivalent_iri} />
                      </td>
                      <td className="num" title={p.kind === "object" ? "Facts (not counting rejected ones)" : "Things with a value"}>
                        {used}
                      </td>
                      {isAdmin && (
                        <td>
                          <div className="flex justify-end gap-1">
                            <Link
                              href={`/knowledge?tab=ontology&editProperty=${p.id}#property-form`}
                              className="btn-ghost px-2"
                              aria-label={`Edit ${p.label}`}
                            >
                              <Pencil className="size-4" aria-hidden />
                            </Link>
                            {!used && (
                              <form action={deleteProperty}>
                                <input type="hidden" name="id" value={p.id} />
                                <input type="hidden" name="returnTo" value="/knowledge?tab=ontology" />
                                <ConfirmSubmit message={`Delete the property "${p.label}"?`} className="btn-ghost px-2 text-red-700">
                                  Delete
                                </ConfirmSubmit>
                              </form>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        {isAdmin && (
          <div id="property-form" className="scroll-mt-6">
            <Panel
              title={editingProperty ? `Edit “${editingProperty.label}”` : "Add a property"}
              action={
                editingProperty && (
                  <Link href="/knowledge?tab=ontology#property-form" className="btn-ghost px-2 text-xs">
                    <Plus className="size-3.5" aria-hidden />
                    New instead
                  </Link>
                )
              }
              className="h-fit"
            >
              <PropertyForm
                key={editingProperty?.id ?? "new"}
                classes={tree.map(({ cls, depth }) => ({ id: cls.id, label: cls.label, depth }))}
                property={editingProperty as PropertyDraft | null}
              />
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}
