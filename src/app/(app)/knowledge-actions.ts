"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { embed } from "@/lib/kb";
import { entityEmbeddingText, loadOntology, type Ontology } from "@/lib/knowledge/ontology";
import { findEntities } from "@/lib/knowledge/search";
import { audit, can } from "@/lib/policy";

/*
 * Server actions for the ontology and the knowledge graph, on the Knowledge screen and the
 * entity pages. Every change is limited to admins here and again by row level security, is
 * recorded in the audit log, and comes back to the screen it was made on with a plain message.
 */

type Supabase = Awaited<ReturnType<typeof requireProfile>>["supabase"];

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

/** Only ever send people back to a Knowledge screen, whatever the form says. */
function backTo(formData: FormData, fallback: string) {
  const target = text(formData, "returnTo");
  return target.startsWith("/knowledge") && !target.startsWith("//") ? target : fallback;
}

function withMessage(path: string, key: "ok" | "error", message: string) {
  const url = new URL(path, "http://local");
  url.searchParams.delete("ok");
  url.searchParams.delete("error");
  url.searchParams.set(key, message);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Signs in, checks the person may change the graph, and gives helpers to finish with a message. */
async function adminOnly(formData: FormData, fallback: string) {
  const ctx = await requireProfile();
  const path = backTo(formData, fallback);
  const fail = (message: string): never => redirect(withMessage(path, "error", message));
  const done = (message: string): never => redirect(withMessage(path, "ok", message));
  if (!can(ctx.profile, "knowledge.manage")) fail("Only admins can change the knowledge graph.");
  return { ...ctx, path, fail, done };
}

/** The database's own message for an ontology rule (they are written for people), or a plain one. */
function friendly(error: { code?: string; message: string }, fallback: string) {
  if (error.code === "23514") return error.message;
  if (error.code === "23505") return "That already exists.";
  if (error.code === "42501") return "Only admins can change the knowledge graph.";
  console.error("[knowledge]", error);
  return fallback;
}

const iriOf = (value: string) => {
  if (!value) return { iri: null as string | null };
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    return { iri: url.toString() };
  } catch {
    return { problem: "The standard term must be a web address starting with http:// or https://." };
  }
};

/** "Veteran service officer" → "VeteranServiceOfficer"; properties start lower-case. */
function identifierFrom(label: string, firstLower: boolean) {
  const words = label
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  let id = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  if (/^[0-9]/.test(id)) id = `X${id}`;
  if (firstLower && id) id = id[0].toLowerCase() + id.slice(1);
  return id.slice(0, 61);
}

/**
 * Re-embeds an entity after its name, names or class change, so meaning-based search finds it
 * under its new wording. Returns false when the embedding service could not be reached; the
 * change itself is kept either way.
 */
async function refreshEmbedding(supabase: Supabase, ontology: Ontology, entityId: string) {
  const { data: entity } = await supabase
    .from("kg_entities")
    .select("id, class_id, name, aliases, description")
    .eq("id", entityId)
    .maybeSingle();
  if (!entity) return true;
  try {
    const [vector] = await embed(supabase, [entityEmbeddingText(entity, ontology.classes.get(entity.class_id)?.label)]);
    const { error } = await supabase.from("kg_entities").update({ embedding: vector }).eq("id", entityId);
    if (error) throw new Error(error.message);
    return true;
  } catch (error) {
    console.error("[knowledge] could not re-embed entity", error);
    return false;
  }
}

function revalidateKnowledge(entityIds: string[] = []) {
  revalidatePath("/knowledge");
  for (const id of entityIds) revalidatePath(`/knowledge/entities/${id}`);
}

// Documents --------------------------------------------------------------------------

