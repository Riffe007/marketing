import { google } from "./google";
import { mailchimp } from "./mailchimp";
import { resend } from "./resend";
import { salesforce } from "./salesforce";
import { linkedinPage, metaPages, xAccount } from "./social";
import type { IntegrationDef } from "./types";
import { webhook } from "./webhook";

/** Every app the hub can connect to. Add a new integration here. */
export const INTEGRATIONS: IntegrationDef[] = [metaPages, linkedinPage, xAccount, google, mailchimp, resend, webhook, salesforce];

export function getIntegration(id: string) {
  return INTEGRATIONS.find((i) => i.id === id);
}
