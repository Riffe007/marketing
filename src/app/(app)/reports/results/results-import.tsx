"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { previewResultsImport, saveResultsBulk, type BulkResult, type PreviewResult } from "@/app/(app)/report-actions";
import { channelLabel } from "@/lib/channels";
import { fmt } from "@/lib/reports";
import { measureLabel } from "@/lib/results-import";
import { SaveOutcome } from "./results-grid";

const show = (key: string, n: number | undefined) => (n === undefined ? "–" : key === "spend" ? fmt.money(n) : fmt.int(n));

/**
 * Bring results in from a spreadsheet: export from Analytics, fill in the numbers, then
 * upload or paste it here. Nothing is saved until the person has seen what will change.
 */
export function ResultsImport({ exportHref }: { exportHref: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [busy, startWork] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  async function readFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 1_000_000) {
      setPreview({ rows: [], problems: [], unchanged: 0, error: "That file is too large. Import up to 200 rows at a time." });
      return;
    }
    setText(await file.text());
    setPreview(null);
    setResult(null);
  }

  function check() {
    setResult(null);
    startWork(async () => {
      try {
        setPreview(await previewResultsImport(text));
      } catch {
        setPreview({ rows: [], problems: [], unchanged: 0, error: "The file could not be checked. Try again in a moment." });
      }
    });
  }

  function save() {
    if (!preview?.rows.length) return;
    // Only the numbers that change are sent; everything else on the piece stays as it is.
    const rows = preview.rows.map((r) => ({ id: r.id, values: Object.fromEntries(r.changed.map((k) => [k, String(r.after[k])])) }));
    startWork(async () => {
      try {
        const outcome = await saveResultsBulk(rows);
        setResult(outcome);
        if (outcome.saved) {
          setPreview(null);
          setText("");
          if (fileInput.current) fileInput.current.value = "";
          router.refresh();
        }
      } catch {
        setResult({ saved: 0, errors: [], error: "The results could not be saved. Check your connection and try again." });
      }
    });
  }

  return (
    <section className="panel min-w-0">
      <div className="panel-head">
        <h2 className="panel-title">Import from a spreadsheet</h2>
      </div>
      <div className="panel-body space-y-3">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>
            <a href={exportHref} className="font-medium text-slate-900 underline">
              Download the results spreadsheet
            </a>{" "}
            (the same file as Export CSV on Analytics).
          </li>
          <li>Fill in the numbers. Keep the id column as it is; other columns, such as Title, are only there to help you.</li>
          <li>Upload the file, or copy the rows from your spreadsheet and paste them below, then check it.</li>
        </ol>
        <p className="hint">
          An empty cell leaves that number as it is. Counts are whole numbers; cost can have cents. Up to 200 rows at a time.
        </p>

        <div>
          <label className="label" htmlFor="results-file">
            Spreadsheet file (CSV)
          </label>
          <input
            id="results-file"
            ref={fileInput}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="block text-sm text-slate-600"
            onChange={(e) => void readFile(e.target.files?.[0])}
          />
        </div>
        <div>
          <label className="label" htmlFor="results-paste">
            Or paste the rows here, including the heading row
          </label>
          <textarea
            id="results-paste"
            className="input min-h-28 font-mono text-xs"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
            }}
            placeholder={"id,clicks,conversions\n3f2b…,120,4"}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-secondary" onClick={check} disabled={busy || !text.trim()}>
            {busy && !preview ? "Checking…" : "Check what will change"}
          </button>
          {result && !busy && <SaveOutcome result={result} />}
        </div>

        {preview && <Preview preview={preview} busy={busy} onSave={save} />}
        {result?.errors.length ? (
          <ul className="space-y-1 text-sm text-red-700">
            {result.errors.map((e) => (
              <li key={e.id}>
                {e.title ?? "A piece"}: {e.message}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

function Preview({ preview, busy, onSave }: { preview: PreviewResult; busy: boolean; onSave: () => void }) {
  if (preview.error) {
    return (
      <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
        {preview.error}
      </p>
    );
  }
  return (
    <div className="space-y-3 border-t border-slate-200 pt-3">
      <p className="text-sm text-slate-700">
        {preview.rows.length
          ? `${preview.rows.length} piece${preview.rows.length === 1 ? "" : "s"} will be updated.`
          : "Nothing in this file would change any results."}
        {preview.unchanged ? ` ${preview.unchanged} already match and will be left alone.` : ""}
        {preview.problems.length ? ` ${preview.problems.length} row${preview.problems.length === 1 ? "" : "s"} will be skipped.` : ""}
      </p>

      {preview.problems.length > 0 && (
        <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          <p className="font-medium">Skipped</p>
          <ul className="mt-1 space-y-0.5">
            {preview.problems.map((p, i) => (
              <li key={i}>
                {p.line ? `Row ${p.line}: ` : ""}
                {p.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {preview.rows.length > 0 && (
        <>
          <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Piece</th>
                  <th>What changes</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="min-w-[200px]">
                      <span className="font-medium text-slate-900">{r.title}</span>
                      <span className="block text-xs text-slate-500">
                        {channelLabel(r.channel)} · row {r.line}
                      </span>
                    </td>
                    <td className="text-sm tabular-nums">
                      {r.changed.map((k) => (
                        <span key={k} className="mr-3 inline-block whitespace-nowrap">
                          {measureLabel(k)}: <span className="text-slate-500">{show(k, r.before?.[k])}</span> → {show(k, r.after[k])}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn" onClick={onSave} disabled={busy}>
            {busy ? "Saving…" : `Save ${preview.rows.length} piece${preview.rows.length === 1 ? "" : "s"}`}
          </button>
        </>
      )}
    </div>
  );
}
