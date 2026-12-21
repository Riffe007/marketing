import { describe, expect, it } from "vitest";
import { Ontology, type OntoClass, type OntoProperty } from "@/lib/knowledge/ontology";
import {
  batchChunks,
  checkValue,
  evidenceFound,
  mergePatch,
  nameKey,
  orientFact,
  resumePoint,
  resolveEntity,
  validateExtraction,
  type Batch,
  type Candidate,
  type ExtractedEntity,
} from "@/lib/knowledge/extract";

const cls = (id: string, parent_id: string | null): OntoClass => ({ id, label: id, definition: id, parent_id, equivalent_iri: null });
const link = (id: string, domain_id: string, range_id: string, is_symmetric = false): OntoProperty => ({
  id, kind: "object", label: id, inverse_label: null, definition: id, domain_id, range_id, datatype: null, is_symmetric, equivalent_iri: null,
});
const attr = (id: string, domain_id: string, datatype: OntoProperty["datatype"]): OntoProperty => ({
  id, kind: "data", label: id, inverse_label: null, definition: id, domain_id, range_id: null, datatype, is_symmetric: false, equivalent_iri: null,
});

const ontology = new Ontology(
  [
    cls("Thing", null),
    cls("Organization", "Thing"),
    cls("GovernmentAgency", "Organization"),
    cls("Offering", "Thing"),
    cls("Benefit", "Offering"),
    cls("Program", "Offering"),
    cls("Audience", "Thing"),
  ],
  [
    link("offeredBy", "Offering", "Organization"),
    link("administeredBy", "Benefit", "GovernmentAgency"),
    link("serves", "Offering", "Audience"),
    link("partnersWith", "Organization", "Organization", true),
    attr("url", "Thing", "url"),
  ],
);

const batch: Batch = {
  chunks: [
    { id: 11, content: "SAVI runs the Benefits Navigator program for transitioning service members." },
    { id: 12, content: "The Post-9/11 GI Bill is administered by the Department of Veterans Affairs. SAVI works with the “Local Chamber”." },
  ],
};

const entity = (ref: string, cls: string, name: string, extra: Record<string, unknown> = {}) => ({ ref, class: cls, name, ...extra });

describe("batchChunks", () => {
  it("groups consecutive chunks up to the size and keeps long chunks alone", () => {
    const chunks = [
      { id: 1, content: "a".repeat(3000) },
      { id: 2, content: "b".repeat(2500) },
      { id: 3, content: "c".repeat(1000) },
      { id: 4, content: "d".repeat(9000) },
      { id: 5, content: "e".repeat(10) },
    ];
    expect(batchChunks(chunks, 6000).map((b) => b.chunks.map((c) => c.id))).toEqual([[1, 2], [3], [4], [5]]);
    expect(batchChunks([])).toEqual([]);
  });
});

describe("text checks", () => {
  it("normalises names so punctuation, case and a leading 'the' do not count", () => {
    expect(nameKey("Post-9/11 GI Bill")).toBe(nameKey("the Post 9/11 GI bill"));
    expect(nameKey("Veterans' Affairs")).toBe(nameKey("Veterans Affairs"));
    expect(nameKey("Theater Group")).toBe("theater group");
  });

  it("finds evidence across whitespace, quote and dash differences, in order across an ellipsis", () => {
    const text = batch.chunks.map((c) => c.content).join("\n\n");
    expect(evidenceFound('SAVI works with the "Local Chamber"', text)).toBe(true);
    expect(evidenceFound("Post–9/11 GI  Bill is administered by", text)).toBe(true);
    expect(evidenceFound("SAVI runs ... transitioning service members", text)).toBe(true);
    expect(evidenceFound("transitioning service members ... SAVI runs the", text)).toBe(false);
    expect(evidenceFound("SAVI runs a free legal clinic", text)).toBe(false);
    expect(evidenceFound("SAVI", text)).toBe(false);
  });

  it("checks attribute values against their datatype", () => {
    expect(checkValue("url", "https://savivets.org")).toBe("https://savivets.org");
    expect(checkValue("url", "javascript:alert(1)")).toBeNull();
    expect(checkValue("url", "savivets.org")).toBeNull();
    expect(checkValue("date", "2026-11-11")).toBe("2026-11-11");
    expect(checkValue("date", "2026-02-30")).toBeNull();
    expect(checkValue("date", "November 11")).toBeNull();
    expect(checkValue("number", "42")).toBe(42);
    expect(checkValue("number", "many")).toBeNull();
    expect(checkValue("text", "Free")).toBe("Free");
    expect(checkValue("text", "x".repeat(301))).toBeNull();
  });
});

