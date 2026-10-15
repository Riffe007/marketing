"use client";

import { useState } from "react";
import type { TriggerType } from "@/lib/automations";
import { AUDIENCES, CHANNELS } from "@/lib/channels";
import { WEEKDAYS } from "@/lib/weekdays";
import { createAutomation } from "../automation-actions";

const TRIGGERS: { id: TriggerType; label: string; help: string }[] = [
  { id: "monthly", label: "Every month", help: "On a set day, such as the 1st." },
  { id: "weekly", label: "Every week", help: "On a set weekday." },
  { id: "observance", label: "Before an observance", help: "Ahead of dates on the calendar, such as Veterans Day." },
  { id: "webhook", label: "When another tool says so", help: "For example, when an event is added in Salesforce." },
];

/** The three-step, no-code form for a new automated campaign. */
export function AutomationForm({ observances }: { observances: string[] }) {
  const [trigger, setTrigger] = useState<TriggerType>("monthly");
  const tokens =
    trigger === "observance" ? "{observance}, {year}" : trigger === "webhook" ? "{year} and anything the tool sends, like {event}" : "{month}, {year}";

  return (
    <form action={createAutomation} className="card h-fit space-y-5">
      <h2 className="font-semibold text-brand">New automated campaign</h2>
      <div>
        <label className="label" htmlFor="name">
          Name of this automation
        </label>
        <input id="name" name="name" className="input" placeholder="e.g. Monthly workshop promotion" required />
      </div>

      <fieldset className="space-y-2">
        <legend className="label">1. When should it run?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {TRIGGERS.map((t) => (
            <label
              key={t.id}
              className="cursor-pointer rounded-xl border border-slate-200 px-3 py-2 text-sm has-checked:border-brand has-checked:bg-brand/5"
            >
              <input
                type="radio"
                name="trigger_type"
                value={t.id}
                checked={trigger === t.id}
                onChange={() => setTrigger(t.id)}
                className="mr-2 accent-brand"
              />
              <span className="font-medium text-slate-900">{t.label}</span>
              <span className="block text-xs text-slate-500">{t.help}</span>
            </label>
          ))}
        </div>

        {trigger === "monthly" && (
          <div className="max-w-40">
            <label className="label" htmlFor="day">
              Day of the month
            </label>
            <input id="day" name="day" type="number" min={1} max={31} defaultValue={1} className="input" />
          </div>
        )}
        {trigger === "weekly" && (
          <div className="max-w-48">
            <label className="label" htmlFor="weekday">
              Day of the week
            </label>
            <select id="weekday" name="weekday" className="input" defaultValue={1}>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        )}
        {trigger === "observance" && (
          <div className="space-y-2">
            <div className="max-w-48">
              <label className="label" htmlFor="lead_days">
                How many days ahead
              </label>
              <input id="lead_days" name="lead_days" type="number" min={1} max={90} defaultValue={14} className="input" />
            </div>
            <div>
              <p className="label">Which observances</p>
              <p className="hint mb-2 mt-0">Leave all unticked to cover every one on the calendar.</p>
              <div className="grid max-h-44 gap-1 overflow-y-auto rounded-xl border border-slate-200 p-2 sm:grid-cols-2">
                {observances.map((o) => (
                  <label key={o} className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" name="observances" value={o} className="accent-brand" />
                    {o}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
        {trigger === "webhook" && (
          <p className="hint">After saving, you will get an address and a key to give the other tool.</p>
        )}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="label">2. What campaign should it create?</legend>
        <div>
          <label className="label" htmlFor="campaign_name">
            Campaign name
          </label>
          <input
            id="campaign_name"
            name="campaign_name"
            className="input"
            placeholder={trigger === "observance" ? "{observance} {year}" : trigger === "webhook" ? "{event}" : "{month} resume workshop"}
            defaultValue={trigger === "observance" ? "{observance} {year}" : ""}
            key={trigger}
            required
          />
          <p className="hint">You can use {tokens}; they are filled in each time it runs.</p>
        </div>
        <div>
          <label className="label" htmlFor="goal">
            Goal
          </label>
          <input id="goal" name="goal" className="input" placeholder="e.g. Fill 40 seats at the workshop" />
        </div>
        <div>
          <label className="label" htmlFor="key_message">
            Key message and facts
          </label>
          <textarea
            id="key_message"
            name="key_message"
            className="input min-h-20"
            placeholder="What stays true every time: who it is for, where, how to sign up."
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="audience">
              Audience
            </label>
            <select id="audience" name="audience" className="input">
              {AUDIENCES.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </div>
          {trigger !== "observance" && (
            <>
              <div>
                <label className="label" htmlFor="start_in_days">
                  Starts after (days)
                </label>
                <input id="start_in_days" name="start_in_days" type="number" min={0} max={60} defaultValue={3} className="input" />
              </div>
              <div>
                <label className="label" htmlFor="length_days">
                  Runs for (days)
                </label>
                <input id="length_days" name="length_days" type="number" min={1} max={90} defaultValue={14} className="input" />
              </div>
            </>
          )}
        </div>
        {trigger === "observance" && (
          <p className="hint">The campaign runs from the day it is created up to the observance itself.</p>
        )}
        <div>
          <p className="label">Channels</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {CHANNELS.map((channel) => (
              <label
                key={channel.id}
                className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-2 text-sm has-checked:border-brand has-checked:bg-brand/5"
              >
                <input
                  type="checkbox"
                  name="channels"
                  value={channel.id}
                  defaultChecked={["linkedin", "facebook", "email"].includes(channel.id)}
                  className="accent-brand"
                />
                {channel.label}
              </label>
            ))}
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="label">3. Then what?</legend>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" name="auto_submit" defaultChecked className="mt-0.5 accent-brand" />
          <span>
            Send every piece straight to the approvals inbox
            <span className="block text-xs text-slate-500">
              Untick to leave them as drafts for you to look over first. Either way, nothing is posted or sent until an
              approver approves it.
            </span>
          </span>
        </label>
      </fieldset>

      <button className="btn w-full">Turn this automation on</button>
    </form>
  );
}
