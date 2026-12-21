import { describe, expect, it } from "vitest";
import { Ontology, type OntoClass, type OntoProperty } from "@/lib/knowledge/ontology";
import { graphToTurtle, iri, literal, ontologyToTurtle, type GraphEntity, type GraphRelation } from "@/lib/knowledge/turtle";

const BASE = "https://hub.example.org";

const cls = (id: string, parent: string | null, equivalent: string | null = null): OntoClass => ({
  id,
  label: id,
  definition: `A ${id}.`,
  parent_id: parent,
  equivalent_iri: equivalent,
});

const prop = (p: Partial<OntoProperty> & Pick<OntoProperty, "id" | "kind" | "domain_id">): OntoProperty => ({
  label: p.id,
  inverse_label: null,
  definition: `The ${p.id}.`,
  range_id: null,
  datatype: null,
  is_symmetric: false,
  equivalent_iri: null,
  ...p,
});

const ontology = new Ontology(
  [
    cls("Thing", null, "http://www.w3.org/2002/07/owl#Thing"),
    cls("Organization", "Thing", "https://schema.org/Organization"),
    cls("GovernmentAgency", "Organization"),
    cls("Offering", "Thing"),
    cls("Benefit", "Offering"),
    cls("Event", "Thing"),
  ],
  [
    prop({ id: "offeredBy", kind: "object", domain_id: "Offering", range_id: "Organization", equivalent_iri: "https://schema.org/provider" }),
    prop({ id: "partnersWith", kind: "object", domain_id: "Organization", range_id: "Organization", is_symmetric: true }),
    prop({ id: "url", kind: "data", domain_id: "Thing", datatype: "url" }),
    prop({ id: "startDate", kind: "data", domain_id: "Event", datatype: "date" }),
    prop({ id: "cost", kind: "data", domain_id: "Offering", datatype: "number" }),
    prop({ id: "observedOn", kind: "data", domain_id: "Event", datatype: "text" }),
  ],
);

/**
 * A small Turtle checker: tokenises the document and checks every statement has the shape
 * subject predicate object (, object)* (; predicate object (, object)*)* . and that every
 * prefix used was declared. Enough to catch escaping and punctuation mistakes.
 */
function checkTurtle(doc: string) {
  const token =
    /\s+|#[^\n]*|<([^<>"{}|^`\\\u0000-\u0020]*)>|"((?:[^"\\\n\r]|\\[tbnrf"'\\]|\\u[0-9A-Fa-f]{4})*)"|\^\^|@prefix|([A-Za-z][\w-]*)?:([A-Za-z0-9_][\w-]*)?|[.,;]|\ba\b/y;
  const tokens: { kind: string; value: string }[] = [];
  const declared = new Set<string>();
  let i = 0;
  while (i < doc.length) {
    token.lastIndex = i;
    const m = token.exec(doc);
    if (!m || m[0].length === 0) throw new Error(`Bad Turtle at ${i}: ${JSON.stringify(doc.slice(i, i + 40))}`);
    i = token.lastIndex;
    const t = m[0];
    if (/^\s/.test(t) || t.startsWith("#")) continue;
    if (t.startsWith("<")) tokens.push({ kind: "iri", value: t });
    else if (t.startsWith('"')) tokens.push({ kind: "lit", value: t });
    else if (t === "^^" || t === "@prefix" || t === "." || t === "," || t === ";") tokens.push({ kind: t, value: t });
    else if (t === "a") tokens.push({ kind: "a", value: t });
    else tokens.push({ kind: "pname", value: t });
  }
  let p = 0;
  const next = () => tokens[p++];
  const peek = () => tokens[p];
  const term = (allowLiteral: boolean) => {
    const t = next();
    if (!t) throw new Error("Unexpected end");
    if (t.kind === "pname") {
      const prefix = t.value.slice(0, t.value.indexOf(":"));
      if (!declared.has(prefix)) throw new Error(`Undeclared prefix "${prefix}:"`);
      return;
    }
    if (t.kind === "iri") return;
    if (t.kind === "lit" && allowLiteral) {
      if (peek()?.kind === "^^") {
        next();
        term(false);
      }
      return;
    }
    throw new Error(`Unexpected ${t.value}`);
  };
  while (p < tokens.length) {
    if (peek().kind === "@prefix") {
      next();
      const name = next();
      if (name.kind !== "pname" || !name.value.endsWith(":")) throw new Error(`Bad prefix ${name.value}`);
      if (next().kind !== "iri" || next().kind !== ".") throw new Error("Bad prefix line");
      declared.add(name.value.slice(0, -1));
      continue;
    }
    term(false);
    for (;;) {
      if (peek()?.kind === "a") next();
      else term(false);
      term(true);
      while (peek()?.kind === ",") {
        next();
        term(true);
      }
      const end = next();
      if (end?.kind === ".") break;
      if (end?.kind !== ";") throw new Error(`Expected ; or . but found ${end?.value}`);
    }
  }
  return true;
}

