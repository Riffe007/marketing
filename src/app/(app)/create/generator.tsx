"use client";

import Link from "next/link";
import { useState } from "react";
import { AUDIENCES, CHANNELS, TONES, channelLabel } from "@/lib/channels";
import { streamGenerate } from "@/lib/stream-client";
import { createContent } from "../actions";

type Draft = {
  text: string;
  loading: boolean;
  error?: string;
  sources: string[];
  savedId?: string;
  saving?: boolean;
  copied?: boolean;
};

type ModelOption = { id: string; label: string };

export function Generator({ models, campaign }: { models: ModelOption[]; campaign?: { id: string; name: string } }) {
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [cta, setCta] = useState("");
  const [tone, setTone] = useState<string>(TONES[0]);
  const [audience, setAudience] = useState<string>(AUDIENCES[0]);
  const [modelId, setModelId] = useState(models[0]?.id ?? "");
  const [selected, setSelected] = useState<string[]>(["linkedin", "email"]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  const patch = (channel: string, changes: Partial<Draft>) =>
    setDrafts((current) => ({
      ...current,
      [channel]: { ...(current[channel] ?? { text: "", loading: false, sources: [] }), ...changes },
    }));

  const busy = Object.values(drafts).some((d) => d.loading);
  const canGenerate = topic.trim().length > 0 && selected.length > 0 && !busy;

  async function generate(channel: string) {
    patch(channel, { text: "", loading: true, error: undefined, sources: [], savedId: undefined });
    try {
      const { sources } = await streamGenerate(
        { channel, topic, notes, cta, tone, audience, modelId },
        (text) => patch(channel, { text }),
      );
      patch(channel, { loading: false, sources });
    } catch (error) {
      patch(channel, {
        loading: false,
        error: error instanceof Error ? error.message : "Generation failed",
      });
    }
  }

  function generateAll(event: React.FormEvent) {
    event.preventDefault();
    if (!canGenerate) return;
    setDrafts({});
    selected.forEach((channel) => void generate(channel));
  }

  async function save(channel: string) {
    const draft = drafts[channel];
    if (!draft) return;
    patch(channel, { saving: true, error: undefined });

    // Emails carry their own subject line; everything else is titled by topic.
    const subject = draft.text.match(/^Subject:\s*(.+)$/im)?.[1];
    const result = await createContent({
      channel,
      title: subject ?? topic,
      body: draft.text,
      topic,
      tone,
      audience,
      campaignId: campaign?.id,
    });
    patch(channel, { saving: false, savedId: result.id, error: result.error });
  }

  async function copy(channel: string) {
    await navigator.clipboard.writeText(drafts[channel]?.text ?? "");
    patch(channel, { copied: true });
    setTimeout(() => patch(channel, { copied: false }), 1500);
  }

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((c) => c !== id) : [...current, id],
    );

  const visible = CHANNELS.filter((c) => drafts[c.id]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
      <form onSubmit={generateAll} className="card h-fit space-y-4">
        <div>
          <label className="label" htmlFor="topic">
            What is this about?
          </label>
          <textarea
            id="topic"
            className="input min-h-24"
            placeholder="e.g. Free workshop on translating military experience into a civilian resume"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            required
          />
        </div>

        <fieldset>
          <legend className="label">Channels</legend>
          <div className="grid grid-cols-2 gap-2">
            {CHANNELS.map((channel) => (
              <label
                key={channel.id}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-2 text-sm has-checked:border-brand has-checked:bg-brand/5"
              >
                <input
                  type="checkbox"
                  className="accent-brand"
                  checked={selected.includes(channel.id)}
                  onChange={() => toggle(channel.id)}
                />
                {channel.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="audience">
              Audience
            </label>
            <select
              id="audience"
              className="input"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
            >
              {AUDIENCES.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="tone">
              Tone
            </label>
            <select id="tone" className="input" value={tone} onChange={(e) => setTone(e.target.value)}>
              {TONES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="cta">
            Call to action <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input
            id="cta"
            className="input"
            placeholder="e.g. Register at savi.org/workshop"
            value={cta}
            onChange={(e) => setCta(e.target.value)}
          />
        </div>

        <div>
          <label className="label" htmlFor="notes">
            Facts to include <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <textarea
            id="notes"
            className="input min-h-20"
            placeholder="Dates, locations, names, numbers. Anything specific should come from you."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <p className="hint">
            Drafts never invent dates, amounts or eligibility rules. Missing details appear as
            [placeholders].
          </p>
        </div>

        {models.length > 1 && (
          <div>
            <label className="label" htmlFor="model">
              Model
            </label>
            <select
              id="model"
              className="input"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <button className="btn w-full" disabled={!canGenerate}>
          {busy ? "Writing…" : `Generate ${selected.length || ""} draft${selected.length === 1 ? "" : "s"}`}
        </button>
      </form>

      <div className="space-y-4">
        {visible.length === 0 && (
          <div className="card flex min-h-64 items-center justify-center text-center text-sm text-slate-500">
            Your drafts will appear here. Edit them, then save the ones you want to keep.
          </div>
        )}

        {visible.map((channel) => {
          const draft = drafts[channel.id];
          return (
            <section key={channel.id} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-brand">{channelLabel(channel.id)}</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => generate(channel.id)}
                    disabled={draft.loading || !topic.trim()}
                  >
                    Regenerate
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => copy(channel.id)}
                    disabled={draft.loading || !draft.text}
                  >
                    {draft.copied ? "Copied" : "Copy"}
                  </button>
                  {draft.savedId ? (
                    <Link className="btn-secondary" href={`/library/${draft.savedId}`}>
                      Saved · open
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => save(channel.id)}
                      disabled={draft.loading || draft.saving || !draft.text}
                    >
                      {draft.saving ? "Saving…" : campaign ? "Save to campaign" : "Save to library"}
                    </button>
                  )}
                </div>
              </div>

              {draft.error && (
                <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                  {draft.error}
                </p>
              )}

              <textarea
                aria-label={`${channelLabel(channel.id)} draft`}
                className="input min-h-56 leading-relaxed"
                value={draft.text}
                placeholder={draft.loading ? "Writing…" : ""}
                onChange={(e) => patch(channel.id, { text: e.target.value, savedId: undefined })}
                readOnly={draft.loading}
              />

              <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500">
                <span>
                  {draft.sources.length > 0
                    ? `Drew on: ${draft.sources.join(", ")}`
                    : !draft.loading && draft.text
                      ? "No knowledge base documents were used."
                      : ""}
                </span>
                <span>{draft.text.length} characters</span>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
