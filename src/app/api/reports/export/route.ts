import { requireApiUser } from "@/lib/api-auth";
import { loadPieces, readFilter, scopeFilter } from "@/lib/report-data";
import { EMPTY, type Metrics } from "@/lib/reports";

/** Quotes a value for CSV and stops spreadsheet programs treating it as a formula. */
const cell = (value: unknown) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

/**
 * The current report's pieces as a spreadsheet file. The id column lets the file be filled
 * in and brought back through Analytics > Enter results in bulk; keep it as it is.
 */
export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  const { supabase, profile } = auth;

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const pieces = await loadPieces(supabase, scopeFilter(readFilter(params), profile));
  const fields = Object.keys(EMPTY) as (keyof Metrics)[];
  const rows = [
    ["id", "Posted", "Campaign", "Channel", "Title", "Author", ...fields].map(cell).join(","),
    ...pieces.map((p) =>
      [p.id, p.posted_at?.slice(0, 10), p.campaign_name, p.channel, p.title, p.author, ...fields.map((f) => p.metrics?.[f] ?? "")]
        .map(cell)
        .join(","),
    ),
  ];
  return new Response(rows.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="savi-marketing-results-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
