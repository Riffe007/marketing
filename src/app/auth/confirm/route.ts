import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Handles confirmation and password-reset links (both link formats).
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  const supabase = await createClient();
  let ok = false;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    ok = !error;
  }

  // A password-reset link signs the person in just to choose a new password.
  if (ok && type === "recovery") return NextResponse.redirect(`${origin}/reset-password`);
  if (ok) return NextResponse.redirect(`${origin}/profile?welcome=1`);
  const message = encodeURIComponent("That confirmation link is invalid or has expired.");
  return NextResponse.redirect(`${origin}/login?error=${message}`);
}
