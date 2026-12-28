import { Panel } from "@/components/charts/figures";
import type { SalesforceCampaign } from "@/lib/salesforce";
import { linkSalesforceCampaign, refreshSalesforce } from "../insight-actions";

export type SalesforceSync = { synced_at: string | null; error: string | null; lead_sources: { source: string; count: number }[] };

const SHOWN = 25;
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
const count = (n: number) => n.toLocaleString("en-US");
const money = (n: number | null) => (n === null ? "–" : `$${Math.round(n).toLocaleString("en-US")}`);

/** What each campaign brought in, according to Salesforce. */
export function SalesforcePanel({ rows, sync, campaigns }: { rows: SalesforceCampaign[]; sync: SalesforceSync; campaigns: { id: string; name: string }[] }) {
  return (
    <Panel
      title="From Salesforce"
      action={
        <form action={refreshSalesforce}>
          <button className="btn-ghost text-xs">Refresh now</button>
        </form>
      }
    >
      <p className="text-xs text-slate-500">
        Totals since each campaign began, whatever period is chosen above.
        {sync.synced_at ? ` Last brought in ${when.format(new Date(sync.synced_at))} (Eastern).` : ""}
      </p>
      {sync.error && <p className="mt-2 text-sm text-amber-800">The last refresh did not work. {sync.error}</p>}
      {!rows.length ? (
        <p className="mt-3 text-sm text-slate-500">No Salesforce campaigns to show.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                {["Salesforce campaign", "Campaign in the hub", "Sent", "People", "Responses", "Won", "Amount won", "Cost"].map((h, i) => (
                  <th key={h} scope="col" className={`px-2 py-2 font-medium ${i > 1 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.slice(0, SHOWN).map((r) => (
                <tr key={r.id}>
                  <td className="px-2 py-2">
                    {r.name}
                    {r.status && <span className="block text-xs text-slate-500">{r.status}</span>}
                  </td>
                  <td className="px-2 py-2">
                    <form action={linkSalesforceCampaign} className="flex gap-1">
                      <input type="hidden" name="id" value={r.id} />
                      <select key={r.campaign_id} name="campaign" className="input" defaultValue={r.campaign_id ?? ""} aria-label={`Hub campaign for ${r.name}`}>
                        <option value="">Not linked</option>
                        {campaigns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <button className="btn-ghost text-xs">Save</button>
                    </form>
                  </td>
                  {[count(r.sent), count(r.people), count(r.responses), count(r.won), money(r.amount_won), money(r.cost)].map((v, i) => (
                    <td key={i} className="px-2 py-2 text-right tabular-nums">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > SHOWN && <p className="mt-2 text-xs text-slate-500">Showing the {SHOWN} that started most recently.</p>}
        </div>
      )}
      {sync.lead_sources.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-medium text-white">New leads by source, last 90 days</h3>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-500">
            {sync.lead_sources.map((l) => (
              <li key={l.source}>
                {l.source}: <span className="tabular-nums text-white">{count(l.count)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">
        Linked campaigns are included in the AI analysis, as totals only. No one&apos;s personal details are read from Salesforce.
      </p>
    </Panel>
  );
}