describe("literal and iri", () => {
  it("escapes quotes, backslashes, newlines and control characters", () => {
    expect(literal('He said "hi"\\ok\nnext\tline\r')).toBe('"He said \\"hi\\"\\\\ok\\nnext\\tline\\r"');
    expect(literal("bell\u0007")).toBe('"bell\\u0007"');
    expect(checkTurtle(`@prefix : <${BASE}/o#> .\n:x :y ${literal('a "b" \\ c\nd')} .`)).toBe(true);
  });

  it("percent-encodes characters an IRI may not hold", () => {
    expect(iri('https://x.org/a b<c>"d')).toBe("<https://x.org/a%20b%3Cc%3E%22d>");
  });
});

describe("ontologyToTurtle", () => {
  const ttl = ontologyToTurtle(ontology, BASE);

  it("is well formed", () => {
    expect(checkTurtle(ttl)).toBe(true);
  });

  it("declares the ontology, the prefixes and the review status annotation", () => {
    expect(ttl).toContain(`@prefix : <${BASE}/ontology#> .`);
    expect(ttl).toContain("@prefix schema: <https://schema.org/> .");
    expect(ttl).toContain(`<${BASE}/ontology>\n    a owl:Ontology`);
    expect(ttl).toMatch(/:reviewStatus\n {4}a owl:AnnotationProperty/);
  });

  it("writes the class hierarchy with the root as owl:Thing", () => {
    expect(ttl).not.toMatch(/^:Thing/m);
    expect(ttl).not.toContain("owl:Thing\n    a owl:Class");
    expect(ttl).toMatch(/:Organization\n {4}a owl:Class ;[\s\S]*?rdfs:subClassOf owl:Thing ;\n {4}owl:equivalentClass <https:\/\/schema.org\/Organization> \./);
    expect(ttl).toMatch(/:GovernmentAgency\n[\s\S]*?rdfs:subClassOf :Organization \./);
    expect(ttl).toMatch(/:Benefit\n[\s\S]*?rdfs:subClassOf :Offering \./);
  });

  it("gives object properties class ranges and data properties datatypes", () => {
    expect(ttl).toMatch(/:offeredBy\n {4}a owl:ObjectProperty ;[\s\S]*?rdfs:domain :Offering ;\n {4}rdfs:range :Organization ;\n {4}owl:equivalentProperty <https:\/\/schema.org\/provider> \./);
    expect(ttl).toMatch(/:url\n {4}a owl:DatatypeProperty ;[\s\S]*?rdfs:domain owl:Thing ;\n {4}rdfs:range xsd:anyURI \./);
    expect(ttl).toMatch(/:startDate\n[\s\S]*?rdfs:range xsd:date \./);
    expect(ttl).toMatch(/:cost\n[\s\S]*?rdfs:range xsd:decimal \./);
    expect(ttl).toMatch(/:observedOn\n[\s\S]*?rdfs:range xsd:string \./);
  });

  it("marks symmetric properties", () => {
    expect(ttl).toContain(":partnersWith\n    a owl:ObjectProperty, owl:SymmetricProperty ;");
    expect(ttl).toContain(":offeredBy\n    a owl:ObjectProperty ;");
  });
});

