import type { Ontology, OntoClass, OntoProperty } from "./ontology";

/**
 * SAVI's ontology and knowledge graph as RDF (Turtle), so they open in Protégé, load into a
 * triple store or merge with schema.org data. Pure: give it what was read from the database.
 *
 * Classes and properties live at `${base}/ontology#Id`, entities at `${base}/entity/{id}`.
 * The root class (the one equivalent to owl:Thing) is written as owl:Thing itself.
 */

export type GraphEntity = {
  id: string;
  class_id: string;
  name: string;
  aliases?: string[] | null;
  description?: string | null;
  attributes?: Record<string, unknown> | null;
  status: string;
};

export type GraphRelation = {
  subject_id: string;
  property_id: string;
  object_id: string;
  status: string;
};

const OWL_THING = "http://www.w3.org/2002/07/owl#Thing";

const XSD: Record<NonNullable<OntoProperty["datatype"]>, string> = {
  text: "xsd:string",
  date: "xsd:date",
  url: "xsd:anyURI",
  number: "xsd:decimal",
};

/** A string literal with every character Turtle requires escaped. */
export function literal(value: string): string {
  const escaped = value.replace(/[\\"\u0000-\u001f\u007f]/g, (ch) => {
    switch (ch) {
      case "\\":
        return "\\\\";
      case '"':
        return '\\"';
      case "\n":
        return "\\n";
      case "\r":
        return "\\r";
      case "\t":
        return "\\t";
      case "\b":
        return "\\b";
      case "\f":
        return "\\f";
      default:
        return `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}`;
    }
  });
  return `"${escaped}"`;
}

/** An IRI reference, with characters Turtle forbids inside <> percent-encoded. */
export function iri(value: string): string {
  const safe = value.replace(/[\u0000- <>"{}|^`\\\u007f]/g, (ch) => {
    const bytes = new TextEncoder().encode(ch);
    return [...bytes].map((b) => `%${b.toString(16).padStart(2, "0").toUpperCase()}`).join("");
  });
  return `<${safe}>`;
}

const LOCAL_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

function namespace(base: string) {
  return `${base.replace(/\/+$/, "")}/ontology#`;
}

function prefixes(base: string) {
  return [
    "@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .",
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
    "@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .",
    "@prefix skos: <http://www.w3.org/2004/02/skos/core#> .",
    "@prefix schema: <https://schema.org/> .",
    `@prefix : ${iri(namespace(base))} .`,
    "",
  ].join("\n");
}

/** Names classes and properties, mapping the root class to owl:Thing. */
function namer(ontology: Ontology, base: string) {
  const ns = namespace(base);
  const roots = new Set([...ontology.classes.values()].filter((c) => c.equivalent_iri === OWL_THING).map((c) => c.id));
  const term = (id: string) => (LOCAL_NAME.test(id) ? `:${id}` : iri(ns + encodeURIComponent(id)));
  return {
    roots,
    cls: (id: string) => (roots.has(id) ? "owl:Thing" : term(id)),
    term,
  };
}

/** Writes `subject` followed by its predicate-object pairs as one Turtle statement. */
function statement(subject: string, pairs: [string, string[]][]) {
  const lines = pairs.filter(([, objects]) => objects.length).map(([p, objects]) => `    ${p} ${objects.join(", ")}`);
  return `${subject}\n${lines.join(" ;\n")} .\n`;
}

export function ontologyToTurtle(ontology: Ontology, base: string): string {
  const root = base.replace(/\/+$/, "");
  const { roots, cls, term } = namer(ontology, root);
  const out: string[] = [prefixes(root)];

  out.push(
    statement(iri(`${root}/ontology`), [
      ["a", ["owl:Ontology"]],
      ["rdfs:label", [literal("SAVI ontology")]],
      ["skos:definition", [literal("The kinds of things SAVI's knowledge is about and how they may relate.")]],
    ]),
  );
  out.push(
    statement(":reviewStatus", [
      ["a", ["owl:AnnotationProperty"]],
      ["rdfs:label", [literal("review status")]],
      [
        "skos:definition",
        [literal('"confirmed" when a person has checked it; "extracted" when it was read by AI and not yet checked.')],
      ],
    ]),
  );

  const sortById = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);
  for (const c of [...ontology.classes.values()].sort(sortById) as OntoClass[]) {
    if (roots.has(c.id)) continue;
    const parent = c.parent_id && ontology.classes.has(c.parent_id) ? cls(c.parent_id) : "owl:Thing";
    out.push(
      statement(term(c.id), [
        ["a", ["owl:Class"]],
        ["rdfs:label", [literal(c.label)]],
        ["skos:definition", [literal(c.definition)]],
        ["rdfs:subClassOf", [parent]],
        ["owl:equivalentClass", c.equivalent_iri && c.equivalent_iri !== OWL_THING ? [iri(c.equivalent_iri)] : []],
      ]),
    );
  }

  for (const p of [...ontology.properties.values()].sort(sortById)) {
    const types =
      p.kind === "object"
        ? ["owl:ObjectProperty", ...(p.is_symmetric ? ["owl:SymmetricProperty"] : [])]
        : ["owl:DatatypeProperty"];
    const range = p.kind === "object" ? (p.range_id ? cls(p.range_id) : null) : p.datatype ? XSD[p.datatype] : null;
    out.push(
      statement(term(p.id), [
        ["a", types],
        ["rdfs:label", [literal(p.label)]],
        ["skos:definition", [literal(p.definition)]],
        ["rdfs:domain", [cls(p.domain_id)]],
        ["rdfs:range", range ? [range] : []],
        ["owl:equivalentProperty", p.equivalent_iri ? [iri(p.equivalent_iri)] : []],
      ]),
    );
  }
  return out.join("\n");
}

