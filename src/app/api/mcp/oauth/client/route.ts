import { NextResponse } from "next/server";
import { hubOrigin } from "@/lib/mcp";
import { OAUTH_CLIENT_METADATA_PATH, clientMetadata } from "@/lib/mcp-oauth";

/**
 * The hub's client metadata document. Apps that accept a URL as the client id
 * (Canva prefers this) read it to learn the hub's name and where to send people back.
 */
export function GET() {
  const origin = hubOrigin();
  return NextResponse.json(
    { client_id: `${origin}${OAUTH_CLIENT_METADATA_PATH}`, ...clientMetadata(origin) },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