describe("graphToTurtle", () => {
  const entities: GraphEntity[] = [
    {
      id: "e1",
      class_id: "Benefit",
      name: 'The "Post-9/11" GI Bill',
      aliases: ["Chapter 33", "GI Bill"],
      description: "Pays for school.\nAnd housing.",
      attributes: { url: "https://va.gov/education", cost: "0", bogus: "ignored" },
      status: "confirmed",
    },
    { id: "e2", class_id: "GovernmentAgency", name: "VA", aliases: [], description: null, attributes: {}, status: "extracted" },
    { id: "e3", class_id: "Organization", name: "Partner Org", aliases: [], description: null, attributes: {}, status: "extracted" },
    { id: "e4", class_id: "Event", name: "Fair", aliases: [], description: null, attributes: { startDate: "2027-01-05" }, status: "extracted" },
  ];
  const relations: GraphRelation[] = [
    { subject_id: "e1", property_id: "offeredBy", object_id: "e2", status: "confirmed" },
    { subject_id: "e2", property_id: "partnersWith", object_id: "e3", status: "extracted" },
    { subject_id: "e1", property_id: "offeredBy", object_id: "e3", status: "rejected" },
  ];
  const e = (id: string) => `<${BASE}/entity/${id}>`;

  it("is well formed", () => {
    expect(checkTurtle(graphToTurtle(entities, relations, ontology, BASE))).toBe(true);
    expect(checkTurtle(graphToTurtle(entities, relations, ontology, BASE, { confirmedOnly: true }))).toBe(true);
  });

  it("writes entities with labels, aliases, definitions, typed attributes and review status", () => {
    const ttl = graphToTurtle(entities, relations, ontology, BASE);
    expect(ttl).toContain(`${e("e1")}\n    a :Benefit ;`);
    expect(ttl).toContain('rdfs:label "The \\"Post-9/11\\" GI Bill"');
    expect(ttl).toContain('skos:altLabel "Chapter 33", "GI Bill"');
    expect(ttl).toContain('skos:definition "Pays for school.\\nAnd housing."');
    expect(ttl).toContain(':url "https://va.gov/education"^^xsd:anyURI');
    expect(ttl).toContain(':cost "0"^^xsd:decimal');
    expect(ttl).toContain(':startDate "2027-01-05"^^xsd:date');
    expect(ttl).not.toContain("bogus");
    expect(ttl).toContain(':reviewStatus "confirmed"');
    expect(ttl).toContain(':reviewStatus "extracted"');
  });

  it("leaves out rejected facts", () => {
    const ttl = graphToTurtle(entities, relations, ontology, BASE);
    expect(ttl).toContain(`${e("e1")} :offeredBy ${e("e2")} .`);
    expect(ttl).toContain(`${e("e2")} :partnersWith ${e("e3")} .`);
    expect(ttl).not.toContain(`${e("e1")} :offeredBy ${e("e3")} .`);
  });

  it("writes only confirmed facts, and the entities they need, when asked", () => {
    const ttl = graphToTurtle(entities, relations, ontology, BASE, { confirmedOnly: true });
    expect(ttl).toContain(`${e("e1")} :offeredBy ${e("e2")} .`);
    expect(ttl).not.toContain(":partnersWith");
    expect(ttl).toContain(`${e("e2")}\n    a :GovernmentAgency`);
    expect(ttl).not.toContain(e("e3"));
    expect(ttl).not.toContain(e("e4"));
  });

  it("encodes entity ids safely in IRIs", () => {
    const ttl = graphToTurtle([{ ...entities[1], id: "a b>c" }], [], ontology, BASE);
    expect(ttl).toContain(`<${BASE}/entity/a%20b%3Ec>`);
    expect(checkTurtle(ttl)).toBe(true);
  });
});
