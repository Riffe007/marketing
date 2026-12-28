import { salesforceRequest } from "@/lib/salesforce";
import { httpsUrl, type IntegrationDef } from "./types";

export const salesforce: IntegrationDef = {
  id: "salesforce",
  name: "Salesforce",
  // No tool reads records: names, emails and health details must never reach a model. Insights
  // reads campaign totals only (see lib/salesforce).
  description: "See each campaign's responses, gifts and costs in Insights, and create records such as tasks. Only totals are read, never people's details.",
  colors: ["#00a1e0", "#0b5cab"],
  requestable: true,
  fields: [
    {
      key: "instance_url",
      label: "Instance URL",
      placeholder: "https://yourorg.my.salesforce.com",
    },
    { key: "client_id", label: "Consumer key", secret: true },
    {
      key: "client_secret",
      label: "Consumer secret",
      secret: true,
      help: "From the External Client App in Salesforce Setup.",
    },
  ],
  signIn: {
    setupUrl: "https://login.salesforce.com",
    steps: [
      "In Salesforce Setup, open External Client App Manager and create an app with OAuth turned on. This needs a Salesforce administrator.",
      'Paste the return address below as its callback URL, and add the scopes "Manage user data via APIs (api)" and "Perform requests at any time (refresh_token)".',
      "Copy the consumer key and secret here with your Salesforce address and press Connect, then Sign in. Use a Salesforce account that can see campaigns.",
    ],
  },
  validate(config) {
    try {
      httpsUrl(config.instance_url, ".salesforce.com");
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  },
  async test(config) {
    const data = (await salesforceRequest(config, "/limits")) as { DailyApiRequests?: { Remaining: number } };
    return `Connected. ${data.DailyApiRequests?.Remaining ?? "Unknown"} API requests remaining today.`;
  },
  tools: [
    {
      name: "salesforce_create_record",
      label: "Salesforce: create a record",
      description:
        "Create a record in Salesforce (for example a Task, Lead or CampaignMember). Only use when the advisor has asked for a record to be created.",
      sideEffect: true,
      parameters: {
        type: "object",
        properties: {
          object: { type: "string", description: "API name of the object, e.g. Task" },
          fields: { type: "object", description: "Field API names and values" },
        },
        required: ["object", "fields"],
      },
      preview: (args, config) => [
        { label: "Salesforce org", value: config.instance_url ?? "" },
        { label: "New record type", value: String(args.object ?? "") },
        ...Object.entries((args.fields as Record<string, unknown>) ?? {}).map(([label, value]) => ({
          label,
          value: typeof value === "string" ? value : JSON.stringify(value),
        })),
      ],
      async execute(args, ctx) {
        const object = String(args.object ?? "");
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(object)) throw new Error("Invalid object name.");
        return salesforceRequest(ctx.config, `/sobjects/${object}`, { method: "POST", body: JSON.stringify(args.fields ?? {}) });
      },
    },
  ],
};
