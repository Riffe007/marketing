import { resend } from "./resend";
import { salesforce } from "./salesforce";
import type { IntegrationDef } from "./types";
import { webhook } from "./webhook";

/** Every app the hub can connect to. Add a new integration here. */
export const INTEGRATIONS: IntegrationDef[] = [salesforce, resend, webhook];

export function getIntegration(id: string) {
  return INTEGRATIONS.find((i) => i.id === id);
}
