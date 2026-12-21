import type { SupabaseClient } from "@supabase/supabase-js";
import { embed } from "@/lib/kb";

/**
 * Searching SAVI's knowledge: passages by meaning and keywords together (hybrid), entities by
 * meaning, and the facts around an entity in the knowledge graph. Agents use these as tools;
 * retrieveContext in kb.ts combines them for drafting.
 */

export type Passage = { id: number; document_id: string; title: string; content: string; similarity: number; score: number };
export type EntityMatch = {
  id: string;
  class_id: string;
  name: string;
  aliases: string[];
  description: string | null;
  status: "extracted" | "confirmed";
  similarity: number;
};
export type Fact = {
  relation_id: number;
  hop: number;
  subject_id: string;
  subject_name: string;
  subject_class: string;
  property_id: string;
  property_label: string;
  object_id: string;
  object_name: string;
  object_class: string;
  status: "extracted" | "confirmed";
  confidence: number | null;
  evidence: string | null;
  document_id: string | null;
  document_title: string | null;
};

/** Entities count as named in a question above this similarity. */
export const ENTITY_MATCH_THRESHOLD = 0.45;

export async function searchPassages(
  supabase: SupabaseClient,
  query: string,
  opts: { count?: number; embedding?: number[]; entityIds?: string[] } = {},
): Promise<Passage[]> {
  const embedding = opts.embedding ?? (await embed(supabase, [query.slice(0, 4000)]))[0];
  const { data, error } = await supabase.rpc("search_kb_hybrid", {
    query_embedding: embedding,
    query_text: query.slice(0, 500),
    match_count: Math.min(Math.max(opts.count ?? 8, 1), 30),
    entity_ids: opts.entityIds?.length ? opts.entityIds : null,
  });
  if (error) throw new Error(`Knowledge search failed: ${error.message}`);
  return (data ?? []) as Passage[];
}

export async function findEntities(
  supabase: SupabaseClient,
  query: string,
  opts: { count?: number; classIds?: string[]; embedding?: number[]; minSimilarity?: number } = {},
): Promise<EntityMatch[]> {
  const embedding = opts.embedding ?? (await embed(supabase, [query.slice(0, 2000)]))[0];
  const { data, error } = await supabase.rpc("match_kg_entities", {
    query_embedding: embedding,
    match_count: Math.min(Math.max(opts.count ?? 8, 1), 30),
    class_ids: opts.classIds?.length ? opts.classIds : null,
    min_similarity: opts.minSimilarity ?? 0.3,
  });
  if (error) throw new Error(`Entity search failed: ${error.message}`);
  return (data ?? []) as EntityMatch[];
}

export async function neighbourhood(supabase: SupabaseClient, entityId: string, depth = 1, maxFacts = 60): Promise<Fact[]> {
  const { data, error } = await supabase.rpc("kg_neighbourhood", {
    entity: entityId,
    depth: Math.min(Math.max(depth, 1), 3),
    max_facts: Math.min(Math.max(maxFacts, 1), 300),
  });
  if (error) throw new Error(`Graph lookup failed: ${error.message}`);
  return (data ?? []) as Fact[];
}

/** A fact as one line of text, marked when no one has confirmed it yet. */
export function factLine(f: Fact) {
  const unconfirmed = f.status === "confirmed" ? "" : " (unconfirmed)";
  return `${f.subject_name} [${f.subject_class}] —${f.property_label}→ ${f.object_name} [${f.object_class}]${unconfirmed}`;
}

/**
 * Everything relevant to a question: the entities it names, the facts around them, and the
 * best passages (boosted where they mention those entities). One embedding serves all three.
 */
export async function retrieveKnowledge(
  supabase: SupabaseClient,
  query: string,
  opts: { passages?: number; entities?: number; depth?: number; maxFacts?: number } = {},
) {
  const [embedding] = await embed(supabase, [query.slice(0, 4000)]);
  const entities = (await findEntities(supabase, query, { embedding, count: opts.entities ?? 5 })).filter(
    (e) => e.similarity >= ENTITY_MATCH_THRESHOLD,
  );
  const [passages, factLists] = await Promise.all([
    searchPassages(supabase, query, { embedding, count: opts.passages ?? 6, entityIds: entities.map((e) => e.id) }),
    Promise.all(entities.slice(0, 3).map((e) => neighbourhood(supabase, e.id, opts.depth ?? 1, 25))),
  ]);
  const seen = new Set<number>();
  const facts = factLists
    .flat()
    .filter((f) => (seen.has(f.relation_id) ? false : (seen.add(f.relation_id), true)))
    .slice(0, opts.maxFacts ?? 30);
  return { entities, facts, passages };
}
