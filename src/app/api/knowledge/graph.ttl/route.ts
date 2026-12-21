import type { SupabaseClient } from "@supabase/supabase-js";
import { requireApiUser } from "@/lib/api-auth";
import { loadOntology } from "@/lib/knowledge/ontology";
import { graphToTurtle, type GraphEntity, type GraphRelation } from "@/lib/knowledge/turtle";
import { hubOrigin } from "@/lib/origin";

const PAGE = 1000;
const CAP = 50_000;

/** Reads every row of a query in pages, up to CAP. */
async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<{ rows: T[]; capped: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < CAP; from += PAGE) {
    const { data, error } = await page(from, Math.min(from + PAGE, CAP) - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return { rows, capped: false };
  }
  return { rows, capped: true };
}

function loadGraph(supabase: SupabaseClient, confirmedOnly: boolean) {
  return Promise.all([
    readAll<GraphEntity>((from, to) =>
      supabase
        .from("kg_entities")
        .select("id, class_id, name, aliases, description, attributes, status")
        .order("id")
        .range(from, to),
    ),
    readAll<GraphRelation>((from, to) => {
      const query = supabase.from("kg_relations").select("subject_id, property_id, object_id, status");
      return (confirmedOnly ? query.eq("status", "confirmed") : query.neq("status", "rejected")).order("id").range(from, to);
    }),
  ]);
}

/**
 * SAVI's knowledge graph as RDF in Turtle: every entity and every fact that is not rejected,
 * or with ?confirmed=1 only the facts a person has confirmed. Any active account.
 */
export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  const confirmedOnly = new URL(request.url).searchParams.get("confirmed") === "1";
  try {
    const [ontology, [entities, relations]] = await Promise.all([
      loadOntology(auth.supabase),
      loadGraph(auth.supabase, confirmedOnly),
    ]);
    const note =
      entities.capped || relations.capped
        ? `# This export stops at ${CAP} entities and ${CAP} facts; the graph holds more.\n`
        : "";
    const body = note + graphToTurtle(entities.rows, relations.rows, ontology, hubOrigin(), { confirmedOnly });
    return new Response(body, {
      headers: {
        "Content-Type": "text/turtle; charset=utf-8",
        "Content-Disposition": 'attachment; filename="savi-knowledge-graph.ttl"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Knowledge graph export failed", error);
    return Response.json({ error: "Could not export the knowledge graph." }, { status: 500 });
  }
}
