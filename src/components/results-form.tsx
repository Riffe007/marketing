import { saveMetrics } from "@/app/(app)/report-actions";
import { FIELDS, groupOf, type Metrics } from "@/lib/reports";

type Props = { contentId: string; channel: string; metrics: Partial<Metrics> | null; canEdit: boolean; source?: string | null };

/** How a posted piece performed. Shown on the piece once it has gone out. */
export function ResultsForm({ contentId, channel, metrics, canEdit, source }: Props) {
  const fields = FIELDS[groupOf(channel)];
  return (
    <form action={saveMetrics} className="card space-y-3">
      <input type="hidden" name="content_item_id" value={contentId} />
      <div>
        <h2 className="font-semibold text-brand">Results</h2>
        <p className="text-sm text-slate-600">
          {metrics
            ? `Last updated from ${source === "manual" ? "numbers entered by hand" : (source ?? "a connected tool")}.`
            : "Enter the numbers from the platform it was posted on, so this piece counts in Reports."}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {fields.map((field) => (
          <div key={field.key}>
            <label className="label" htmlFor={`m-${field.key}`}>
              {field.label}
            </label>
            <input
              id={`m-${field.key}`}
              name={field.key}
              className="input"
              inputMode="decimal"
              defaultValue={metrics?.[field.key] ? String(metrics[field.key]) : ""}
              placeholder="0"
              readOnly={!canEdit}
            />
            {field.help && <p className="hint">{field.help}</p>}
          </div>
        ))}
      </div>
      {canEdit && <button className="btn">Save results</button>}
    </form>
  );
}
