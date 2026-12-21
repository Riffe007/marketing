"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { addFact, mergeEntity, saveProperty, searchEntityOptions, type EntityOption } from "../knowledge-actions";

/*
 * The interactive parts of the Knowledge screens: searching for a thing as you type, adding a
 * fact, merging, asking before anything is deleted, and the property form whose fields depend
 * on the kind of property.
 */

/** A submit button that asks first. */
export function ConfirmSubmit({
  message,
  className = "btn-danger",
  name,
  value,
  children,
}: {
  message: string;
  className?: string;
  name?: string;
  value?: string;
  children: ReactNode;
}) {
  return (
    <button
      className={className}
      name={name}
      value={value}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}

/** Ticks or clears every fact checkbox in the same form. */
export function SelectAllBox({ label }: { label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      className="size-4 accent-[#1f7fd1]"
      onChange={(e) => {
        const form = e.currentTarget.form;
        form?.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="id"]').forEach((box) => {
          box.checked = e.currentTarget.checked;
        });
      }}
    />
  );
}

/**
 * Finds a thing in the graph by name or meaning as you type. The chosen thing's id goes in a
 * hidden field called `name`, so it works inside an ordinary form.
 */
export function EntityPicker({
  name,
  classIds,
  excludeId,
  label,
  placeholder = "Start typing a name",
  onPick,
}: {
  name: string;
  classIds?: string[];
  excludeId?: string;
  label: string;
  placeholder?: string;
  onPick?: (option: EntityOption | null) => void;
}) {
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<EntityOption[]>([]);
  const [picked, setPicked] = useState<EntityOption | null>(null);
  const [state, setState] = useState<"idle" | "searching" | "done" | "error">("idle");
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only the latest search may fill the list; slower earlier ones are ignored.
  const latest = useRef(0);

  function choose(option: EntityOption | null) {
    setPicked(option);
    setOpen(false);
    setActive(-1);
    if (option) setQuery(option.name);
    onPick?.(option);
  }

  function search(value: string) {
    setQuery(value);
    if (picked) choose(null);
    if (timer.current) clearTimeout(timer.current);
    if (value.trim().length < 2) {
      setOptions([]);
      setState("idle");
      setOpen(false);
      return;
    }
    timer.current = setTimeout(async () => {
      const n = ++latest.current;
      setState("searching");
      const result = await searchEntityOptions(value, classIds ?? [], excludeId).catch(() => ({ options: [], error: "failed" }));
      if (n !== latest.current) return;
      setOptions(result.options);
      setState(result.error ? "error" : "done");
      setActive(result.options.length ? 0 : -1);
      setOpen(true);
    }, 250);
  }

  const hint =
    picked
      ? `Chosen: ${picked.name} (${picked.classLabel})`
      : state === "searching"
        ? "Searching…"
        : state === "error"
          ? "Search is not working just now. Try again in a moment."
          : state === "done" && !options.length
            ? "Nothing found. Try another name, or add it through a document first."
            : "Type at least two letters, then choose from the list.";

  return (
    <div className="relative">
      <label className="label" htmlFor={inputId}>
        {label}
      </label>
      <input type="hidden" name={name} value={picked?.id ?? ""} />
      <input
        id={inputId}
        className="input"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={query}
        placeholder={placeholder}
        onChange={(e) => search(e.target.value)}
        onFocus={() => options.length && !picked && setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && options.length) {
            e.preventDefault();
            setOpen(true);
            setActive((i) => (i + 1) % options.length);
          } else if (e.key === "ArrowUp" && options.length) {
            e.preventDefault();
            setActive((i) => (i <= 0 ? options.length - 1 : i - 1));
          } else if (e.key === "Enter" && open) {
            // Choosing from the list must not submit the form.
            e.preventDefault();
            if (active >= 0 && options[active]) choose(options[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && options.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-line bg-[#0d1a33] py-1 shadow-lg"
        >
          {options.map((o, i) => (
            <li
              key={o.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // Mouse down, not click, so the choice lands before the field loses focus.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(o);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === active ? "bg-[#1f7fd1]/25 text-white" : "text-slate-700"}`}
            >
              <span className="font-medium">{o.name}</span>
              <span className="ml-2 text-xs text-slate-500">
                {o.classLabel}
                {o.status === "confirmed" ? " · confirmed" : " · unconfirmed"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="hint" aria-live="polite">
        {hint}
      </p>
    </div>
  );
}

export type FactPropertyOption = {
  id: string;
  /** How the link reads in this direction. */
  label: string;
  /** Classes the other thing may be (their subclasses are included by the search). */
  otherClassIds: string[];
  otherClassLabel: string;
};

/** States a new fact about one thing, in either direction. */
export function AddFactForm({
  entityId,
  entityName,
  outgoing,
  incoming,
}: {
  entityId: string;
  entityName: string;
  outgoing: FactPropertyOption[];
  incoming: FactPropertyOption[];
}) {
  const [direction, setDirection] = useState<"out" | "in">("out");
  const list = direction === "out" ? outgoing : incoming;
  const [propertyId, setPropertyId] = useState(outgoing[0]?.id ?? "");
  const property = list.find((p) => p.id === propertyId) ?? list[0];
  const [other, setOther] = useState<EntityOption | null>(null);

  return (
    <form action={addFact} className="space-y-3">
      <input type="hidden" name="entity_id" value={entityId} />
      <input type="hidden" name="returnTo" value={`/knowledge/entities/${entityId}`} />
      <input type="hidden" name="property_id" value={property?.id ?? ""} />
      <fieldset>
        <legend className="label">Which way does it read?</legend>
        <div className="flex flex-wrap gap-4 text-sm text-slate-700">
          {(
            [
              ["out", `${entityName} … something`],
              ["in", `Something … ${entityName}`],
            ] as const
          ).map(([value, text]) => (
            <label key={value} className="inline-flex items-center gap-2">
              <input
                type="radio"
                name="direction"
                value={value}
                checked={direction === value}
                onChange={() => {
                  setDirection(value);
                  setPropertyId((value === "out" ? outgoing : incoming)[0]?.id ?? "");
                  setOther(null);
                }}
              />
              {text}
            </label>
          ))}
        </div>
      </fieldset>
      {list.length ? (
        <>
          <div>
            <label className="label" htmlFor={`fact-property-${entityId}`}>
              Link
            </label>
            <select
              id={`fact-property-${entityId}`}
              className="input"
              value={property?.id}
              onChange={(e) => {
                setPropertyId(e.target.value);
                setOther(null);
              }}
            >
              {list.map((p) => (
                <option key={p.id} value={p.id}>
                  {direction === "out" ? `${entityName} ${p.label} … (${p.otherClassLabel})` : `(${p.otherClassLabel}) … ${p.label} ${entityName}`}
                </option>
              ))}
            </select>
          </div>
          <EntityPicker
            // A new link may point to different classes, so the search starts again.
            key={`${direction}:${property?.id}`}
            name="other_id"
            label={`The other thing (${property?.otherClassLabel ?? "any"})`}
            classIds={property?.otherClassIds}
            excludeId={entityId}
            onPick={setOther}
          />
          <button className="btn" disabled={!other}>
            Add fact
          </button>
        </>
      ) : (
        <p className="text-sm text-slate-500">The ontology has no links that fit this way round for this class.</p>
      )}
    </form>
  );
}

/** Folds this thing into another one that is the same, after asking. */
export function MergeForm({ entityId, entityName }: { entityId: string; entityName: string }) {
  const [target, setTarget] = useState<EntityOption | null>(null);
  return (
    <form
      action={mergeEntity}
      className="space-y-3"
      onSubmit={(e) => {
        if (
          !target ||
          !window.confirm(
            `Merge "${entityName}" into "${target.name}"?\n\nIts facts, other names and mentions move to "${target.name}", then "${entityName}" is removed. Facts that do not fit a ${target.classLabel} are dropped. This cannot be undone.`,
          )
        ) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="id" value={entityId} />
      <input type="hidden" name="returnTo" value={`/knowledge/entities/${entityId}`} />
      <EntityPicker name="target_id" label="Merge into" excludeId={entityId} onPick={setTarget} placeholder="The same thing under another name" />
      <button className="btn-secondary" disabled={!target}>
        Merge…
      </button>
    </form>
  );
}

export type PropertyDraft = {
  id: string;
  kind: "object" | "data";
  label: string;
  inverse_label: string | null;
  definition: string;
  domain_id: string;
  range_id: string | null;
  datatype: string | null;
  is_symmetric: boolean;
  equivalent_iri: string | null;
};

const DATATYPES = [
  ["text", "Words"],
  ["date", "A date"],
  ["url", "A web address"],
  ["number", "A number"],
] as const;

/** Adds or edits a property. Links need a "to" class; values need a type instead. */
export function PropertyForm({
  classes,
  property,
}: {
  classes: { id: string; label: string; depth: number }[];
  property: PropertyDraft | null;
}) {
  const [kind, setKind] = useState<"object" | "data">(property?.kind ?? "object");
  const [symmetric, setSymmetric] = useState(property?.is_symmetric ?? false);
  const f = (key: string) => `property-${key}`;
  const classOptions = classes.map((c) => (
    <option key={c.id} value={c.id}>
      {"   ".repeat(c.depth)}
      {c.label}
    </option>
  ));

  return (
    <form action={saveProperty} className="space-y-4">
      <input type="hidden" name="original_id" value={property?.id ?? ""} />
      <input type="hidden" name="returnTo" value="/knowledge?tab=ontology" />
      <fieldset>
        <legend className="label">What it does</legend>
        <div className="flex flex-wrap gap-4 text-sm text-slate-700">
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="kind" value="object" checked={kind === "object"} onChange={() => setKind("object")} />
            Links two things
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="kind" value="data" checked={kind === "data"} onChange={() => setKind("data")} />
            Holds a value (a date, a web address…)
          </label>
        </div>
      </fieldset>
      <div>
        <label className="label" htmlFor={f("label")}>
          Name
        </label>
        <input id={f("label")} name="label" className="input" required maxLength={80} defaultValue={property?.label} placeholder={kind === "object" ? "e.g. funded by" : "e.g. phone number"} />
        <p className="hint">
          {property ? `ID: ${property.id} (stays the same when the name changes).` : "Its ID is made from the name, e.g. “funded by” becomes fundedBy."}
        </p>
      </div>
      {kind === "object" && (
        <>
          <label className="inline-flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="is_symmetric" checked={symmetric} onChange={(e) => setSymmetric(e.target.checked)} />
            Works both ways (if A {property?.label || "partners with"} B, then B does too)
          </label>
          {!symmetric && (
            <div>
              <label className="label" htmlFor={f("inverse")}>
                Read the other way
              </label>
              <input id={f("inverse")} name="inverse_label" className="input" maxLength={80} defaultValue={property?.inverse_label ?? ""} placeholder="e.g. funds" />
              <p className="hint">How it reads from the other thing&apos;s page. Optional.</p>
            </div>
          )}
        </>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={f("domain")}>
            {kind === "object" ? "From" : "On"}
          </label>
          <select id={f("domain")} name="domain_id" className="input" defaultValue={property?.domain_id ?? "Thing"}>
            {classOptions}
          </select>
        </div>
        {kind === "object" ? (
          <div>
            <label className="label" htmlFor={f("range")}>
              To
            </label>
            <select id={f("range")} name="range_id" className="input" defaultValue={property?.range_id ?? "Thing"}>
              {classOptions}
            </select>
          </div>
        ) : (
          <div>
            <label className="label" htmlFor={f("datatype")}>
              Type of value
            </label>
            <select id={f("datatype")} name="datatype" className="input" defaultValue={property?.datatype ?? "text"}>
              {DATATYPES.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <p className="hint -mt-2">Subclasses are included: “from Offering” also allows Programs and Benefits.</p>
      <div>
        <label className="label" htmlFor={f("definition")}>
          What it means
        </label>
        <textarea id={f("definition")} name="definition" className="input min-h-20" required maxLength={1000} defaultValue={property?.definition} />
        <p className="hint">The AI reads this when it decides whether a sentence states this kind of fact.</p>
      </div>
      <div>
        <label className="label" htmlFor={f("iri")}>
          Standard term (optional)
        </label>
        <input id={f("iri")} name="equivalent_iri" type="url" className="input" defaultValue={property?.equivalent_iri ?? ""} placeholder="https://schema.org/funder" />
        <p className="hint">A web address for the same idea in a shared vocabulary such as schema.org, used when the graph is downloaded.</p>
      </div>
      <button className="btn">{property ? "Save changes" : "Add property"}</button>
    </form>
  );
}
