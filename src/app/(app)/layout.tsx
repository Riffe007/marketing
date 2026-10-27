import Link from "next/link";
import { CircleCheckBig, Plus } from "lucide-react";
import { ROLE_LABELS, can } from "@/lib/policy";
import { Nav } from "@/components/nav";
import { requireProfile } from "@/lib/auth";
import { signOut } from "../login/actions";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { supabase, profile } = await requireProfile();

  // What needs this person's attention: for approvers, everything waiting;
  // for everyone else, items sent back to them with a note.
  const waiting = can(profile, "content.approve")
    ? supabase.from("content_items").select("id", { count: "exact", head: true }).eq("status", "in_review")
    : supabase
        .from("content_items")
        .select("id", { count: "exact", head: true })
        .eq("user_id", profile.id)
        .eq("status", "draft")
        .not("review_note", "is", null);
  const waitingSites = can(profile, "content.approve")
    ? supabase.from("sites").select("id", { count: "exact", head: true }).eq("status", "in_review")
    : supabase
        .from("sites")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", profile.id)
        .eq("status", "draft")
        .not("review_note", "is", null);
  // Connection requests: approvers see those waiting; requesters, their own that were declined.
  const connections = (table: "mcp_servers" | "custom_apis" | "integration_connections") =>
    can(profile, "integrations.approve")
      ? supabase.from(table).select("id", { count: "exact", head: true }).eq("status", "pending")
      : supabase
          .from(table)
          .select("id", { count: "exact", head: true })
          .eq("requested_by", profile.id)
          .eq("status", "declined");
  const [{ count: a }, { count: b }, { count: c }, { count: d }, { count: e }] = await Promise.all([
    waiting,
    waitingSites,
    connections("mcp_servers"),
    connections("custom_apis"),
    connections("integration_connections"),
  ]);
  const approvals = (a ?? 0) + (b ?? 0) + (c ?? 0) + (d ?? 0) + (e ?? 0);

  return (
    <>
      {/* An inset line rather than a border keeps the header exactly 56px, which the home screen sits below. */}
      <header className="bg-white/10 text-white shadow-[inset_0_-1px_0_rgb(255_255_255/0.1)] backdrop-blur-xl print:hidden">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-5">
          <Link href="/" className="flex shrink-0 items-baseline gap-2">
            <span className="text-lg font-semibold tracking-wide">SAVI</span>
            <span className="hidden text-sm text-white/70 sm:inline">Marketing Hub</span>
          </Link>
          <div className="min-w-0 flex-1">
            <Nav />
          </div>
          <div className="flex shrink-0 items-center gap-1.5 text-sm sm:gap-3">
            <Link href="/create" className="flex items-center gap-1 rounded-md bg-white/10 px-2.5 py-1.5 font-medium hover:bg-white/20">
              <Plus className="size-4" aria-hidden />
              <span className="hidden sm:inline">Create</span>
              <span className="sr-only sm:hidden">Create</span>
            </Link>
            <Link
              href="/approvals"
              className="relative flex items-center gap-1 rounded-md px-2 py-1.5 text-white/85 hover:bg-white/10 hover:text-white"
            >
              <CircleCheckBig className="size-4" aria-hidden />
              <span className="hidden md:inline">Approvals</span>
              <span className="sr-only md:hidden">Approvals</span>
              {approvals > 0 && (
                <span className="rounded-full bg-accent px-1.5 text-xs font-semibold text-[#04235c]" aria-label={`${approvals} waiting`}>
                  {approvals}
                </span>
              )}
            </Link>
            <Link href="/profile" className="hidden max-w-56 truncate text-white/80 hover:text-white lg:inline">
              {profile.full_name || profile.email}
              {profile.role !== "advisor" && (
                <span className="ml-2 rounded bg-accent px-1.5 py-0.5 text-xs font-semibold text-[#04235c]">
                  {ROLE_LABELS[profile.role]}
                </span>
              )}
            </Link>
            <form action={signOut}>
              <button className="cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="w-full flex-1 px-3 py-4 sm:px-5">{children}</main>
    </>
  );
}
