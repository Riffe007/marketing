import { loadPieces, readFilter } from "@/lib/report-data";
import { EMPTY, type Metrics } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

/** Quotes a value for CSV and stops spreadsheet programs treating it as a formula. */
const cell = (value: unknown) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

/** The current report's pieces as a spreadsheet file. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Not signed in", { status: 401 });

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const pieces = await loadPieces(supabase, readFilter(params));
  const fields = Object.keys(EMPTY) as (keyof Metrics)[];
  const rows = [
    ["Posted", "Campaign", "Channel", "Title", "Author", ...fields].map(cell).join(","),
    ...pieces.map((p) =>
      [p.posted_at?.slice(0, 10), p.campaign_name, p.channel, p.title, p.author, ...fields.map((f) => p.metrics?.[f] ?? "")]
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
