/**
 * Reads a document into the knowledge graph against the real local database (its ontology
 * rules, triggers and constraints), with the AI model and embeddings replaced by fixed answers.
 * Needs `supabase start`; refuses to run against anything but a local database.
 */
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fixed embeddings: one strong axis per distinct normalised name, so equal names land together.
vi.mock("@/lib/kb", () => {
  const axis = (text: string) => {
    let h = 0;
    for (const ch of text.toLowerCase().replace(/[^a-z0-9]/g, "")) h = (h * 31 + ch.charCodeAt(0)) % 1500;
    return h;
  };
  return {
    embed: async (_db: unknown, texts: string[]) =>
      texts.map((t) => {
        const name = t.split(/[.:]/)[1] ?? t;
        const v = new Array(1536).fill(0);
        v[axis(name)] = 1;
        return v;
      }),
  };
});

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(url)) throw new Error(`Refusing: ${url} is not a local database.`);
const db: SupabaseClient = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const TEXT = [
  "The Post-9/11 GI Bill is administered by the Department of Veterans Affairs. It helps Veterans pay for college and training.",
  "SAVI runs a free resume workshop for transitioning service members. The resume workshop prepares people to use the Post-9/11 GI Bill.",
];

/** A model that always gives this answer, and records what it was asked. */
function fakeModel(answer: unknown) {
  const calls: string[] = [];
  return {
    calls,
    model: {
      id: "fake",
      model: "fake-model",
      label: "Fake",
      chat: {
        provider: "openai",
        complete: async (request: { messages: { content: string }[] }) => {
          calls.push(request.messages[1].content);
          const text = JSON.stringify(answer);
          return { text, toolCalls: [], message: { role: "assistant", content: text }, usage: { inputTokens: 1, outputTokens: 1 }, stopReason: "end" };
        },
      },
    } as never,
  };
}

type Answer = { entities: Record<string, unknown>[]; facts: Record<string, unknown>[] };

const answer = (chunkIds: number[]): Answer => ({
  entities: [
    { ref: "gi", class: "Benefit", name: "Post-9/11 GI Bill", aliases: ["GI Bill"], description: "Helps Veterans pay for college.", chunks: [chunkIds[0], chunkIds[1]] },
    { ref: "va", class: "GovernmentAgency", name: "Department of Veterans Affairs", aliases: ["VA"], chunks: [chunkIds[0]] },
    { ref: "vets", class: "Audience", name: "Veterans", chunks: [chunkIds[0]] },
    { ref: "tsm", class: "Audience", name: "Transitioning service members", chunks: [chunkIds[1]] },
    { ref: "savi", class: "Organization", name: "SAVI", chunks: [chunkIds[1]] },
    { ref: "ws", class: "Program", name: "Resume workshop", attributes: { cost: "Free" }, chunks: [chunkIds[1]] },
  ],
  facts: [
    { subject: "gi", property: "administeredBy", object: "va", evidence: "administered by the Department of Veterans Affairs", confidence: 0.95, chunk: chunkIds[0] },
    { subject: "gi", property: "serves", object: "vets", evidence: "helps Veterans pay for college", confidence: 0.9, chunk: chunkIds[0] },
    { subject: "ws", property: "offeredBy", object: "savi", evidence: "SAVI runs a free resume workshop", confidence: 0.9, chunk: chunkIds[1] },
    { subject: "ws", property: "serves", object: "tsm", evidence: "resume workshop for transitioning service members", confidence: 0.9, chunk: chunkIds[1] },
    { subject: "ws", property: "preparesFor", object: "gi", evidence: "prepares people to use the Post-9/11 GI Bill", confidence: 0.8, chunk: chunkIds[1] },
    // Not allowed by the ontology: an audience is not administered.
    { subject: "vets", property: "administeredBy", object: "va", evidence: "administered by the Department of Veterans Affairs", confidence: 0.5, chunk: chunkIds[0] },
    // Evidence the text does not contain: the model filling a gap.
    { subject: "gi", property: "offeredBy", object: "savi", evidence: "SAVI pays the GI Bill", confidence: 0.4, chunk: chunkIds[0] },
  ],
});

