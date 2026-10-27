import Link from "next/link";
import {
  Activity,
  BookOpen,
  Bot,
  CalendarDays,
  ChartColumn,
  CircleCheckBig,
  Clapperboard,
  Globe,
  Megaphone,
  Cpu,
  FolderOpen,
  Image as ImageIcon,
  LayoutDashboard,
  MessageCircle,
  PenLine,
  Plug,
  Plus,
  UserRound,
  UsersRound,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { ICON_COLORS, iconGradient } from "@/lib/apps";
import { requireProfile } from "@/lib/auth";
import { listModels, listProvidersWithStatus } from "@/lib/models";
import { can, type Capability } from "@/lib/policy";

type App = {
  href: string;
  label: string;
  colors: [string, string];
  icon?: LucideIcon;
  emoji?: string;
  /** Shown only to people who hold this capability. */
  requires?: Capability;
};

const APPS: App[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, colors: ICON_COLORS.navy },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone, colors: ICON_COLORS.red },
  { href: "/automations", label: "Automations", icon: Zap, colors: ICON_COLORS.gold },
  { href: "/create", label: "Create", icon: PenLine, colors: ICON_COLORS.orange },
  { href: "/chat", label: "Chat", icon: MessageCircle, colors: ICON_COLORS.teal },
  { href: "/images", label: "Images", icon: ImageIcon, colors: ICON_COLORS.green },
  { href: "/video", label: "Video", icon: Clapperboard, colors: ICON_COLORS.red },
  { href: "/sites", label: "Websites", icon: Globe, colors: ICON_COLORS.teal },
  { href: "/calendar", label: "Calendar", icon: CalendarDays, colors: ICON_COLORS.navy },
  { href: "/approvals", label: "Approvals", icon: CircleCheckBig, colors: ICON_COLORS.green },
  { href: "/reports", label: "Reports", icon: ChartColumn, colors: ICON_COLORS.purple },
  { href: "/library", label: "Library", icon: FolderOpen, colors: ICON_COLORS.gold },
  { href: "/agents", label: "Agents", icon: Bot, colors: ICON_COLORS.orange },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen, colors: ICON_COLORS.slate },
  { href: "/integrations", label: "Integrations", icon: Plug, colors: ICON_COLORS.slate, requires: "integrations.request" },
  { href: "/models", label: "Models", icon: Cpu, colors: ICON_COLORS.slate, requires: "models.manage" },
  { href: "/activity", label: "Activity", icon: Activity, colors: ICON_COLORS.slate, requires: "activity.view" },
  { href: "/users", label: "People", icon: UsersRound, colors: ICON_COLORS.slate, requires: "users.manage" },
  { href: "/profile", label: "Profile", icon: UserRound, colors: ICON_COLORS.slate },
];

const DOCK = ["/dashboard", "/campaigns", "/create", "/chat", "/approvals"];

// Every size on the home screen is a multiple of --u, a unit derived from the
// window's size (see .home in globals.css), so icons, text and spacing scale
// together from a phone up to a large monitor.
function AppIcon({ app, showLabel = true }: { app: App; showLabel?: boolean }) {
  const Icon = app.icon;
  return (
    <Link
      href={app.href}
      aria-label={app.label}
      className="group flex flex-col items-center gap-[calc(1.6*var(--u))] outline-none"
    >
      <span
        className="flex size-[calc(15.5*var(--u))] items-center justify-center rounded-[calc(3.8*var(--u))] text-white shadow-lg shadow-black/25 ring-white/70 transition-transform group-hover:scale-105 group-focus-visible:ring-2 group-active:scale-95"
        style={{ background: iconGradient(app.colors) }}
      >
        {Icon ? (
          <Icon className="size-[calc(7.2*var(--u))]" strokeWidth={1.8} aria-hidden />
        ) : (
          <span className="text-[calc(7.4*var(--u))] leading-none" aria-hidden>
            {app.emoji}
          </span>
        )}
      </span>
      {showLabel && (
        <span className="w-[calc(21*var(--u))] truncate text-center text-[calc(2.9*var(--u))] font-medium leading-tight text-white drop-shadow">
          {app.label}
        </span>
      )}
    </Link>
  );
}

