import { AppShell } from "@/components/shell/app-shell";
import { requireProfile } from "@/lib/auth";
import { NAV } from "@/lib/navigation";
import { ROLE_LABELS, can } from "@/lib/policy";
import { videoReady } from "@/lib/videos";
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

  const { data: agents } = await supabase.from("agents").select("id, name, emoji, color").order("created_at").limit(12);
  const video = await videoReady(supabase);
  const allowed = NAV.flatMap((section) => section.items)
    .filter((item) => (!item.requires || can(profile, item.requires)) && (item.href !== "/video" || video))
    .map((item) => item.href);

  return (
    <AppShell
      allowed={allowed}
      approvals={approvals}
      person={{
        name: profile.full_name ?? "",
        email: profile.email,
        role: profile.role === "advisor" ? null : ROLE_LABELS[profile.role],
      }}
      agents={agents ?? []}
      signOut={signOut}
    >
      {children}
    </AppShell>
  );
}
