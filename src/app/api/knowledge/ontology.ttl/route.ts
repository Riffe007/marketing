import { requireApiUser } from "@/lib/api-auth";
import { loadOntology } from "@/lib/knowledge/ontology";
import { ontologyToTurtle } from "@/lib/knowledge/turtle";
import { hubOrigin } from "@/lib/origin";

/** SAVI's ontology as OWL in Turtle, for Protégé or a triple store. Any active account. */
export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  try {
    const ontology = await loadOntology(auth.supabase);
    return new Response(ontologyToTurtle(ontology, hubOrigin()), {
      headers: {
        "Content-Type": "text/turtle; charset=utf-8",
        "Content-Disposition": 'attachment; filename="savi-ontology.ttl"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Ontology export failed", error);
    return Response.json({ error: "Could not export the ontology." }, { status: 500 });
  }
}