let documentId = "";
let chunkIds: number[] = [];
const createdEntities = new Set<string>();

beforeAll(async () => {
  const { data: doc, error } = await db.from("kb_documents").insert({ title: "Integration test: GI Bill guide" }).select("id").single();
  if (error) throw error;
  documentId = doc.id;
  const vector = new Array(1536).fill(0);
  vector[0] = 1;
  const { data: chunks, error: chunkError } = await db
    .from("kb_chunks")
    .insert(TEXT.map((content) => ({ document_id: documentId, content, embedding: vector })))
    .select("id")
    .order("id");
  if (chunkError) throw chunkError;
  chunkIds = chunks.map((c) => c.id);
});

afterAll(async () => {
  if (documentId) await db.from("kb_documents").delete().eq("id", documentId);
  const { data: ids } = await db.from("kg_entities").select("id").in("name", ["Post-9/11 GI Bill", "Department of Veterans Affairs", "Veterans", "Transitioning service members", "SAVI", "Resume workshop"]);
  for (const e of ids ?? []) createdEntities.add(e.id);
  if (createdEntities.size) await db.from("kg_entities").delete().in("id", [...createdEntities]);
});

describe("reading a document into the knowledge graph", () => {
  it("writes the entities and the facts the ontology allows, with their evidence", async () => {
    const { extractDocumentGraph } = await import("@/lib/knowledge/extract");
    const fake = fakeModel(answer(chunkIds));
    const outcome = await extractDocumentGraph(db, documentId, { model: fake.model });
    expect(outcome.status).toBe("done");
    expect(fake.calls[0]).toContain(`[chunk ${chunkIds[0]}]`);

    const { data: facts } = await db.from("kg_relations").select("property_id, status, evidence").eq("document_id", documentId);
    expect(facts?.map((f) => f.property_id).sort()).toEqual(["administeredBy", "offeredBy", "preparesFor", "serves", "serves"]);
    expect(facts?.every((f) => f.status === "extracted" && f.evidence)).toBe(true);

    const { data: workshop } = await db.from("kg_entities").select("id, attributes").eq("name", "Resume workshop").single();
    expect(workshop?.attributes).toEqual({ cost: "Free" });
    const { count: mentions } = await db.from("kg_mentions").select("chunk_id", { count: "exact", head: true }).in("chunk_id", chunkIds);
    expect(mentions).toBe(7);

    const { data: doc } = await db.from("kb_documents").select("graph_status, graph_error, graph_parts, graph_progress").eq("id", documentId).single();
    expect(doc).toMatchObject({ graph_status: "done", graph_error: null, graph_parts: 1, graph_progress: 1 });
  });

  it("reading again matches existing entities instead of duplicating them, and keeps confirmed facts", async () => {
    const { extractDocumentGraph } = await import("@/lib/knowledge/extract");
    await db.from("kg_relations").update({ status: "confirmed" }).eq("document_id", documentId).eq("property_id", "administeredBy");

    const again = answer(chunkIds);
    // The same benefit, written slightly differently.
    again.entities[0] = { ...again.entities[0], name: "Post 9/11 GI Bill", aliases: [] };
    const outcome = await extractDocumentGraph(db, documentId, { model: fakeModel(again).model });
    expect(outcome.status).toBe("done");

    const { data: bills } = await db.from("kg_entities").select("id, name, aliases").ilike("name", "%GI Bill%");
    expect(bills).toHaveLength(1);
    expect(bills?.[0].aliases).toContain("Post 9/11 GI Bill");

    const { data: facts } = await db.from("kg_relations").select("property_id, status").eq("document_id", documentId);
    expect(facts).toHaveLength(5);
    expect(facts?.find((f) => f.property_id === "administeredBy")?.status).toBe("confirmed");
  });

  it("the graph can then be walked from the workshop to the agency", async () => {
    const { data: workshop } = await db.from("kg_entities").select("id").eq("name", "Resume workshop").single();
    const { data: facts } = await db.rpc("kg_neighbourhood", { entity: workshop!.id, depth: 2 });
    const names = (facts ?? []).map((f: { object_name: string }) => f.object_name);
    expect(names).toContain("Department of Veterans Affairs");
  });
});
