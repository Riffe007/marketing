"use client";

import Link from "next/link";
import { AgentIcon } from "@/components/agent-icon";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Bell,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  LogOut,
  Menu,
  Plus,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { NAV, isActive, screenTitle } from "@/lib/navigation";
import { CommandPalette } from "./command-palette";

export type ShellProps = {
  /** The screens this person may open (filtered by role on the server). */
  allowed: string[];
  /** Items waiting for this person in Approvals. */
  approvals: number;
  person: { name: string; email: string; role: string | null };
  agents: { id: string; name: string; emoji: string | null; color: string | null }[];
  signOut: () => Promise<void>;
  children: ReactNode;
};

const COLLAPSED_KEY = "hub.sidebar.collapsed";
const MORE_KEY = "hub.sidebar.more";

/**
 * The hub's frame: a sidebar of screens grouped by job, a top bar with the screen's
 * title, search (Ctrl/⌘ K), Create, approvals and the person's menu. On small screens the
 * sidebar slides in from a menu button.
 */
export function AppShell({ allowed, approvals, person, agents, signOut, children }: ShellProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [more, setMore] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Remember whether the sidebar was collapsed.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from storage after the first paint
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1");
    setMore(localStorage.getItem(MORE_KEY) === "1");
  }, []);
  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1");
      return !c;
    });
  };

  // Close the drawer and menus on navigation.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- closing overlays when the route changes
    setMobileOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sections = NAV.map((section) => ({
    ...section,
    items: section.items.filter((item) => allowed.includes(item.href)),
  })).filter((section) => section.items.length);
  const title = screenTitle(pathname);
  const initials = (person.name || person.email)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  const sidebar = (compact: boolean) => (
    <div className="flex h-full flex-col">
      <div className={`flex h-14 shrink-0 items-center gap-2.5 border-b border-line ${compact ? "justify-center px-2" : "px-4"}`}>
        <Link href="/" className="flex min-w-0 items-center gap-2.5" aria-label="SAVI Marketing Hub, home">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#1f7fd1] to-[#04235c] font-display text-sm font-bold text-white ring-1 ring-white/15">
            S
          </span>
          {!compact && (
            <span className="min-w-0 leading-tight">
              <span className="block font-display text-sm font-semibold tracking-wide text-white">SAVI</span>
              <span className="block truncate text-[0.6875rem] text-slate-500">Marketing Hub</span>
            </span>
          )}
        </Link>
      </div>

      <nav aria-label="Screens" className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {sections.map((section) => {
          // The section holding the current screen is always open, so people can see where they are.
          const here = section.items.some((item) => isActive(item.href, pathname));
          const shown = compact || !section.folded || more || here;
          return (
          <div key={section.title} className="mb-4">
            {!compact && !section.folded && <p className="eyebrow mb-1.5 px-2.5">{section.title}</p>}
            {!compact && section.folded && (
              <button
                type="button"
                className="eyebrow mb-1.5 flex w-full items-center justify-between px-2.5 py-1 hover:text-white"
                aria-expanded={shown}
                disabled={here}
                onClick={() => {
                  localStorage.setItem(MORE_KEY, more ? "0" : "1");
                  setMore(!more);
                }}
              >
                {section.title}
                {!here && <ChevronDown className={`size-3.5 transition-transform ${shown ? "rotate-180" : ""}`} aria-hidden />}
              </button>
            )}
            {compact && <div className="mx-2 mb-2 border-t border-line first:hidden" />}
            {shown && <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active = isActive(item.href, pathname);
                const Icon = item.icon;
                const count = item.href === "/approvals" ? approvals : 0;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      title={compact ? item.label : undefined}
                      aria-current={active ? "page" : undefined}
                      className={`group relative flex items-center gap-2.5 rounded-md text-[0.8125rem] font-medium transition-colors ${
                        compact ? "justify-center px-2 py-2" : "px-2.5 py-1.5"
                      } ${
                        active
                          ? "bg-[#1f7fd1]/15 text-white"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                    >
                      {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-accent" aria-hidden />}
                      <Icon className={`size-4 shrink-0 ${active ? "text-[#5aa9f0]" : "text-slate-500 group-hover:text-slate-700"}`} aria-hidden />
                      {!compact && <span className="truncate">{item.label}</span>}
                      {count > 0 && (
                        <span
                          className={`rounded-full bg-accent px-1.5 text-[0.6875rem] font-semibold leading-5 text-[#04235c] ${
                            compact ? "absolute -right-0.5 -top-0.5 px-1 leading-4" : "ml-auto"
                          }`}
                          aria-label={`${count} waiting`}
                        >
                          {count}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>}
          </div>
          );
        })}

        {!compact && agents.length > 0 && (
          <div className="mb-4">
            <p className="eyebrow mb-1.5 px-2.5">Your agents</p>
            <ul className="space-y-0.5">
              {agents.map((agent) => {
                const href = `/agents/${agent.id}`;
                const active = pathname === href;
                return (
                  <li key={agent.id}>
                    <Link
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[0.8125rem] ${
                        active ? "bg-[#1f7fd1]/15 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                    >
                      <AgentIcon emoji={agent.emoji} color={agent.color} size="sm" />
                      <span className="truncate">{agent.name}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </nav>

      <div className={`shrink-0 border-t border-line p-2 ${compact ? "flex justify-center" : ""}`}>
        <button
          type="button"
          onClick={toggle}
          className="btn-ghost hidden w-full justify-start lg:flex"
          aria-label={compact ? "Expand the sidebar" : "Collapse the sidebar"}
        >
          {compact ? <ChevronsRight className="size-4" aria-hidden /> : <ChevronsLeft className="size-4" aria-hidden />}
          {!compact && <span>Collapse</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh w-full">
      {/* Desktop sidebar */}
      <aside
        className={`sticky top-0 hidden h-dvh shrink-0 border-r border-line bg-[#081328]/95 transition-[width] duration-200 lg:block print:hidden ${
          collapsed ? "w-16" : "w-60"
        }`}
      >
        {sidebar(collapsed)}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Screens">
          <button className="absolute inset-0 bg-black/60" aria-label="Close the menu" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-line bg-[#081328]">
            <button className="btn-ghost absolute right-2 top-3 z-10" onClick={() => setMobileOpen(false)} aria-label="Close the menu">
              <X className="size-4" aria-hidden />
            </button>
            {sidebar(false)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-[#070e1d]/85 px-3 backdrop-blur-md sm:px-6 print:hidden">
          <button className="btn-ghost -ml-1 px-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open the menu">
            <Menu className="size-5" aria-hidden />
          </button>
          <h1 className="min-w-0 truncate font-display text-[0.9375rem] font-semibold text-white">{title}</h1>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="ml-auto flex h-8 w-full max-w-72 items-center gap-2 rounded-md border border-line bg-[#040a18]/70 px-2.5 text-left text-[0.8125rem] text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-700 max-sm:w-8 max-sm:justify-center max-sm:px-0"
            aria-label="Search the hub"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 truncate max-sm:hidden">Search or jump to…</span>
            <span className="kbd max-md:hidden">Ctrl K</span>
          </button>

          <Link href="/create" className="btn hidden sm:inline-flex">
            <Plus className="size-4" aria-hidden />
            Create
          </Link>

          <Link
            href="/approvals"
            className="btn-ghost relative px-2"
            aria-label={approvals ? `Approvals, ${approvals} waiting` : "Approvals"}
          >
            <Bell className="size-4" aria-hidden />
            {approvals > 0 && (
              <span className="absolute right-0.5 top-0.5 flex min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.625rem] font-bold leading-4 text-[#04235c]">
                {approvals}
              </span>
            )}
          </Link>

          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              className="flex size-8 items-center justify-center rounded-full bg-gradient-to-br from-[#2a4d86] to-[#12223f] text-xs font-semibold text-white ring-1 ring-white/15 hover:ring-white/30"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Your account"
            >
              {initials || <UserRound className="size-4" aria-hidden />}
            </button>
            {menuOpen && (
              <>
                <button className="fixed inset-0 z-40 cursor-default" aria-hidden tabIndex={-1} onClick={() => setMenuOpen(false)} />
                <div role="menu" className="panel absolute right-0 z-50 mt-2 w-64 overflow-hidden p-1">
                  <div className="border-b border-line px-3 py-2.5">
                    <p className="truncate text-sm font-medium text-white">{person.name || person.email}</p>
                    <p className="truncate text-xs text-slate-500">{person.email}</p>
                    {person.role && (
                      <span className="mt-1.5 inline-block rounded bg-accent/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-accent">
                        {person.role}
                      </span>
                    )}
                  </div>
                  <Link role="menuitem" href="/profile" className="btn-ghost mt-1 w-full justify-start">
                    <UserRound className="size-4" aria-hidden />
                    Your profile
                  </Link>
                  <form action={signOut}>
                    <button role="menuitem" className="btn-ghost w-full justify-start">
                      <LogOut className="size-4" aria-hidden />
                      Sign out
                    </button>
                  </form>
                </div>
              </>
            )}
          </div>
        </header>

        <main className="w-full min-w-0 flex-1 px-3 py-5 sm:px-6 sm:py-6">{children}</main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} allowed={allowed} agents={agents} />
    </div>
  );
}
