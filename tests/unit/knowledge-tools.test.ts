import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntityMatch, Fact } from "@/lib/knowledge/search";

const search = vi.hoisted(() => ({
  findEntities: vi.fn(),
  neighbourhood: vi.fn(),
  retrieveKnowledge: vi.fn(),
}));
const ontologyMock = vi.hoisted(() => ({ loadOntology: vi.fn() }));

vi.mock("@/lib/knowledge/search", () => ({
  ENTITY_MATCH_THRESHOLD: 0.45,
  factLine: (f: Fact) => `${f.subject_name} —${f.property_label}→ ${f.object_name}${f.status === "confirmed" ? "" : " (unconfirmed)"}`,
  ...search,
}));
vi.mock("@/lib/knowledge/ontology", () => ontologyMock);

const { KNOWLEDGE_TOOLS, MAX_CHARS, fit } = await import("@/lib/tools/knowledge");

const tool = (name: string) => {
  const t = KNOWLEDGE_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return t;
};

const ID = "11111111-2222-4333-8444-555555555555";
const entityRow = {
  id: ID,
  class_id: "Benefit",
  name: "GI Bill",
  aliases: ["Chapter 33"],
  description: "Pays for school.",
  attributes: { url: "https://va.gov" },
  status: "confirmed",
};

function ctx(row: unknown = entityRow, documents = 3) {
  const query = {
    select: () => query,
    eq: vi.fn(() => query),
    maybeSingle: async () => ({ data: row, error: null }),
    // Awaiting the query itself answers a count (how many knowledge documents there are).
    then: (resolve: (value: { count: number; error: null }) => unknown) => resolve({ count: documents, error: null }),
  };
  return { supabase: { from: vi.fn(() => query) } as never, userId: "u", config: {}, query };
}

const match = (over: Partial<EntityMatch> = {}): EntityMatch => ({
  id: ID,
  class_id: "Benefit",
  name: "GI Bill",
  aliases: [],
  description: null,
  status: "extracted",
  similarity: 0.8,
  ...over,
});