describe("validateExtraction", () => {
  const raw = {
    entities: [
      entity("e1", "Program", "Benefits Navigator", { attributes: { url: "https://savivets.org/navigator", cost: "Free" }, chunks: [11, 99] }),
      entity("e2", "Audience", "transitioning service members", { chunks: [11] }),
      entity("e3", "Organization", "SAVI", { chunks: [11, 12] }),
      entity("e4", "Benefit", "Post-9/11 GI Bill", { aliases: ["GI Bill", "Post 9/11 GI Bill", "GI Bill"], chunks: [12] }),
      entity("e5", "GovernmentAgency", "Department of Veterans Affairs", { aliases: ["VA"], attributes: { url: "not a url" } }),
      entity("e6", "Spaceship", "Enterprise"),
      entity("e7", "Organization", "Local Chamber", { chunks: [12] }),
    ],
    facts: [
      { subject: "e1", property: "serves", object: "e2", evidence: "Benefits Navigator program for transitioning service members", confidence: 1.4, chunk: 11 },
      { subject: "e1", property: "offeredBy", object: "e3", evidence: "SAVI runs the Benefits Navigator program", confidence: 0.9, chunk: 99 },
      { subject: "e4", property: "administeredBy", object: "e5", evidence: "is administered by the Department of Veterans Affairs", confidence: 0.95, chunk: 12 },
      // Not in the text.
      { subject: "e1", property: "offeredBy", object: "e5", evidence: "The VA funds the Benefits Navigator", confidence: 0.8 },
      // The ontology does not allow it: an audience does not serve a program.
      { subject: "e2", property: "serves", object: "e1", evidence: "Benefits Navigator program for transitioning service members", confidence: 0.8 },
      // Unknown class, so unknown entity.
      { subject: "e6", property: "partnersWith", object: "e3", evidence: "SAVI works with the Local Chamber", confidence: 0.8 },
      // Unknown link.
      { subject: "e3", property: "funds", object: "e7", evidence: "SAVI works with the Local Chamber", confidence: 0.8 },
      // Symmetric, given both ways: kept once.
      { subject: "e3", property: "partnersWith", object: "e7", evidence: "SAVI works with the Local Chamber", confidence: 0.7 },
      { subject: "e7", property: "partnersWith", object: "e3", evidence: "SAVI works with the Local Chamber", confidence: 0.8 },
    ],
  };
  const result = validateExtraction(raw, batch, ontology);
  const byRef = Object.fromEntries(result.entities.map((e) => [e.ref, e]));

  it("drops entities of unknown classes and attributes that do not fit", () => {
    expect(byRef.e6).toBeUndefined();
    expect(byRef.e1.attributes).toEqual({ url: "https://savivets.org/navigator" });
    expect(byRef.e5.attributes).toEqual({});
    expect(result.dropped.some((d) => d.includes("Spaceship"))).toBe(true);
  });

  it("keeps only chunk ids from the batch, and finds mentions when none are given", () => {
    expect(byRef.e1.chunks).toEqual([11]);
    expect(byRef.e5.chunks).toEqual([12]);
  });

  it("dedupes aliases by name and leaves out the name itself", () => {
    expect(byRef.e4.aliases).toEqual(["GI Bill"]);
  });

  it("keeps facts that follow the ontology and are quoted from the text", () => {
    const facts = result.facts.map((f) => `${f.subject} ${f.property} ${f.object}`);
    expect(facts).toEqual(["e1 serves e2", "e1 offeredBy e3", "e4 administeredBy e5", "e7 partnersWith e3"]);
    expect(result.facts[0].confidence).toBe(1);
    // A chunk id outside the batch is replaced by the chunk the evidence comes from.
    expect(result.facts[1].chunk).toBe(11);
  });

  it("orients symmetric facts either way and refuses reversed one-way facts", () => {
    expect(orientFact(ontology, "Organization", "partnersWith", "GovernmentAgency")).toBe("forward");
    expect(orientFact(ontology, "Audience", "serves", "Program")).toBeNull();
    expect(orientFact(ontology, "Benefit", "administeredBy", "Organization")).toBeNull();
  });

  it("swaps a symmetric fact that only fits the other way round", () => {
    const asym = new Ontology(
      [cls("Thing", null), cls("Organization", "Thing"), cls("Program", "Thing")],
      [link("worksWith", "Organization", "Program", true)],
    );
    expect(orientFact(asym, "Program", "worksWith", "Organization")).toBe("reverse");
    const r = validateExtraction(
      {
        entities: [entity("p", "Program", "Benefits Navigator"), entity("o", "Organization", "SAVI")],
        facts: [{ subject: "p", property: "worksWith", object: "o", evidence: "SAVI runs the Benefits Navigator" }],
      },
      batch,
      asym,
    );
    expect(r.facts.map((f) => [f.subject, f.object, f.confidence])).toEqual([["o", "p", 0.5]]);
  });

  it("merges an entity named twice in a batch, into the more specific class", () => {
    const r = validateExtraction(
      {
        entities: [
          entity("a", "Organization", "Department of Veterans Affairs"),
          entity("b", "GovernmentAgency", "the Department of Veterans Affairs", { aliases: ["VA"] }),
          entity("c", "Benefit", "Post-9/11 GI Bill"),
        ],
        facts: [{ subject: "c", property: "administeredBy", object: "b", evidence: "administered by the Department of Veterans Affairs" }],
      },
      batch,
      ontology,
    );
    expect(r.entities.map((e) => [e.ref, e.class_id, e.aliases])).toEqual([
      ["a", "GovernmentAgency", ["VA"]],
      ["c", "Benefit", []],
    ]);
    expect(r.facts.map((f) => `${f.subject} ${f.property} ${f.object}`)).toEqual(["c administeredBy a"]);
  });

  it("does not merge same names in unrelated classes", () => {
    const r = validateExtraction(
      { entities: [entity("a", "Program", "Veterans"), entity("b", "Audience", "Veterans")], facts: [] },
      batch,
      ontology,
    );
    expect(r.entities).toHaveLength(2);
  });

  it("copes with answers that are not the expected shape", () => {
    expect(validateExtraction(null, batch, ontology)).toEqual({ entities: [], facts: [], dropped: [] });
    expect(validateExtraction({ entities: "x", facts: [null, 3] }, batch, ontology).facts).toEqual([]);
  });
});

