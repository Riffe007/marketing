import { assertPublicUrl } from "@/lib/safe-fetch";
import type { ToolDef } from "@/lib/tools/types";

export type IntegrationField = {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  /** Secret values are never sent back to the browser once saved. */
  secret?: boolean;
  optional?: boolean;
};

/**
 * One connected app. To add an integration, create a file exporting one of
 * these and add it to the INTEGRATIONS list in ./index.ts. The settings form,
 * the agent builder's tool list and tool execution all follow from it.
 */
export type IntegrationDef = {
  id: string;
  name: string;
  description: string;
  /** Two CSS colors for the icon gradient. */
  colors: [string, string];
  fields: IntegrationField[];
  tools: ToolDef[];
  /** Set when, after saving the fields, an admin also signs in to the platform (see lib/social). */
  signIn?: { setupUrl: string; steps: string[] };
  /**
   * Anyone may request it, and it works once an approver approves. Otherwise only admins
   * connect it. Keep in step with integration_requestable() in the database.
   */
  requestable?: boolean;
  /** Returns an error message if the settings are unusable, before saving. */
  validate?: (config: Record<string, string>) => string | null;
  /** Makes a harmless live call to prove the credentials work; throws on failure. */
  test?: (config: Record<string, string>) => Promise<string>;
};

export function httpsUrl(value: string, allowedHostSuffix?: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`"${value}" is not a valid URL.`);
  }
  if (url.protocol !== "https:") throw new Error("The URL must start with https://");
  if (allowedHostSuffix && !url.hostname.endsWith(allowedHostSuffix)) {
    throw new Error(`The URL must be on ${allowedHostSuffix}`);
  }
  // Refuses local names and private addresses; safeFetch checks again after looking the name up.
  assertPublicUrl(url);
  return url;
}

export async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
