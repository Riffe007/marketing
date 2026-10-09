import { NextResponse } from "next/server";
import type { Profile } from "@/lib/auth";
import { planCampaign, type PlannableCampaign } from "@/lib/planner";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 300;

/** "Plan with AI" on a campaign: drafts its pieces for the signed-in person. */
export async function POST(_request: Request, { params }: RouteContext<"/api/campaigns/[id]/plan">) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: campaign } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });

  const { data: profileRow } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile = (profileRow ?? { id: user.id, email: user.email ?? "", role: "advisor" }) as Profile;

  try {
    const created = await planCampaign(supabase, campaign as PlannableCampaign, profile);
    return NextResponse.json({ created });
  } catch (error) {
    console.error("Campaign planning failed", error);
    const message = error instanceof Error ? error.message : "Planning failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
