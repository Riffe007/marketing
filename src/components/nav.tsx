"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid } from "lucide-react";

/** Screen names shown in the header. The home screen is the menu, so the header only says where you are. */
const TITLES: [string, string][] = [
  ["/dashboard", "Dashboard"],
  ["/campaigns", "Campaigns"],
  ["/automations", "Automations"],
  ["/calendar", "Calendar"],
  ["/approvals", "Approvals"],
  ["/sites", "Websites"],
  ["/reports", "Reports"],
  ["/activity", "Activity"],
  ["/users", "People"],
  ["/create", "Create"],
  ["/chat", "Chat"],
  ["/images", "Images"],
  ["/video", "Video"],
  ["/library", "Library"],
  ["/agents", "Agents"],
  ["/knowledge", "Knowledge"],
  ["/integrations", "Integrations"],
  ["/models", "Models"],
  ["/profile", "Profile"],
];

export function Nav() {
  const pathname = usePathname();
  if (pathname === "/") return null;
  const title = TITLES.find(([href]) => pathname === href || pathname.startsWith(`${href}/`))?.[1];

  return (
    <nav className="flex min-w-0 items-center gap-3">
      <Link
        href="/"
        className="flex shrink-0 items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1.5 text-sm font-medium text-white hover:bg-white/20"
      >
        <LayoutGrid className="size-4" aria-hidden />
        Home
      </Link>
      {title && <span className="truncate text-sm font-medium text-white/90">{title}</span>}
    </nav>
  );
}