const fact = (hop: number, over: Partial<Fact> = {}): Fact => ({
  relation_id: hop * 100 + Math.floor(Math.random() * 99),
  hop,
  subject_id: ID,
  subject_name: "GI Bill",
  subject_class: "Benefit",
  property_id: "administeredBy",
  property_label: "administered by",
  object_id: "99999999-2222-4333-8444-555555555555",
  object_name: "VA",
  object_class: "GovernmentAgency",
  status: "extracted",
  confidence: 0.9,
  evidence: "The VA runs the GI Bill.",
  document_id: "d1",
  document_title: "Benefits guide",
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe("knowledge tools", () => {
  it("are all read-only and never publish", () => {
    expect(KNOWLEDGE_TOOLS.map((t) => t.name)).toEqual([
      "search_knowledge_base",
      "find_entities",
      "explore_entity",
      "describe_ontology",
    ]);
    for (const t of KNOWLEDGE_TOOLS) {
      expect(t.sideEffect).toBe(false);
      expect(t.publishes).toBeFalsy();
    }
  });
});

describe("search_knowledge_base", () => {
  it("needs a query", async () => {
    await expect(tool("search_knowledge_base").execute({}, ctx())).rejects.toThrow(/query/);
    await expect(tool("search_knowledge_base").execute({ query: "  " }, ctx())).rejects.toThrow(/query/);
  });

  it("returns entities, facts with their source, and passages", async () => {
    search.retrieveKnowledge.mockResolvedValue({
      entities: [match()],
      facts: [fact(1)],
      passages: [{ id: 1, document_id: "d1", title: "Benefits guide", content: "The GI Bill pays tuition.", similarity: 0.8, score: 1 }],
    });
    const out = (await tool("search_knowledge_base").execute({ query: "GI Bill", limit: 99 }, ctx())) as Record<string, unknown>;
    expect(search.retrieveKnowledge.mock.calls[0][2].passages).toBe(12);
    expect(out.entities).toEqual([{ id: ID, name: "GI Bill", class: "Benefit", status: "unconfirmed" }]);
    expect(out.facts).toEqual([{ fact: "GI Bill —administered by→ VA (unconfirmed)", source: "Benefits guide" }]);
    expect(out.passages).toEqual([{ source: "Benefits guide", text: "The GI Bill pays tuition." }]);
  });

  it("says when nothing matched", async () => {
    search.retrieveKnowledge.mockResolvedValue({ entities: [], facts: [], passages: [] });
    expect(await tool("search_knowledge_base").execute({ query: "x" }, ctx())).toMatch(/No matching/);
  });

  it("search_knowledge_base answers at once, with no embedding call, when the knowledge base is empty", async () => {
    expect(await tool("search_knowledge_base").execute({ query: "x" }, ctx(entityRow, 0))).toMatch(/empty/);
    expect(search.retrieveKnowledge).not.toHaveBeenCalled();
  });

  it("keeps its output under the cap", async () => {
    const long = "word ".repeat(400);
    search.retrieveKnowledge.mockResolvedValue({
      entities: [match()],
      facts: Array.from({ length: 30 }, (_, i) => fact(1, { relation_id: i, object_name: long.slice(0, 200) })),
      passages: Array.from({ length: 12 }, (_, i) => ({ id: i, document_id: "d", title: "T", content: long, similarity: 1, score: 1 })),
    });
    const out = await tool("search_knowledge_base").execute({ query: "x" }, ctx());
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(MAX_CHARS + 200);
    expect((out as Record<string, unknown>).truncated).toBeTruthy();
    expect(((out as Record<string, unknown[]>).passages).length).toBeGreaterThan(0);
  });
});

describe("find_entities", () => {
  const ontology = { classes: new Map([["Benefit", {}], ["Program", {}], ["Organization", {}]]) };

  it("checks class ids against the ontology and lists the valid ones", async () => {
    ontologyMock.loadOntology.mockResolvedValue(ontology);
    await expect(tool("find_entities").execute({ query: "school", classes: ["Benefit", "Benefits"] }, ctx())).rejects.toThrow(
      /Unknown class "Benefits".*Valid class ids: Benefit, Organization, Program/,
    );
    expect(search.findEntities).not.toHaveBeenCalled();
  });

  it("refuses classes that are not a list", async () => {
    await expect(tool("find_entities").execute({ query: "school", classes: "Benefit" }, ctx())).rejects.toThrow(/list/);
  });

  it("passes valid classes and returns entities with ids and similarity", async () => {
    ontologyMock.loadOntology.mockResolvedValue(ontology);
    search.findEntities.mockResolvedValue([match({ aliases: ["Chapter 33"], similarity: 0.8123 })]);
    const out = (await tool("find_entities").execute({ query: "school", classes: ["Benefit"], limit: 3 }, ctx())) as {
      entities: Record<string, unknown>[];
    };
    expect(search.findEntities.mock.calls[0][2]).toEqual({ classIds: ["Benefit"], count: 3 });
    expect(out.entities[0]).toMatchObject({ id: ID, class: "Benefit", aliases: ["Chapter 33"], similarity: 0.81, status: "unconfirmed" });
  });

  it("does not load the ontology without classes", async () => {
    search.findEntities.mockResolvedValue([]);
    expect(await tool("find_entities").execute({ query: "school" }, ctx())).toMatch(/Nothing/);
    expect(ontologyMock.loadOntology).not.toHaveBeenCalled();
  });
});

describe("explore_entity", () => {
  it("needs an id or a name, and a well-formed id", async () => {
    await expect(tool("explore_entity").execute({}, ctx())).rejects.toThrow(/entity_id or a name/);
    await expect(tool("explore_entity").execute({ entity_id: "1; drop" }, ctx())).rejects.toThrow(/entity_id/);
  });

  it("resolves a name to the best match", async () => {
    search.findEntities.mockResolvedValue([match({ similarity: 0.7 })]);
    search.neighbourhood.mockResolvedValue([fact(1, { status: "confirmed", document_title: null, document_id: null })]);
    const c = ctx();
    const out = (await tool("explore_entity").execute({ name: "GI Bill" }, c)) as Record<string, unknown>;
    expect(search.findEntities.mock.calls[0][1]).toBe("GI Bill");
    expect(c.query.eq).toHaveBeenCalledWith("id", ID);
    expect(search.neighbourhood).toHaveBeenCalledWith(expect.anything(), ID, 1, 80);
    expect(out.entity).toMatchObject({ id: ID, name: "GI Bill", attributes: { url: "https://va.gov" }, status: "confirmed" });
    expect(out.facts_hop_1).toEqual([
      expect.objectContaining({ status: "confirmed", confidence: 0.9, evidence: "The VA runs the GI Bill.", source: "entered by an admin" }),
    ]);
    expect(out).not.toHaveProperty("facts_hop_2");
  });

  it("says when no name matches well enough", async () => {
    search.findEntities.mockResolvedValue([match({ similarity: 0.3 })]);
    expect(await tool("explore_entity").execute({ name: "Nope" }, ctx())).toMatch(/find_entities/);
    expect(search.neighbourhood).not.toHaveBeenCalled();
  });

  it("groups facts by hop at depth 2 and caps depth", async () => {
    search.neighbourhood.mockResolvedValue([fact(1), fact(2), fact(2)]);
    const out = (await tool("explore_entity").execute({ entity_id: ID, depth: 5 }, ctx())) as Record<string, unknown[]>;
    expect(search.neighbourhood).toHaveBeenCalledWith(expect.anything(), ID, 2, 80);
    expect(out.facts_hop_1).toHaveLength(1);
    expect(out.facts_hop_2).toHaveLength(2);
    expect(out.facts_hop_1[0]).toMatchObject({ source: "Benefits guide", status: "unconfirmed" });
  });

  it("says when the id is unknown", async () => {
    expect(await tool("explore_entity").execute({ entity_id: ID }, ctx(null))).toMatch(/No entity/);
  });
});

describe("describe_ontology", () => {
  it("returns the ontology's description", async () => {
    ontologyMock.loadOntology.mockResolvedValue({ describe: () => "Classes: ..." });
    expect(await tool("describe_ontology").execute({}, ctx())).toBe("Classes: ...");
  });
});

describe("fit", () => {
  it("leaves small results alone", () => {
    expect(fit({ a: [1, 2] }, ["a"])).toEqual({ a: [1, 2] });
  });

  it("trims later lists first and marks the result", () => {
    const big = "x".repeat(1000);
    const out = fit({ a: [big, big], b: [big, big, big] }, ["a", "b"], 4000);
    expect(out.a).toHaveLength(2);
    expect(out.b).toHaveLength(1);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(4000 + 200);
    expect((out as Record<string, unknown>).truncated).toBeTruthy();
  });
});
