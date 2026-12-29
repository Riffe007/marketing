import { mailchimpAccount } from "@/lib/newsletters/mailchimp";
import type { IntegrationDef } from "./types";

export const mailchimp: IntegrationDef = {
  id: "mailchimp",
  name: "Mailchimp",
  description:
    "Send approved newsletters to SAVI's Mailchimp audiences, and bring the results back. The people, unsubscribes and billing stay in Mailchimp.",
  colors: ["#ffe01b", "#b89d00"],
  fields: [
    {
      key: "api_key",
      label: "Mailchimp API key",
      secret: true,
      help: "In Mailchimp, open your profile, then Extras and API keys, and create a key. It ends in something like -us21.",
    },
  ],
  validate: (config) => (/^[\w]+-[a-z]+\d+$/i.test(config.api_key ?? "") ? null : "That does not look like a Mailchimp key. It ends in a dash and a server name, such as -us21."),
  test: async (config) => `Connected to ${await mailchimpAccount(config.api_key)}.`,
  tools: [],
};
