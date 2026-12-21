import { AUDIENCES, CHANNELS } from "@/lib/channels";
import { TARGET_LABELS, type TargetMetric } from "@/lib/monitoring";

export type CampaignDraft = {
  name: string;
  goal: string | null;
  audience: string | null;
  key_message: string | null;
  channels: string[];
  start_date: string | null;
  end_date: string | null;
  target_metric: TargetMetric | null;
  target_value: number | null;
  budget: number | string | null;
};

const DEFAULT_CHANNELS = ["linkedin", "facebook", "email"];

/**
 * The fields of a campaign, shared by the "New campaign" form and the edit form so both ask
 * the same questions. `idPrefix` keeps label ids unique when both appear on one page.
 */
export function CampaignFields({ campaign, idPrefix = "" }: { campaign?: CampaignDraft; idPrefix?: string }) {
  const id = (name: string) => `${idPrefix}${name}`;
  // An older campaign may have an audience that is no longer in the list; keep it selectable.
  const audiences: string[] = [...AUDIENCES];
  if (campaign?.audience && !audiences.includes(campaign.audience)) audiences.unshift(campaign.audience);
  const channels = campaign?.channels ?? DEFAULT_CHANNELS;

  return (
    <>
      <div>
        <label className="label" htmlFor={id("name")}>
          Name
        </label>
        <input
          id={id("name")}
          name="name"
          className="input"
          placeholder="e.g. November resume workshop"
          defaultValue={campaign?.name}
          maxLength={120}
          required
        />
      </div>
      <div>
        <label className="label" htmlFor={id("goal")}>
          Goal
        </label>
        <textarea
          id={id("goal")}
          name="goal"
          className="input min-h-16"
          placeholder="e.g. Fill 40 seats at the November 14 workshop"
          defaultValue={campaign?.goal ?? ""}
        />
      </div>
      <div>
        <label className="label" htmlFor={id("key_message")}>
          Key message and facts
        </label>
        <textarea
          id={id("key_message")}
          name="key_message"
          className="input min-h-20"
          placeholder="What people should know: dates, place, who it is for, how to sign up."
          defaultValue={campaign?.key_message ?? ""}
        />
      </div>
      <div>
        <label className="label" htmlFor={id("audience")}>
          Audience
        </label>
        <select id={id("audience")} name="audience" className="input" defaultValue={campaign?.audience ?? undefined}>
          {audiences.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </div>
      <fieldset>
        <legend className="label">Channels</legend>
        <div className="grid grid-cols-2 gap-2">
          {CHANNELS.map((channel) => (
            <label
              key={channel.id}
              className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-2.5 py-2 text-sm text-slate-700 transition-colors has-checked:border-brand-solid has-checked:bg-brand-solid/10 has-checked:text-white"
            >
              <input
                type="checkbox"
                name="channels"
                value={channel.id}
                defaultChecked={channels.includes(channel.id)}
                className="accent-brand-solid"
              />
              {channel.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor={id("start_date")}>
            Starts
          </label>
          <input id={id("start_date")} name="start_date" type="date" className="input" defaultValue={campaign?.start_date ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor={id("end_date")}>
            Ends
          </label>
          <input id={id("end_date")} name="end_date" type="date" className="input" defaultValue={campaign?.end_date ?? ""} />
        </div>
      </div>

      <fieldset className="space-y-3 rounded-lg border border-line p-3">
        <legend className="eyebrow px-1">What does success look like?</legend>
        <p className="hint mt-0">
          Pick one number to aim for. The hub tracks progress against it and warns you if the campaign falls behind.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor={id("target_metric")}>
              Target
            </label>
            <select id={id("target_metric")} name="target_metric" className="input" defaultValue={campaign?.target_metric ?? ""}>
              <option value="">No target</option>
              {(Object.keys(TARGET_LABELS) as TargetMetric[]).map((key) => (
                <option key={key} value={key}>
                  {TARGET_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor={id("target_value")}>
              Aiming for
            </label>
            <input
              id={id("target_value")}
              name="target_value"
              className="input"
              inputMode="numeric"
              placeholder="e.g. 500"
              defaultValue={campaign?.target_value ?? ""}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor={id("budget")}>
            Budget ($, optional)
          </label>
          <input
            id={id("budget")}
            name="budget"
            className="input"
            inputMode="decimal"
            placeholder="e.g. 1500"
            defaultValue={campaign?.budget ?? ""}
          />
          <p className="hint">Paid ads and boosts. Leave empty if the campaign has no paid spend.</p>
        </div>
      </fieldset>
    </>
  );
}