describe("resolveEntity", () => {
  const candidate = (over: Partial<Candidate>): Candidate => ({
    id: "x", class_id: "Benefit", name: "X", aliases: [], description: null, attributes: {}, status: "extracted", ...over,
  });
  const gi = { class_id: "Benefit", name: "Post 9/11 GI Bill", aliases: [] };

  it("matches by normalised name or alias within the class family", () => {
    const hit = resolveEntity(ontology, gi, [
      candidate({ id: "agency", class_id: "Organization", name: "Post-9/11 GI Bill" }),
      candidate({ id: "offering", class_id: "Offering", name: "The Post-9/11 GI Bill" }),
    ]);
    expect(hit).toEqual({ match: expect.objectContaining({ id: "offering" }), by: "name" });
    expect(resolveEntity(ontology, gi, [candidate({ id: "a", aliases: ["post-9/11 gi bill"] })])?.match.id).toBe("a");
  });

  it("prefers the same class, then confirmed entities", () => {
    const hit = resolveEntity(ontology, gi, [
      candidate({ id: "general", class_id: "Offering", name: "Post-9/11 GI Bill", status: "confirmed" }),
      candidate({ id: "same", name: "Post 9/11 GI Bill" }),
    ]);
    expect(hit?.match.id).toBe("same");
  });

  it("falls back to similarity at or above the threshold", () => {
    const candidates = [
      candidate({ id: "close", name: "Montgomery GI Bill", similarity: 0.87 }),
      candidate({ id: "closer", name: "GI Bill education benefits", similarity: 0.91 }),
      candidate({ id: "other-family", class_id: "Audience", name: "GI Bill users", similarity: 0.99 }),
    ];
    expect(resolveEntity(ontology, gi, candidates)).toEqual({ match: expect.objectContaining({ id: "closer" }), by: "similarity" });
    expect(resolveEntity(ontology, gi, candidates.slice(0, 1))).toBeNull();
    expect(resolveEntity(ontology, gi, [])).toBeNull();
  });
});

describe("mergePatch", () => {
  const incoming: ExtractedEntity = {
    ref: "e1", class_id: "GovernmentAgency", name: "VA", aliases: ["Veterans Affairs"], description: "Runs VA benefits.",
    attributes: { url: "https://va.gov" }, chunks: [1],
  };
  const existing: Candidate = {
    id: "1", class_id: "Organization", name: "Department of Veterans Affairs", aliases: ["va"], description: null,
    attributes: { url: "https://www.va.gov" }, status: "extracted",
  };

  it("moves an extracted entity to a more specific class, adds names and fills gaps", () => {
    expect(mergePatch(ontology, existing, incoming)).toEqual({
      class_id: "GovernmentAgency",
      aliases: ["va", "Veterans Affairs"],
      description: "Runs VA benefits.",
      attributes: { url: "https://va.gov" },
    });
  });

  it("never overwrites a confirmed entity's values or class", () => {
    expect(mergePatch(ontology, { ...existing, status: "confirmed", description: "Kept." }, incoming)).toEqual({
      aliases: ["va", "Veterans Affairs"],
    });
  });

  it("returns null when nothing changes", () => {
    expect(
      mergePatch(ontology, { ...existing, class_id: "GovernmentAgency", aliases: ["VA", "Veterans Affairs"], description: "d", attributes: { url: "https://va.gov" } }, incoming),
    ).toBeNull();
  });
});

describe("resumePoint", () => {
  it("carries on after the parts already read, unless the document changed size", () => {
    expect(resumePoint({ graph_parts: 9, graph_progress: 4 }, 9)).toBe(4);
    expect(resumePoint({ graph_parts: 9, graph_progress: 4 }, 10)).toBe(0);
    expect(resumePoint({ graph_parts: 0, graph_progress: 0 }, 9)).toBe(0);
    expect(resumePoint({ graph_parts: null, graph_progress: null }, 9)).toBe(0);
    // Read to the end before: reading again starts from the beginning.
    expect(resumePoint({ graph_parts: 9, graph_progress: 9 }, 9)).toBe(0);
  });
});
