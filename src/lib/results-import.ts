/**
 * Reading results typed into the bulk entry grid or brought in from a spreadsheet.
 * Pure functions, no database access, so the rules can be tested on their own.
 */
import { EMPTY, type Metrics } from "@/lib/reports";

/** At most this many pieces in one save, so one mistake cannot touch the whole library. */
export const MAX_ROWS = 200;

export const MEASURE_KEYS = Object.keys(EMPTY) as (keyof Metrics)[];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/**
 * Splits CSV text into rows of cells. Handles quoted cells (with commas, line breaks and
 * doubled quotes inside), Windows line endings and the byte-order mark Excel adds. Text
 * copied straight out of a spreadsheet arrives tab-separated, so tabs are used when the
 * first line has tabs and no commas.
 */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const sep = firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") {
      quoted = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  // Blank lines (often at the end of a file) carry nothing.
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Column names people are likely to use, including the labels shown on screen. */
const ALIASES: Record<string, keyof Metrics> = {
  delivered: "delivered",
  impressions: "impressions",
  opens: "opens",
  clicks: "clicks",
  engagements: "engagements",
  conversions: "conversions",
  signups: "conversions",
  signupsorresponses: "conversions",
  unsubscribes: "unsubscribes",
  spend: "spend",
  cost: "spend",
};

/** Which measure a column heading means, or "id", or null for a column to ignore. */
export function columnFor(heading: string): keyof Metrics | "id" | null {
  const key = heading.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z]/g, "");
  if (key === "id" || key === "pieceid") return "id";
  return ALIASES[key] ?? null;
}

const LABEL: Record<keyof Metrics, string> = {
  delivered: "Delivered",
  impressions: "Impressions",
  opens: "Opens",
  clicks: "Clicks",
  engagements: "Engagements",
  conversions: "Sign-ups",
  unsubscribes: "Unsubscribes",
  spend: "Cost",
};
export const measureLabel = (key: keyof Metrics) => LABEL[key];

/**
 * One number. Blank means "leave as it is" (returns undefined). Counts must be whole
 * numbers of zero or more; cost may have cents. Thousands commas and a $ sign are allowed,
 * as is the leading apostrophe some spreadsheets add.
 */
export function readNumber(key: keyof Metrics, raw: unknown): { value?: number; error?: string } {
  const text = String(raw ?? "")
    .trim()
    .replace(/^'/, "")
    .replace(/[$,\s]/g, "");
  if (!text) return {};
  const label = LABEL[key];
  if (key === "spend") {
    if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(text)) return { error: `${label}: "${raw}" should be an amount like 25 or 25.50.` };
    const value = Number(text);
    if (value > 99_999_999.99) return { error: `${label}: "${raw}" is too large.` };
    return { value };
  }
  if (!/^\d+$/.test(text)) return { error: `${label}: "${raw}" should be a whole number, 0 or more.` };
  const value = Number(text);
  if (value > 2_147_483_647) return { error: `${label}: "${raw}" is too large.` };
  return { value };
}

/** Reads a row's values; only the measures given are returned. */
export function readValues(values: Record<string, unknown>): { values: Partial<Metrics>; errors: string[] } {
  const out: Partial<Metrics> = {};
  const errors: string[] = [];
  for (const key of MEASURE_KEYS) {
    if (!(key in values)) continue;
    const { value, error } = readNumber(key, values[key]);
    if (error) errors.push(error);
    else if (value !== undefined) out[key] = value;
  }
  return { values: out, errors };
}

/** The saved numbers after the changes, with the same sense check as the single form. */
export function merge(current: Metrics | null, changes: Partial<Metrics>): { metrics: Metrics; error?: string } {
  const metrics = { ...EMPTY, ...(current ?? {}), ...changes };
  if (metrics.opens > metrics.delivered && metrics.delivered > 0) return { metrics, error: "Opens cannot be more than delivered." };
  return { metrics };
}

/** Whether saving would change anything. */
export const differs = (current: Metrics | null, next: Metrics) =>
  !current || MEASURE_KEYS.some((k) => Number(current[k]) !== Number(next[k]));

export type ImportRow = { line: number; id: string; values: Partial<Metrics> };
export type ImportProblem = { line: number; message: string };

/**
 * Reads an uploaded or pasted results file. It needs an `id` column (the Analytics export
 * has one) and any of the measure columns; other columns, such as Title, are ignored.
 */
export function readResultsCsv(text: string): { rows: ImportRow[]; problems: ImportProblem[] } {
  const table = parseCsv(text);
  if (!table.length) return { rows: [], problems: [{ line: 0, message: "The file is empty." }] };
  const columns = table[0].map(columnFor);
  const idAt = columns.indexOf("id");
  if (idAt < 0) {
    return { rows: [], problems: [{ line: 1, message: 'The first row needs an "id" column. Start from the Analytics export, which has one.' }] };
  }
  if (!columns.some((c) => c && c !== "id")) {
    return { rows: [], problems: [{ line: 1, message: "No result columns were found, such as clicks, opens or impressions." }] };
  }
  const body = table.slice(1);
  if (body.length > MAX_ROWS) {
    return { rows: [], problems: [{ line: 0, message: `The file has ${body.length} rows. Import up to ${MAX_ROWS} at a time.` }] };
  }

  const rows: ImportRow[] = [];
  const problems: ImportProblem[] = [];
  const seen = new Set<string>();
  body.forEach((cells, index) => {
    const line = index + 2;
    const id = (cells[idAt] ?? "").trim().replace(/^'/, "");
    if (!isUuid(id)) return problems.push({ line, message: `"${id || "(blank)"}" is not a piece id.` });
    if (seen.has(id)) return problems.push({ line, message: "This piece appears more than once; only the first row is used." });
    seen.add(id);
    const raw: Record<string, string> = {};
    columns.forEach((column, i) => {
      if (column && column !== "id") raw[column] = cells[i] ?? "";
    });
    const { values, errors } = readValues(raw);
    if (errors.length) return problems.push({ line, message: errors.join(" ") });
    // A row with every result blank changes nothing.
    if (Object.keys(values).length) rows.push({ line, id, values });
  });
  return { rows, problems };
}
