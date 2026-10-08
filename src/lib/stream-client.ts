/** Calls /api/generate and reports the accumulated text as it streams in. */
export function streamGenerate(payload: Record<string, unknown>, onText: (text: string) => void) {
  return streamText("/api/generate", payload, onText);
}

/** Posts to a text-streaming endpoint and reports the accumulated text as it arrives. */
export async function streamText(
  url: string,
  payload: Record<string, unknown>,
  onText: (text: string) => void,
): Promise<{ text: string; sources: string[] }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? `The request failed (${res.status})`);
  }

  let sources: string[] = [];
  try {
    sources = JSON.parse(decodeURIComponent(res.headers.get("x-kb-sources") ?? "%5B%5D"));
  } catch {
    // Sources are informational only.
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    onText(text);
  }
  return { text, sources };
}
