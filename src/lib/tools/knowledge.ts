import { loadOntology } from "@/lib/knowledge/ontology";
import {
  ENTITY_MATCH_THRESHOLD,
  factLine,
  findEntities,
  neighbourhood,
  retrieveKnowledge,
  type EntityMatch,
  type Fact,
} from "@/lib/knowledge/search";
import type { ToolDef } from "./types";

/**
 * Agentic retrieval over SAVI's knowledge: the agent can search (meaning, keywords and the
 * graph together), find the things a question is about, walk the links around one of them,
 * and read the ontology. All read-only. Results are compact JSON with ids so calls chain, and
 * kept under MAX_CHARS so a long answer never crowds out the conversation.
 */

export const MAX_CHARS = 7000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const clip = (text: string | null | undefined, max: number) =>
  !text ? null : text.length > max ? `${text.slice(0, max - 1)}…` : text;

function text(value: unknown, field: string, max = 500): string {
  const v = typeof value === "string" ? value.trim() : "";
  if (!v) throw new Error(`Give a ${field}.`);
  return v.slice(0, max);
}

function int(value: unknown, fallback: number, min: number, max: number) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback;
}

/**
 * Drops items from the end of the listed arrays, in turn, until the result fits. Later keys
 * are trimmed first. Marks the result `truncated` when anything was left out.
 */
export function fit<T extends Record<string, unknown>>(result: T, keys: string[], max = MAX_CHARS): T {
  const out = { ...result } as Record<string, unknown>;
  for (const key of keys) if (Array.isArray(out[key])) out[key] = [...(out[key] as unknown[])];
  let trimmed = false;
  const size = () => JSON.stringify(out).length;
  for (let i = keys.length - 1; i >= 0 && size() > max; i--) {
    const list = out[keys[i]];
    if (!Array.isArray(list)) continue;
    while (list.length > 1 && size() > max) {
      list.pop();
      trimmed = true;
    }
  }
  // Last resort: drop the remaining items too.
  for (let i = keys.length - 1; i >= 0 && size() > max; i--) {
    const list = out[keys[i]];
    if (Array.isArray(list) && list.length) {
      list.length = 0;
      trimmed = true;
    }
  }
  if (trimmed) out.truncated = "Some results were left out to keep this short. Narrow the query to see more.";
  return out as T;
}

const entityBrief = (e: EntityMatch) => ({
  id: e.id,
  name: e.name,
  class: e.class_id,
  status: e.status === "confirmed" ? "confirmed" : "unconfirmed",
});

const factBrief = (f: Fact) => ({
  fact: factLine(f),
  subject_id: f.subject_id,
  object_id: f.object_id,
  status: f.status === "confirmed" ? "confirmed" : "unconfirmed",
  confidence: f.confidence,
  evidence: clip(f.evidence, 300),
  source: f.document_title ?? (f.document_id ? "a knowledge base document" : "entered by an admin"),
});

