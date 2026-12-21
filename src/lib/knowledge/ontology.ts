import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The ontology: the kinds of things SAVI's knowledge is about (classes, in a hierarchy) and
 * how they may relate (object properties, from a domain class to a range class) or what values
 * they may hold (data properties). The database enforces it on every fact; this module gives
 * the same rules to code and describes them to the AI.
 */

export type OntoClass = {
  id: string;
  label: string;
  definition: string;
  parent_id: string | null;
  equivalent_iri: string | null;
};

export type OntoProperty = {
  id: string;
  kind: "object" | "data";
  label: string;
  inverse_label: string | null;
  definition: string;
  domain_id: string;
  range_id: string | null;
  datatype: "text" | "date" | "url" | "number" | null;
  is_symmetric: boolean;
  equivalent_iri: string | null;
};

export class Ontology {
  readonly classes: Map<string, OntoClass>;
  readonly properties: Map<string, OntoProperty>;

  constructor(classes: OntoClass[], properties: OntoProperty[]) {
    this.classes = new Map(classes.map((c) => [c.id, c]));
    this.properties = new Map(properties.map((p) => [p.id, p]));
  }

  /** True when `child` is `ancestor` or one of its subclasses (as the database's onto_is_a). */
  isA(child: string, ancestor: string): boolean {
    let current: string | null | undefined = child;
    for (let depth = 0; current && depth < 32; depth++) {
      if (current === ancestor) return true;
      current = this.classes.get(current)?.parent_id;
    }
    return false;
  }

  /** The class and every class under it. */
  descendants(id: string): string[] {
    return [...this.classes.keys()].filter((c) => this.isA(c, id));
  }

  /** Why a fact would be refused, or null when the ontology allows it. */
  checkFact(subjectClass: string, propertyId: string, objectClass: string): string | null {
    const p = this.properties.get(propertyId);
    if (!p) return `The ontology has no link called "${propertyId}".`;
    if (p.kind !== "object" || !p.range_id) return `"${p.label}" holds a value, not a link.`;
    const forward = this.isA(subjectClass, p.domain_id) && this.isA(objectClass, p.range_id);
    if (forward) return null;
    return `"${p.label}" links ${p.domain_id} to ${p.range_id}, not ${subjectClass} to ${objectClass}.`;
  }

  /** Why an attribute would be refused, or null when the ontology allows it. */
  checkAttribute(entityClass: string, propertyId: string): string | null {
    const p = this.properties.get(propertyId);
    if (!p || p.kind !== "data") return `The ontology has no attribute "${propertyId}".`;
    if (!this.isA(entityClass, p.domain_id)) return `A ${entityClass} cannot have "${p.label}".`;
    return null;
  }

  /** Classes as an indented tree, children in label order, for screens and prompts. */
  tree(): { cls: OntoClass; depth: number }[] {
    const children = new Map<string | null, OntoClass[]>();
    for (const c of this.classes.values()) {
      const key = c.parent_id && this.classes.has(c.parent_id) ? c.parent_id : null;
      children.set(key, [...(children.get(key) ?? []), c]);
    }
    const out: { cls: OntoClass; depth: number }[] = [];
    const visit = (parent: string | null, depth: number) => {
      for (const c of (children.get(parent) ?? []).sort((a, b) => a.label.localeCompare(b.label))) {
        out.push({ cls: c, depth });
        if (depth < 32) visit(c.id, depth + 1);
      }
    };
    visit(null, 0);
    return out;
  }

  /**
   * The ontology in compact text, for the AI: what each class means and which links and
   * attributes exist, with their allowed classes.
   */
  describe(): string {
    const classes = this.tree()
      .map(({ cls, depth }) => `${"  ".repeat(depth)}- ${cls.id}: ${cls.definition}`)
      .join("\n");
    const links = [...this.properties.values()]
      .filter((p) => p.kind === "object")
      .map((p) => `- ${p.id} (${p.domain_id} -> ${p.range_id}${p.is_symmetric ? ", either way" : ""}): ${p.definition}`)
      .join("\n");
    const attributes = [...this.properties.values()]
      .filter((p) => p.kind === "data")
      .map((p) => `- ${p.id} (on ${p.domain_id}, ${p.datatype}): ${p.definition}`)
      .join("\n");
    return `Classes (indented under their parent class; a subclass can be used wherever its parent is allowed):\n${classes}\n\nLinks between things (subject class -> object class):\n${links}\n\nAttributes:\n${attributes}`;
  }
}

export async function loadOntology(supabase: SupabaseClient): Promise<Ontology> {
  const [classes, properties] = await Promise.all([
    supabase.from("onto_classes").select("id, label, definition, parent_id, equivalent_iri"),
    supabase
      .from("onto_properties")
      .select("id, kind, label, inverse_label, definition, domain_id, range_id, datatype, is_symmetric, equivalent_iri"),
  ]);
  if (classes.error) throw new Error(`Could not load the ontology: ${classes.error.message}`);
  if (properties.error) throw new Error(`Could not load the ontology: ${properties.error.message}`);
  return new Ontology((classes.data ?? []) as OntoClass[], (properties.data ?? []) as OntoProperty[]);
}

/** The text an entity is embedded from, so similar entities land near each other. */
export function entityEmbeddingText(entity: { class_id: string; name: string; aliases?: string[]; description?: string | null }, classLabel?: string) {
  const aka = entity.aliases?.length ? ` Also called: ${entity.aliases.join(", ")}.` : "";
  return `${classLabel ?? entity.class_id}: ${entity.name}.${aka}${entity.description ? ` ${entity.description}` : ""}`.slice(0, 4000);
}