/** An attribute value as a typed literal, or null when it cannot be written. */
function typedValue(value: unknown, datatype: OntoProperty["datatype"]): string | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "string" ? value.trim() : typeof value === "number" || typeof value === "boolean" ? String(value) : null;
  if (!text) return null;
  switch (datatype) {
    case "date":
      if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${literal(text)}^^xsd:date`;
      if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})?$/.test(text)) return `${literal(text)}^^xsd:dateTime`;
      return literal(text);
    case "url":
      return `${literal(text)}^^xsd:anyURI`;
    case "number":
      return /^-?\d+(\.\d+)?$/.test(text) ? `${literal(text)}^^xsd:decimal` : literal(text);
    default:
      return literal(text);
  }
}

/**
 * The knowledge graph's entities and facts. Rejected facts are never written; with
 * `confirmedOnly`, only confirmed facts are, and only the entities that are confirmed or
 * that a confirmed fact links.
 */
export function graphToTurtle(
  entities: GraphEntity[],
  relations: GraphRelation[],
  ontology: Ontology,
  base: string,
  opts: { confirmedOnly?: boolean } = {},
): string {
  const root = base.replace(/\/+$/, "");
  const { cls, term } = namer(ontology, root);
  const entityIri = (id: string) => iri(`${root}/entity/${encodeURIComponent(id)}`);

  const facts = relations.filter(
    (r) =>
      r.status !== "rejected" &&
      (!opts.confirmedOnly || r.status === "confirmed") &&
      ontology.properties.get(r.property_id)?.kind === "object",
  );
  const linked = new Set(facts.flatMap((r) => [r.subject_id, r.object_id]));
  const kept = entities.filter((e) => !opts.confirmedOnly || e.status === "confirmed" || linked.has(e.id));

  const out: string[] = [prefixes(root)];
  out.push(
    statement(iri(`${root}/knowledge-graph`), [
      ["a", ["owl:Ontology"]],
      ["rdfs:label", [literal(opts.confirmedOnly ? "SAVI knowledge graph (confirmed facts)" : "SAVI knowledge graph")]],
      ["owl:imports", [iri(`${root}/ontology`)]],
    ]),
  );

  for (const e of kept) {
    const attributes: [string, string[]][] = Object.entries(e.attributes ?? {}).flatMap(([key, raw]) => {
      const p = ontology.properties.get(key);
      if (!p || p.kind !== "data") return [];
      const values = (Array.isArray(raw) ? raw : [raw]).map((v) => typedValue(v, p.datatype)).filter((v): v is string => !!v);
      return [[term(key), values] as [string, string[]]];
    });
    out.push(
      statement(entityIri(e.id), [
        ["a", [ontology.classes.has(e.class_id) ? cls(e.class_id) : "owl:Thing"]],
        ["rdfs:label", [literal(e.name)]],
        ["skos:altLabel", (e.aliases ?? []).filter(Boolean).map(literal)],
        ["skos:definition", e.description ? [literal(e.description)] : []],
        ...attributes,
        [":reviewStatus", [literal(e.status)]],
      ]),
    );
  }

  const seen = new Set<string>();
  const triples: string[] = [];
  for (const r of facts) {
    const line = `${entityIri(r.subject_id)} ${term(r.property_id)} ${entityIri(r.object_id)} .`;
    if (seen.has(line)) continue;
    seen.add(line);
    triples.push(line);
  }
  if (triples.length) out.push(`# Facts\n${triples.join("\n")}\n`);
  return out.join("\n");
}