export default async function HomePage() {
  const { supabase, profile } = await requireProfile();

  const [{ data: agents }, drafts, scheduled] = await Promise.all([
    supabase.from("agents").select("id, name, emoji, color").order("created_at").limit(12),
    supabase
      .from("content_items")
      .select("id", { count: "exact", head: true })
      .eq("user_id", profile.id)
      .eq("status", "draft"),
    supabase
      .from("content_items")
      .select("id", { count: "exact", head: true })
      .eq("user_id", profile.id)
      .eq("status", "approved")
      .not("scheduled_for", "is", null),
  ]);

  // First-run checklist, shown to people who can finish the setup until it is done.
  const setup: { done: boolean; label: string; href: string }[] = [];
  if (can(profile, "models.manage")) {
    const [providers, models, docs] = await Promise.all([
      listProvidersWithStatus(supabase),
      listModels(supabase, true, "chat"),
      supabase.from("kb_documents").select("id", { count: "exact", head: true }),
    ]);
    const defaultProvider = providers.find((p) => p.id === models[0]?.provider_id);
    setup.push(
      {
        done: Boolean(defaultProvider && defaultProvider.keySource !== "missing"),
        label: "Add your AI key",
        href: "/models",
      },
      { done: Boolean(docs.count), label: "Add SAVI's documents", href: "/knowledge" },
      { done: Boolean(agents?.length), label: "Create your first agent", href: "/agents" },
    );
  }
  const setupOpen = setup.some((s) => !s.done);

  const apps = APPS.filter((app) => !app.requires || can(profile, app.requires));
  const agentApps: App[] = (agents ?? []).map((agent) => ({
    href: `/agents/${agent.id}`,
    label: agent.name,
    emoji: agent.emoji,
    colors: ICON_COLORS[agent.color] ?? ICON_COLORS.navy,
  }));
  const firstName = profile.full_name?.split(" ")[0];

  return (
    <div className="home">
            {/* Stacked on a phone; side by side (widgets left, apps right) on a wide screen. */}
            <div className="home-body">
            <div className="home-side">
            <div className="mx-[calc(5*var(--u))] mt-[calc(6*var(--u))] shrink-0 rounded-[calc(6*var(--u))] bg-white/15 p-[calc(4*var(--u))] backdrop-blur-md">
              <p className="text-[calc(2.8*var(--u))] font-semibold uppercase tracking-widest text-white/70">
                SAVI Marketing Hub
              </p>
              <p className="mt-[calc(0.8*var(--u))] text-[calc(4.6*var(--u))] font-semibold leading-tight">
                {firstName ? `Welcome back, ${firstName}` : "Welcome"}
              </p>
              <div className="mt-[calc(3*var(--u))] flex gap-[calc(2*var(--u))]">
                <Link
                  href="/library?status=draft"
                  className="flex-1 rounded-[calc(4*var(--u))] bg-white/15 px-[calc(3*var(--u))] py-[calc(2*var(--u))] hover:bg-white/25"
                >
                  <span className="block text-[calc(5*var(--u))] font-semibold leading-tight">{drafts.count ?? 0}</span>
                  <span className="text-[calc(2.9*var(--u))] text-white/80">drafts</span>
                </Link>
                <Link
                  href="/calendar"
                  className="flex-1 rounded-[calc(4*var(--u))] bg-white/15 px-[calc(3*var(--u))] py-[calc(2*var(--u))] hover:bg-white/25"
                >
                  <span className="block text-[calc(5*var(--u))] font-semibold leading-tight">{scheduled.count ?? 0}</span>
                  <span className="text-[calc(2.9*var(--u))] text-white/80">scheduled</span>
                </Link>
              </div>
            </div>

            {setupOpen && (
              <section
                aria-label="Getting started"
                className="mx-[calc(5*var(--u))] mt-[calc(3*var(--u))] shrink-0 rounded-[calc(6*var(--u))] bg-white/15 p-[calc(4*var(--u))] backdrop-blur-md"
              >
                <h2 className="text-[calc(3.6*var(--u))] font-semibold text-brand">Getting started</h2>
                <ol className="mt-[calc(1.5*var(--u))] space-y-[calc(1.2*var(--u))] text-[calc(3.3*var(--u))]">
                  {setup.map((item, index) => (
                    <li key={item.href} className="flex items-center gap-[calc(2*var(--u))]">
                      <span
                        className={`flex size-[calc(4.6*var(--u))] shrink-0 items-center justify-center rounded-full text-[calc(2.6*var(--u))] font-semibold ${
                          item.done ? "bg-emerald-100 text-emerald-800" : "bg-white text-[#04235c]"
                        }`}
                        aria-hidden
                      >
                        {item.done ? "✓" : index + 1}
                      </span>
                      {item.done ? (
                        <span className="text-slate-500 line-through">{item.label}</span>
                      ) : (
                        <Link href={item.href} className="font-medium text-brand underline">
                          {item.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}

            </div>

            {/* The grid takes the space that is left, fits as many columns as it can, and scrolls if there are many agents. */}
            <nav
              aria-label="Apps"
              className="mt-[calc(6*var(--u))] grid min-h-0 min-w-0 flex-1 content-start justify-items-center gap-y-[calc(5*var(--u))] overflow-y-auto px-[calc(4*var(--u))] pb-[calc(2*var(--u))]"
              style={{ gridTemplateColumns: "repeat(auto-fill, minmax(calc(21 * var(--u)), 1fr))" }}
            >
              {apps.map((app) => (
                <AppIcon key={app.href} app={app} />
              ))}
              {agentApps.map((app) => (
                <AppIcon key={app.href} app={app} />
              ))}
              <AppIcon
                app={{ href: "/agents/new", label: "New agent", icon: Plus, colors: ["#ffffff40", "#ffffff1a"] }}
              />
            </nav>
            </div>

            <nav
              aria-label="Dock"
              className="home-dock mx-[calc(4*var(--u))] mb-[calc(4*var(--u))] mt-[calc(3*var(--u))] flex shrink-0 justify-around rounded-[calc(8*var(--u))] bg-white/20 px-[calc(3*var(--u))] py-[calc(3*var(--u))] backdrop-blur-md"
            >
              {APPS.filter((app) => DOCK.includes(app.href)).map((app) => (
                <AppIcon key={app.href} app={app} showLabel={false} />
              ))}
            </nav>
    </div>
  );
}
