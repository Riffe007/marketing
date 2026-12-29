import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  CalendarDays,
  CircleCheckBig,
  Clapperboard,
  Cpu,
  FolderOpen,
  Gauge,
  Settings,
  Globe,
  Image as ImageIcon,
  Lightbulb,
  ListChecks,
  Mails,
  Megaphone,
  MessageSquareText,
  PenLine,
  Plug,
  UsersRound,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { VIDEO_ENABLED } from "@/lib/media";
import type { Capability } from "@/lib/policy";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only to people who hold this capability. */
  requires?: Capability;
  /** Words the command palette also matches. */
  keywords?: string;
};

export type NavSection = { title: string; items: NavItem[] };

/** The hub's screens, grouped by the job they do. The sidebar and the command palette both read this. */
export const NAV: NavSection[] = [
  {
    title: "Overview",
    items: [
      { href: "/", label: "Command center", icon: Gauge, keywords: "home dashboard status overview" },
      { href: "/campaigns", label: "Campaigns", icon: Megaphone, keywords: "plan launch" },
      { href: "/calendar", label: "Calendar", icon: CalendarDays, keywords: "schedule observances" },
      { href: "/approvals", label: "Approvals", icon: CircleCheckBig, keywords: "review inbox sign off" },
    ],
  },
  {
    title: "Measure",
    items: [
      { href: "/reports", label: "Analytics", icon: BarChart3, keywords: "reports results metrics benchmarks" },
      { href: "/insights", label: "Insights", icon: Lightbulb, keywords: "analysis recommendations ai findings" },
      { href: "/activity", label: "Activity", icon: Activity, requires: "activity.view", keywords: "audit log usage" },
    ],
  },
  {
    title: "Create",
    items: [
      { href: "/create", label: "Content studio", icon: PenLine, keywords: "write draft post email" },
      { href: "/chat", label: "Assistant", icon: MessageSquareText, keywords: "chat ai ask" },
      { href: "/images", label: "Images", icon: ImageIcon, keywords: "picture design" },
      ...(VIDEO_ENABLED ? [{ href: "/video", label: "Video", icon: Clapperboard, keywords: "clip" }] : []),
      { href: "/sites", label: "Landing pages", icon: Globe, keywords: "websites site builder" },
      { href: "/library", label: "Library", icon: FolderOpen, keywords: "content drafts saved" },
      { href: "/lists", label: "Mailing lists", icon: Mails, requires: "lists.manage", keywords: "newsletter contacts subscribers audience mailchimp email" },
    ],
  },
  {
    title: "Automate",
    items: [
      { href: "/automations", label: "Automations", icon: Workflow, keywords: "recurring triggers schedule" },
      { href: "/agents", label: "Agents", icon: Bot, keywords: "specialists helpers" },
    ],
  },
  {
    title: "Workspace",
    items: [
      { href: "/setup", label: "Setup guide", icon: ListChecks, requires: "integrations.manage", keywords: "connect help how to instructions start" },
      { href: "/knowledge", label: "Knowledge", icon: BookOpen, keywords: "documents facts" },
      { href: "/integrations", label: "Integrations", icon: Plug, requires: "integrations.request", keywords: "apps connections api" },
      { href: "/models", label: "AI models", icon: Cpu, requires: "models.manage", keywords: "keys providers" },
      { href: "/users", label: "People", icon: UsersRound, requires: "users.manage", keywords: "users invite roles" },
      { href: "/settings", label: "Settings", icon: Settings, requires: "settings.manage", keywords: "scheduler keys admins limits sign-up" },
    ],
  },
];

/** Screen titles for paths that are not in the sidebar. */
const EXTRA_TITLES: [string, string][] = [
  ["/profile", "Your profile"],
  ["/dashboard", "Command center"],
];

/** The title of the screen at `pathname`, from the closest matching entry. */
export function screenTitle(pathname: string) {
  const items = NAV.flatMap((s) => s.items);
  const match = items
    .filter((i) => (i.href === "/" ? pathname === "/" : pathname === i.href || pathname.startsWith(`${i.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return match?.label ?? EXTRA_TITLES.find(([href]) => pathname.startsWith(href))?.[1] ?? "";
}

/** Whether `href` is the screen at `pathname` or one of its pages. */
export const isActive = (href: string, pathname: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
