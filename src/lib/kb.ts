import type { SupabaseClient } from "@supabase/supabase-js";
import { embeddingClient } from "@/lib/models";
import { factLine, retrieveKnowledge } from "@/lib/knowledge/search";
import { EMBEDDING_MODEL } from "@/lib/openai";

export type KbMatch = { id: number; title: string; content: string; similarity: number };

/** Splits text into chunks of roughly `size` characters on paragraph boundaries. */
export function chunkText(text: string, size = 1200, overlap = 150): string[] {
  const paragraphs = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = "";

  const push = () => {
    if (current.trim()) chunks.push(current.trim());
  };

  for (const paragraph of paragraphs) {
    // A single very long paragraph is cut into fixed windows.
    if (paragraph.length > size) {
      push();
      current = "";
      for (let i = 0; i < paragraph.length; i += size - overlap) {
        chunks.push(paragraph.slice(i, i + size));
      }
      continue;
    }
    if (current.length + paragraph.length + 2 > size) {
      push();
      current = current.slice(-overlap);
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  push();

  return chunks;
}

export async function embed(supabase: SupabaseClient, texts: string[]): Promise<number[][]> {
  const client = await embeddingClient(supabase);
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += 100) {
    const res = await client.embeddings.create({
      model: EMBEDDING_MODEL,
      input: texts.slice(i, i + 100),
    });
    vectors.push(...res.data.map((d) => d.embedding));
  }
  return vectors;
}

/**
 * Knowledge for a prompt: the best passages by meaning and keywords together, boosted where
 * they mention the entities the query names, plus the knowledge graph's facts about those
 * entities as one extra source at the top. Used for drafting, planning and page building.
 */
export async function retrieveContext(
  supabase: SupabaseClient,
  query: string,
  count = 6,
): Promise<KbMatch[]> {
  const { count: docCount } = await supabase
    .from("kb_documents")
    .select("id", { count: "exact", head: true });
  if (!docCount) return [];

  const { facts, passages } = await retrieveKnowledge(supabase, query, { passages: count, maxFacts: 20 });
  const matches: KbMatch[] = passages.map((p) => ({ id: p.id, title: p.title, content: p.content, similarity: p.similarity }));
  if (facts.length) {
    matches.unshift({
      id: 0,
      title: "SAVI knowledge graph",
      content: `Facts drawn from SAVI's documents (unconfirmed ones were read by AI and not yet checked by a person):\n${facts.map(factLine).join("\n")}`,
      similarity: 1,
    });
  }
  return matches;
}
