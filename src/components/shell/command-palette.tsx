"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, CornerDownLeft, Megaphone, PenLine, Plus, Search, Sparkles, type LucideIcon } from "lucide-react";
import { NAV } from "@/lib/navigation";

type Entry = { id: string; label: string; group: string; href: string; icon: LucideIcon | null; emoji?: string; keywords?: string };

const ACTIONS: Entry[] = [
  { id: "a-campaign", label: "New campaign", group: "Actions", href: "/campaigns#new", icon: Megaphone, keywords: "create plan" },
  { id: "a-draft", label: "Write a draft", group: "Actions", href: "/create", icon: PenLine, keywords: "post email create" },
  { id: "a-ask", label: "Ask the assistant", group: "Actions", href: "/chat", icon: Sparkles, keywords: "chat ai" },
  { id: "a-insights", label: "Analyse results", group: "Actions", href: "/insights", icon: Sparkles, keywords: "insights analysis" },
  { id: "a-agent", label: "New agent", group: "Actions", href: "/agents/new", icon: Plus, keywords: "create helper" },
];

/** Ctrl/⌘ K: jump to any screen, agent or common action by typing part of its name. */
export function CommandPalette({
  open,
  onClose,
  allowed,
  agents,
}: {
  open: boolean;
  onClose: () => void;
  allowed: string[];
  agents: { id: string; name: string; emoji: string | null }[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const entries = useMemo<Entry[]>(
    () => [
      ...ACTIONS,
      ...NAV.flatMap((section) =>
        section.items
          .filter((item) => allowed.includes(item.href))
          .map((item) => ({ id: item.href, label: item.label, group: section.title, href: item.href, icon: item.icon, keywords: item.keywords })),
      ),
      ...agents.map((agent) => ({
        id: `agent-${agent.id}`,
        label: agent.name,
        group: "Agents",
        href: `/agents/${agent.id}`,
        icon: agent.emoji ? null : Bot,
        emoji: agent.emoji ?? undefined,
      })),
    ],
    [allowed, agents],
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => `${e.label} ${e.group} ${e.keywords ?? ""}`.toLowerCase().includes(q));
  }, [entries, query]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a fresh search each time the palette opens
    setQuery("");
    setIndex(0);
    requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  if (!open) return null;

  const go = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    router.push(entry.href);
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Search the hub">
      <button className="absolute inset-0 cursor-default bg-black/60 backdrop-blur-sm" aria-label="Close search" onClick={onClose} />
      <div className="panel relative w-full max-w-xl overflow-hidden">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search className="size-4 text-slate-500" aria-hidden />
          <input
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
              else if (event.key === "ArrowDown") {
                event.preventDefault();
                setIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                go(results[index]);
              }
            }}
            placeholder="Search screens, agents and actions…"
            className="h-12 w-full bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={results[index] ? `palette-${results[index].id}` : undefined}
          />
          <span className="kbd">Esc</span>
        </div>
        <ul id="palette-results" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">Nothing matches “{query}”.</li>}
          {results.map((entry, i) => {
            const heading = entry.group !== lastGroup ? entry.group : null;
            lastGroup = entry.group;
            const Icon = entry.icon;
            return (
              <li key={entry.id} role="presentation">
                {heading && <p className="eyebrow px-2.5 pb-1 pt-2.5">{heading}</p>}
                <button
                  id={`palette-${entry.id}`}
                  role="option"
                  aria-selected={i === index}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => go(entry)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm ${
                    i === index ? "bg-[#1f7fd1]/20 text-white" : "text-slate-700"
                  }`}
                >
                  {Icon ? <Icon className="size-4 text-slate-500" aria-hidden /> : <span className="w-4 text-center" aria-hidden>{entry.emoji}</span>}
                  <span className="flex-1 truncate">{entry.label}</span>
                  {i === index && <CornerDownLeft className="size-3.5 text-slate-500" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