/** Puts a document back in the queue to have its facts read again. */
export async function rereadDocument(formData: FormData) {
  const { supabase, user, fail, done } = await adminOnly(formData, "/knowledge");
  const id = text(formData, "id");
  if (!id) fail("Choose a document.");
  const { data, error } = await supabase
    .from("kb_documents")
    .update({ graph_status: "pending", graph_attempts: 0, graph_error: null, graph_progress: 0 })
    .eq("id", id)
    .select("id, title")
    .maybeSingle();
  if (error || !data) fail(error ? friendly(error, "Could not queue the document.") : "That document no longer exists.");
  void audit(supabase, { actorId: user.id, type: "kg.document.reread", detail: { documentId: id, title: data?.title } });
  revalidateKnowledge();
  done(`"${data!.title}" will be read again within 10 minutes.`);
}

// Facts ----------------------------------------------------------------------------

/**
 * Confirms or rejects facts. One form serves single and bulk review: a button named `decide`
 * with "confirm:<id>" acts on that fact alone; "confirm" or "reject" acts on the ticked `id`s.
 */
export async function reviewFacts(formData: FormData) {
  const { supabase, user, fail, done } = await adminOnly(formData, "/knowledge?tab=review");
  const [decision, single] = text(formData, "decide").split(":");
  if (decision !== "confirm" && decision !== "reject") fail("Choose Confirm or Reject.");
  const ids = (single ? [single] : formData.getAll("id").map(String))
    .map((v) => Number(v))
    .filter((v) => Number.isInteger(v) && v > 0)
    .slice(0, 200);
  if (!ids.length) fail("Tick at least one fact first.");

  const status = decision === "confirm" ? "confirmed" : "rejected";
  const { data, error } = await supabase
    .from("kg_relations")
    .update({ status, reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .in("id", ids)
    .select("id, subject_id, object_id");
  if (error) fail(friendly(error, "Could not save the review."));
  void audit(supabase, { actorId: user.id, type: `kg.fact.${status}`, detail: { ids } });
  revalidateKnowledge([...new Set((data ?? []).flatMap((r) => [r.subject_id as string, r.object_id as string]))]);
  const n = data?.length ?? 0;
  done(`${n} ${n === 1 ? "fact" : "facts"} ${status}.`);
}

/** A fact an admin states by hand: confirmed from the start, with no source document. */
export async function addFact(formData: FormData) {
  const entityId = text(formData, "entity_id");
  const { supabase, user, fail, done } = await adminOnly(formData, `/knowledge/entities/${entityId}`);
  const propertyId = text(formData, "property_id");
  const otherId = text(formData, "other_id");
  const incoming = text(formData, "direction") === "in";
  if (!propertyId) fail("Choose how the two things are linked.");
  if (!otherId) fail("Choose the other thing from the search results.");
  if (otherId === entityId) fail("A thing cannot be linked to itself.");

  const ontology = await loadOntology(supabase);
  const { data: ends } = await supabase.from("kg_entities").select("id, class_id, name").in("id", [entityId, otherId]);
  const self = ends?.find((e) => e.id === entityId);
  const other = ends?.find((e) => e.id === otherId);
  if (!self || !other) fail("One of the two things no longer exists.");
  const [subject, object] = incoming ? [other!, self!] : [self!, other!];
  const problem = ontology.checkFact(subject.class_id, propertyId, object.class_id);
  if (problem) fail(problem);

  const { error } = await supabase.from("kg_relations").insert({
    subject_id: subject.id,
    property_id: propertyId,
    object_id: object.id,
    status: "confirmed",
    confidence: 1,
    created_by: user.id,
    reviewed_by: user.id,
    reviewed_at: new Date().toISOString(),
  });
  if (error) fail(error.code === "23505" ? "That fact is already recorded." : friendly(error, "Could not add the fact."));
  void audit(supabase, {
    actorId: user.id,
    type: "kg.fact.added",
    detail: { subjectId: subject.id, propertyId, objectId: object.id },
  });
  revalidateKnowledge([entityId, otherId]);
  done(`Fact added: ${subject.name} ${ontology.properties.get(propertyId)?.label ?? propertyId} ${object.name}.`);
}

// Entities ---------------------------------------------------------------------------

export async function confirmEntity(formData: FormData) {
  const id = text(formData, "id");
  const { supabase, user, fail, done } = await adminOnly(formData, `/knowledge/entities/${id}`);
  const { error } = await supabase.from("kg_entities").update({ status: "confirmed" }).eq("id", id);
  if (error) fail(friendly(error, "Could not confirm it."));
  void audit(supabase, { actorId: user.id, type: "kg.entity.confirmed", detail: { entityId: id } });
  revalidateKnowledge([id]);
  done("Confirmed.");
}

/**
 * Saves an entity's name, other names, description, class and attributes. A new class is
 * checked first against every fact and attribute the entity has, so nothing it already knows
 * is left breaking the ontology.
 */
export async function updateEntity(formData: FormData) {
  const id = text(formData, "id");
  const { supabase, user, fail, done } = await adminOnly(formData, `/knowledge/entities/${id}`);
  const name = text(formData, "name");
  const classId = text(formData, "class_id");
  const description = text(formData, "description");
  const aliases = [
    ...new Map(
      text(formData, "aliases")
        .split(",")
        .map((a) => a.trim())
        .filter((a) => a && a.toLowerCase() !== name.toLowerCase())
        .map((a) => [a.toLowerCase(), a.slice(0, 200)]),
    ).values(),
  ];
  if (!name) fail("Give it a name.");
  if (name.length > 200) fail("Keep the name under 200 characters.");
  if (aliases.length > 20) fail("Up to 20 other names.");
  if (description.length > 2000) fail("Keep the description under 2,000 characters.");

  const ontology = await loadOntology(supabase);
  if (!ontology.classes.has(classId)) fail("Choose a class from the list.");

  const { data: current } = await supabase
    .from("kg_entities")
    .select("id, class_id, name, aliases, description, attributes")
    .eq("id", id)
    .maybeSingle();
  if (!current) fail("That thing no longer exists.");

  // Attributes: one field per data property, named attr_<property id>. Blank removes it.
  const attributes: Record<string, string | number> = {};
  for (const [key, raw] of formData.entries()) {
    if (!key.startsWith("attr_") || typeof raw !== "string" || !raw.trim()) continue;
    const propertyId = key.slice(5);
    const property = ontology.properties.get(propertyId);
    const problem = ontology.checkAttribute(classId, propertyId);
    if (problem || !property) fail(problem ?? `The ontology has no attribute "${propertyId}".`);
    const value = raw.trim().slice(0, 1000);
    if (property!.datatype === "number") {
      const n = Number(value.replace(/,/g, ""));
      if (!Number.isFinite(n)) fail(`"${property!.label}" must be a number.`);
      attributes[propertyId] = n;
    } else if (property!.datatype === "url") {
      if (!/^https?:\/\/\S+$/i.test(value)) fail(`"${property!.label}" must be a web address starting with https://.`);
      attributes[propertyId] = value;
    } else if (property!.datatype === "date") {
      // A date the AI wrote as words ("spring 2027") may stay as it is; new ones must be real dates.
      const unchanged = String((current!.attributes as Record<string, unknown>)?.[propertyId] ?? "") === value;
      if (!unchanged && !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`"${property!.label}" must be a date.`);
      attributes[propertyId] = value;
    } else {
      attributes[propertyId] = value;
    }
  }

  if (classId !== current!.class_id) {
    const { data: facts } = await supabase
      .from("kg_relations")
      .select(
        "property_id, subject_id, object_id, subject:kg_entities!kg_relations_subject_id_fkey(class_id, name), object:kg_entities!kg_relations_object_id_fkey(class_id, name)",
      )
      .or(`subject_id.eq.${id},object_id.eq.${id}`)
      .neq("status", "rejected")
      .limit(1000);
    for (const f of facts ?? []) {
      const subject = f.subject as unknown as { class_id: string; name: string };
      const object = f.object as unknown as { class_id: string; name: string };
      const subjectClass = f.subject_id === id ? classId : subject.class_id;
      const objectClass = f.object_id === id ? classId : object.class_id;
      const problem = ontology.checkFact(subjectClass, f.property_id, objectClass);
      if (problem) {
        fail(
          `It cannot become a ${ontology.classes.get(classId)?.label ?? classId}: the fact "${subject.name} ${
            ontology.properties.get(f.property_id)?.label ?? f.property_id
          } ${object.name}" would no longer be allowed. ${problem} Reject or change that fact first.`,
        );
      }
    }
  }

  const { error } = await supabase
    .from("kg_entities")
    .update({ name, aliases, description: description || null, class_id: classId, attributes })
    .eq("id", id);
  if (error) {
    fail(
      error.code === "23505"
        ? `There is already a ${ontology.classes.get(classId)?.label ?? classId} called "${name}". Merge the two instead.`
        : friendly(error, "Could not save the changes."),
    );
  }

  const wordingChanged =
    name !== current!.name ||
    classId !== current!.class_id ||
    (description || null) !== (current!.description ?? null) ||
    aliases.join("\n") !== (current!.aliases ?? []).join("\n");
  const searchable = wordingChanged ? await refreshEmbedding(supabase, ontology, id) : true;

  void audit(supabase, {
    actorId: user.id,
    type: "kg.entity.saved",
    detail: { entityId: id, name, classId, previousClassId: current!.class_id },
  });
  revalidateKnowledge([id]);
  done(searchable ? "Saved." : "Saved. Search could not be updated just now, so it may not find the new wording until it is saved again.");
}

/** Merges this entity (the source) into another, then opens the one that remains. */
export async function mergeEntity(formData: FormData) {
  const id = text(formData, "id");
  const targetId = text(formData, "target_id");
  const { supabase, user, fail } = await adminOnly(formData, `/knowledge/entities/${id}`);
  if (!targetId) fail("Choose the thing to merge into from the search results.");
  if (targetId === id) fail("A thing cannot be merged into itself.");

  const { data: pair } = await supabase.from("kg_entities").select("id, name").in("id", [id, targetId]);
  const { error } = await supabase.rpc("kg_merge_entities", { source: id, target: targetId });
  if (error) {
    fail(["22023", "P0002", "42501"].includes(error.code) ? error.message : friendly(error, "Could not merge them."));
  }

  const ontology = await loadOntology(supabase);
  const searchable = await refreshEmbedding(supabase, ontology, targetId);
  void audit(supabase, {
    actorId: user.id,
    type: "kg.entity.merged",
    detail: { sourceId: id, targetId, names: (pair ?? []).map((e) => e.name) },
  });
  revalidateKnowledge([targetId]);
  revalidatePath(`/knowledge/entities/${id}`);
  const sourceName = pair?.find((e) => e.id === id)?.name ?? "The other thing";
  redirect(
    withMessage(
      `/knowledge/entities/${targetId}`,
      "ok",
      `${sourceName} was merged into this one.${searchable ? "" : " Search could not be updated just now."}`,
    ),
  );
}

export async function deleteEntity(formData: FormData) {
  const id = text(formData, "id");
  const { supabase, user, fail } = await adminOnly(formData, `/knowledge/entities/${id}`);
  const { data, error } = await supabase.from("kg_entities").delete().eq("id", id).select("name").maybeSingle();
  if (error || !data) fail(error ? friendly(error, "Could not delete it.") : "That thing no longer exists.");
  void audit(supabase, { actorId: user.id, type: "kg.entity.deleted", detail: { entityId: id, name: data?.name } });
  revalidateKnowledge();
  redirect(withMessage("/knowledge?tab=graph", "ok", `"${data!.name}" and its facts were deleted.`));
}

export type EntityOption = { id: string; name: string; classLabel: string; status: "extracted" | "confirmed" };

/**
 * Search-as-you-type for the entity pickers: names that contain the words first, then things
 * close in meaning. Read-only, so anyone signed in may use it; `classIds` limits it to those
 * classes and their subclasses.
 */
export async function searchEntityOptions(
  query: string,
  classIds: string[] = [],
  excludeId?: string,
): Promise<{ options: EntityOption[]; error?: string }> {
  const { supabase, profile } = await requireProfile();
  // Only the admin-only forms use this picker, and each keystroke can spend on embeddings.
  if (!can(profile, "knowledge.manage")) return { options: [], error: "Only admins can link things in the knowledge graph." };
  const q = String(query ?? "").trim().slice(0, 200);
  if (q.length < 2) return { options: [] };
  const ontology = await loadOntology(supabase);
  const allowed = [...new Set(classIds.filter((c) => ontology.classes.has(c)).flatMap((c) => ontology.descendants(c)))];

  let byName = supabase
    .from("kg_entities")
    .select("id, name, class_id, status")
    .ilike("name", `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
    .order("status")
    .limit(8);
  if (allowed.length) byName = byName.in("class_id", allowed);
  const { data: named, error } = await byName;
  if (error) return { options: [], error: "Search is not working just now." };

  let similar: { id: string; name: string; class_id: string; status: "extracted" | "confirmed" }[] = [];
  try {
    similar = await findEntities(supabase, q, { count: 8, classIds: allowed });
  } catch (e) {
    // Name matches still work without the embedding service.
    console.error("[knowledge] entity search by meaning failed", e);
  }

  const seen = new Set<string>(excludeId ? [excludeId] : []);
  const options: EntityOption[] = [];
  for (const e of [...(named ?? []), ...similar]) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    options.push({ id: e.id, name: e.name, classLabel: ontology.classes.get(e.class_id)?.label ?? e.class_id, status: e.status });
  }
  return { options: options.slice(0, 10) };
}

// Ontology ---------------------------------------------------------------------------

/** Adds a class (its ID is made from the label) or saves changes to one. */
export async function saveClass(formData: FormData) {
  const { supabase, user, fail } = await adminOnly(formData, "/knowledge?tab=ontology");
  const originalId = text(formData, "original_id");
  const label = text(formData, "label");
  const definition = text(formData, "definition");
  const parentId = text(formData, "parent_id") || null;
  const iri = iriOf(text(formData, "equivalent_iri"));
  if (!label || label.length > 80) fail("Give the class a name of up to 80 characters.");
  if (!definition || definition.length > 1000) fail("Say in a sentence or two what belongs in this class (up to 1,000 characters).");
  if ("problem" in iri) fail(iri.problem!);

  const ontology = await loadOntology(supabase);
  if (parentId && !ontology.classes.has(parentId)) fail("Choose the class it sits under from the list.");
  // Only the top class (Thing) stands alone; anything new goes somewhere in the tree.
  if (!parentId && (!originalId || ontology.classes.get(originalId)?.parent_id)) fail("Choose the class it sits under.");

  let id = originalId;
  if (originalId) {
    if (!ontology.classes.has(originalId)) fail("That class no longer exists.");
    if (parentId && ontology.isA(parentId, originalId)) fail("A class cannot be placed under itself or one of its own subclasses.");
    const { error } = await supabase
      .from("onto_classes")
      .update({ label, definition, parent_id: parentId, equivalent_iri: iri.iri, updated_by: user.id })
      .eq("id", originalId);
    if (error) fail(friendly(error, "Could not save the class."));
  } else {
    id = identifierFrom(label, false);
    if (id.length < 2) fail("Use at least two letters or numbers in the name.");
    if (ontology.classes.has(id)) fail(`There is already a class with the ID ${id}. Choose a different name.`);
    const { error } = await supabase
      .from("onto_classes")
      .insert({ id, label, definition, parent_id: parentId, equivalent_iri: iri.iri, updated_by: user.id });
    if (error) fail(friendly(error, "Could not add the class."));
  }
  void audit(supabase, { actorId: user.id, type: "ontology.class.saved", detail: { id, label, parentId, isNew: !originalId } });
  revalidateKnowledge();
  redirect(withMessage("/knowledge?tab=ontology", "ok", originalId ? `Class "${label}" saved.` : `Class "${label}" added as ${id}.`));
}

export async function deleteClass(formData: FormData) {
  const { supabase, user, fail, done } = await adminOnly(formData, "/knowledge?tab=ontology");
  const id = text(formData, "id");
  const { data, error } = await supabase.from("onto_classes").delete().eq("id", id).select("label").maybeSingle();
  if (error?.code === "23503") {
    fail("This class is still in use: things, links or other classes refer to it. Move or delete those first.");
  }
  if (error || !data) fail(error ? friendly(error, "Could not delete the class.") : "That class no longer exists.");
  void audit(supabase, { actorId: user.id, type: "ontology.class.deleted", detail: { id } });
  revalidateKnowledge();
  done(`Class "${data!.label}" deleted.`);
}

/**
 * Adds a property (its ID is made from the label) or saves changes to one. Changing where a
 * property may be used is checked against the facts and values that already use it.
 */
export async function saveProperty(formData: FormData) {
  const { supabase, user, fail } = await adminOnly(formData, "/knowledge?tab=ontology");
  const originalId = text(formData, "original_id");
  const kind = text(formData, "kind");
  const label = text(formData, "label");
  const inverseLabel = text(formData, "inverse_label") || null;
  const definition = text(formData, "definition");
  const domainId = text(formData, "domain_id");
  const rangeId = kind === "object" ? text(formData, "range_id") : null;
  const datatype = kind === "data" ? text(formData, "datatype") : null;
  const isSymmetric = kind === "object" && formData.get("is_symmetric") === "on";
  const iri = iriOf(text(formData, "equivalent_iri"));

  if (kind !== "object" && kind !== "data") fail("Choose whether it links two things or holds a value.");
  if (!label || label.length > 80) fail("Give it a name of up to 80 characters.");
  if (inverseLabel && inverseLabel.length > 80) fail("Keep the reverse wording under 80 characters.");
  if (!definition || definition.length > 1000) fail("Say in a sentence or two what it means (up to 1,000 characters).");
  if ("problem" in iri) fail(iri.problem!);

  const ontology = await loadOntology(supabase);
  if (!ontology.classes.has(domainId)) fail("Choose which class it starts from.");
  if (kind === "object" && !ontology.classes.has(rangeId ?? "")) fail("Choose which class it points to.");
  if (kind === "data" && !["text", "date", "url", "number"].includes(datatype ?? "")) fail("Choose the type of value.");

  const row = {
    kind,
    label,
    inverse_label: kind === "object" ? (isSymmetric ? label : inverseLabel) : null,
    definition,
    domain_id: domainId,
    range_id: rangeId,
    datatype,
    is_symmetric: isSymmetric,
    equivalent_iri: iri.iri,
    updated_by: user.id,
  };

  let id = originalId;
  if (originalId) {
    const before = ontology.properties.get(originalId);
    if (!before) fail("That property no longer exists.");
    await checkPropertyChange(supabase, ontology, originalId, row, fail);
    if (before!.kind !== kind) {
      // Facts and values cannot be converted into one another.
      const used = await propertyUses(supabase, originalId, before!.kind);
      if (used) fail(`It is used ${used} ${used === 1 ? "time" : "times"}, so it cannot switch between a link and a value.`);
    }
    const { error } = await supabase.from("onto_properties").update(row).eq("id", originalId);
    if (error) fail(friendly(error, "Could not save it."));
  } else {
    id = identifierFrom(label, true);
    if (id.length < 2) fail("Use at least two letters or numbers in the name.");
    if (ontology.properties.has(id)) fail(`There is already a property with the ID ${id}. Choose a different name.`);
    const { error } = await supabase.from("onto_properties").insert({ id, ...row });
    if (error) fail(friendly(error, "Could not add it."));
  }
  void audit(supabase, { actorId: user.id, type: "ontology.property.saved", detail: { id, label, kind, isNew: !originalId } });
  revalidateKnowledge();
  redirect(withMessage("/knowledge?tab=ontology", "ok", originalId ? `"${label}" saved.` : `"${label}" added as ${id}.`));
}

async function propertyUses(supabase: Supabase, id: string, kind: "object" | "data") {
  if (kind === "object") {
    const { count } = await supabase.from("kg_relations").select("id", { count: "exact", head: true }).eq("property_id", id);
    return count ?? 0;
  }
  const { count } = await supabase.from("kg_entities").select("id", { count: "exact", head: true }).not(`attributes->${id}`, "is", null);
  return count ?? 0;
}

/** Stops a new domain or range from leaving facts or values that no longer fit. */
async function checkPropertyChange(
  supabase: Supabase,
  ontology: Ontology,
  id: string,
  next: { kind: string; domain_id: string; range_id: string | null },
  fail: (message: string) => never,
) {
  if (next.kind === "object") {
    const { data } = await supabase
      .from("kg_relations")
      .select(
        "subject:kg_entities!kg_relations_subject_id_fkey(class_id, name), object:kg_entities!kg_relations_object_id_fkey(class_id, name)",
      )
      .eq("property_id", id)
      .neq("status", "rejected")
      .limit(1000);
    for (const f of data ?? []) {
      const s = f.subject as unknown as { class_id: string; name: string };
      const o = f.object as unknown as { class_id: string; name: string };
      if (!ontology.isA(s.class_id, next.domain_id) || !ontology.isA(o.class_id, next.range_id ?? "")) {
        fail(
          `The fact "${s.name} → ${o.name}" uses it and would no longer fit (${s.class_id} to ${o.class_id}). Reject or change that fact first, or keep the classes wider.`,
        );
      }
    }
  } else {
    const { data } = await supabase
      .from("kg_entities")
      .select("name, class_id")
      .not(`attributes->${id}`, "is", null)
      .limit(1000);
    for (const e of data ?? []) {
      if (!ontology.isA(e.class_id, next.domain_id)) {
        fail(`"${e.name}" (${e.class_id}) has a value for it and would no longer be allowed one. Clear that value first.`);
      }
    }
  }
}

export async function deleteProperty(formData: FormData) {
  const { supabase, user, fail, done } = await adminOnly(formData, "/knowledge?tab=ontology");
  const id = text(formData, "id");
  const property = (await loadOntology(supabase)).properties.get(id);
  if (!property) fail("That property no longer exists.");
  // Values live inside each entity's attributes, where no foreign key can guard them.
  if (property!.kind === "data") {
    const used = await propertyUses(supabase, id, "data");
    if (used) fail(`${used} ${used === 1 ? "thing has" : "things have"} a value for "${property!.label}". Clear those first.`);
  }
  const { count: live } = await supabase
    .from("kg_relations")
    .select("id", { count: "exact", head: true })
    .eq("property_id", id)
    .neq("status", "rejected");
  if (live) fail(`${live} ${live === 1 ? "fact uses" : "facts use"} "${property!.label}". Reject those first (on the Review tab or the thing's page).`);
  // Rejected facts are only kept so re-reading a document does not bring them back; with the
  // property gone they cannot come back, so they go with it.
  await supabase.from("kg_relations").delete().eq("property_id", id).eq("status", "rejected");
  const { error } = await supabase.from("onto_properties").delete().eq("id", id);
  if (error?.code === "23503") fail(`"${property!.label}" is still used by facts in the graph. Reject those first.`);
  if (error) fail(friendly(error, "Could not delete it."));
  void audit(supabase, { actorId: user.id, type: "ontology.property.deleted", detail: { id } });
  revalidateKnowledge();
  done(`"${property!.label}" deleted.`);
}
