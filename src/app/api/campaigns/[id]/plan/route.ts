import { NextResponse } from "next/server";
import { planCampaign, type PlannableCampaign } from "@/lib/planner";
import { requireApiUser, userMessage } from "@/lib/api-auth";

export const maxDuration = 300;

/** "Plan with AI" on a campaign: drafts its pieces for the signed-in person. */
export async function POST(_request: Request, { params }: RouteContext<"/api/campaigns/[id]/plan">) {
  const { id } = await params;
  const auth = await requireApiUser("text");
  if (auth.error) return auth.error;
  const { supabase, profile } = auth;

  const { data: campaign } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });

  try {
    const created = await planCampaign(supabase, campaign as PlannableCampaign, profile);
    return NextResponse.json({ created });
  } catch (error) {
    console.error("Campaign planning failed", error);
    const message = userMessage(error, "Planning failed. Try again in a moment.");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