export const KNOWLEDGE_TOOLS: ToolDef[] = [
  {
    name: "search_knowledge_base",
    label: "Search knowledge base",
    description:
      "Search SAVI's knowledge base for facts about SAVI's programs, benefits, events, partners, brand voice and approved wording. Combines search by meaning and by exact keywords with SAVI's knowledge graph: returns the entities the query names (with ids for explore_entity), facts linking them, and the best matching passages with their source document. Use this before stating anything specific about SAVI, and for exact wording.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for, in plain words" },
        limit: { type: "integer", minimum: 1, maximum: 12, description: "How many passages (default 6)" },
      },
      required: ["query"],
    },
    sideEffect: false,
    async execute(args, ctx) {
      const query = text(args.query, "query");
      // An empty knowledge base needs no embedding call (and no OpenAI key) to say so.
      const { count } = await ctx.supabase.from("kb_documents").select("id", { count: "exact", head: true });
      if (!count) return "The knowledge base is empty: no SAVI documents have been added yet.";
      const { entities, facts, passages } = await retrieveKnowledge(ctx.supabase, query, {
        passages: int(args.limit, 6, 1, 12),
        maxFacts: 25,
      });
      if (!entities.length && !facts.length && !passages.length) return "No matching material in the knowledge base.";
      return fit(
        {
          entities: entities.map(entityBrief),
          facts: facts.map((f) => ({ fact: factLine(f), source: f.document_title ?? "entered by an admin" })),
          passages: passages.map((p) => ({ source: p.title, text: clip(p.content, 1500) })),
        },
        ["entities", "passages", "facts"],
      );
    },
  },
  {
    name: "find_entities",
    label: "Find things in the knowledge graph",
    description:
      "Find the programs, benefits, organizations, events, eligibility criteria and other things in SAVI's knowledge graph that match a description, by meaning. Optionally only of some ontology classes (subclasses included; call describe_ontology for the class ids). Returns ids to pass to explore_entity.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A name or description, e.g. \"GI Bill\" or \"resume workshop\"" },
        classes: {
          type: "array",
          items: { type: "string" },
          description: "Optional ontology class ids, e.g. [\"Benefit\", \"Program\"]",
        },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "How many (default 8)" },
      },
      required: ["query"],
    },
    sideEffect: false,
    async execute(args, ctx) {
      const query = text(args.query, "query");
      let classIds: string[] | undefined;
      if (args.classes !== undefined && args.classes !== null) {
        if (!Array.isArray(args.classes)) throw new Error("classes must be a list of ontology class ids.");
        classIds = [...new Set(args.classes.map((c) => String(c).trim()).filter(Boolean))];
        if (classIds.length) {
          const ontology = await loadOntology(ctx.supabase);
          const unknown = classIds.filter((c) => !ontology.classes.has(c));
          if (unknown.length) {
            throw new Error(
              `Unknown class ${unknown.map((c) => `"${c}"`).join(", ")}. Valid class ids: ${[...ontology.classes.keys()].sort().join(", ")}.`,
            );
          }
        }
      }
      const matches = await findEntities(ctx.supabase, query, { classIds, count: int(args.limit, 8, 1, 20) });
      if (!matches.length) return "Nothing in the knowledge graph matches that. Try other words, or search_knowledge_base.";
      return fit(
        {
          entities: matches.map((e) => ({
            id: e.id,
            class: e.class_id,
            name: e.name,
            aliases: e.aliases?.length ? e.aliases : undefined,
            description: clip(e.description, 400),
            status: e.status === "confirmed" ? "confirmed" : "unconfirmed",
            similarity: Math.round(e.similarity * 100) / 100,
          })),
        },
        ["entities"],
      );
    },
  },
  {
    name: "explore_entity",
    label: "Explore the knowledge graph",
    description:
      "Show one thing in SAVI's knowledge graph and how it connects: its attributes and the facts linking it to other things (who offers it, who it serves, what it requires, its steps, partners, events), each with its status, evidence and source document. Pass the entity_id from find_entities or search_knowledge_base, or a name. depth 2 also shows the links of its neighbours.",
    parameters: {
      type: "object",
      properties: {
        entity_id: { type: "string", description: "The entity's id" },
        name: { type: "string", description: "Or its name, when you do not have the id" },
        depth: { type: "integer", minimum: 1, maximum: 2, description: "1 (default) or 2 links away" },
      },
    },
    sideEffect: false,
    async execute(args, ctx) {
      const depth = int(args.depth, 1, 1, 2);
      let id = typeof args.entity_id === "string" ? args.entity_id.trim() : "";
      if (id && !UUID.test(id)) throw new Error("entity_id must be an id returned by find_entities or search_knowledge_base.");
      if (!id) {
        const name = typeof args.name === "string" ? args.name.trim().slice(0, 200) : "";
        if (!name) throw new Error("Give an entity_id or a name.");
        const [best] = await findEntities(ctx.supabase, name, { count: 1, minSimilarity: ENTITY_MATCH_THRESHOLD });
        if (!best || best.similarity < ENTITY_MATCH_THRESHOLD) {
          return `Nothing in the knowledge graph is called "${name}". Use find_entities to search by description.`;
        }
        id = best.id;
      }

      const { data: entity, error } = await ctx.supabase
        .from("kg_entities")
        .select("id, class_id, name, aliases, description, attributes, status")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(`Graph lookup failed: ${error.message}`);
      if (!entity) return "No entity has that id. Use find_entities to look it up.";

      const facts = await neighbourhood(ctx.supabase, id, depth, 80);
      const hops: Record<string, ReturnType<typeof factBrief>[]> = {};
      for (const f of facts) (hops[`hop_${f.hop}`] ??= []).push(factBrief(f));

      const attributes = entity.attributes && Object.keys(entity.attributes).length ? entity.attributes : undefined;
      return fit(
        {
          entity: {
            id: entity.id,
            class: entity.class_id,
            name: entity.name,
            aliases: entity.aliases?.length ? entity.aliases : undefined,
            description: clip(entity.description, 800),
            status: entity.status === "confirmed" ? "confirmed" : "unconfirmed",
            attributes,
          },
          facts_hop_1: hops.hop_1 ?? [],
          ...(depth > 1 ? { facts_hop_2: hops.hop_2 ?? [] } : {}),
          note: facts.length ? undefined : "No facts link this entity to anything yet.",
        },
        ["facts_hop_1", "facts_hop_2"],
      );
    },
  },
  {
    name: "describe_ontology",
    label: "Read the knowledge ontology",
    description:
      "Describe SAVI's ontology: the classes of things in the knowledge graph (in a hierarchy), the links allowed between them and the attributes they can have. Call it to learn the class ids for find_entities.",
    parameters: { type: "object", properties: {} },
    sideEffect: false,
    async execute(_args, ctx) {
      const description = (await loadOntology(ctx.supabase)).describe();
      return description.length > MAX_CHARS ? `${description.slice(0, MAX_CHARS - 1)}…` : description;
    },
  },
];

export const KNOWLEDGE_TOOL_NAMES = KNOWLEDGE_TOOLS.map((t) => t.name);
