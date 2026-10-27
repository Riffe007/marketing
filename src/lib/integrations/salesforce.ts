import { httpsUrl, readJson, type IntegrationDef } from "./types";

const API = "/services/data/v61.0";

// Uses the OAuth client-credentials flow of a Salesforce External Client App / Connected App.
async function connect(config: Record<string, string>) {
  const base = httpsUrl(config.instance_url, ".salesforce.com").origin;
  const res = await fetch(`${base}/services/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: config.client_id,
      client_secret: config.client_secret,
    }),
  });
  const data = (await readJson(res)) as { access_token?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(`Salesforce sign-in failed: ${data.error_description ?? res.status}`);
  }
  return { base, headers: { Authorization: `Bearer ${data.access_token}` } };
}

async function check(res: Response) {
  const data = await readJson(res);
  if (!res.ok) throw new Error(`Salesforce returned ${res.status}: ${JSON.stringify(data).slice(0, 500)}`);
  return data;
}

export const salesforce: IntegrationDef = {
  id: "salesforce",
  name: "Salesforce",
  description: "Look up contacts, campaigns and other records, and create new ones.",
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
      help: "From a Connected App with the client-credentials flow enabled and a run-as user.",
    },
  ],
  validate(config) {
    try {
      httpsUrl(config.instance_url, ".salesforce.com");
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  },
  async test(config) {
    const { base, headers } = await connect(config);
    const data = (await check(await fetch(`${base}${API}/limits`, { headers }))) as {
      DailyApiRequests?: { Remaining: number };
    };
    return `Connected. ${data.DailyApiRequests?.Remaining ?? "Unknown"} API requests remaining today.`;
  },
  tools: [
    {
      name: "salesforce_query",
      label: "Salesforce: look up records",
      description:
        "Run a read-only SOQL SELECT query against Salesforce, for example to find contacts, campaigns or events. Always include a LIMIT.",
      parameters: {
        type: "object",
        properties: {
          soql: { type: "string", description: "A SOQL query starting with SELECT" },
        },
        required: ["soql"],
      },
      async execute(args, ctx) {
        const soql = String(args.soql ?? "").trim();
        if (!/^select\s/i.test(soql)) throw new Error("Only SELECT queries are allowed.");
        const { base, headers } = await connect(ctx.config);
        const data = (await check(
          await fetch(`${base}${API}/query?q=${encodeURIComponent(soql)}`, { headers }),
        )) as { totalSize: number; records: unknown[] };
        return { total: data.totalSize, records: data.records.slice(0, 50) };
      },
    },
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
        const { base, headers } = await connect(ctx.config);
        return check(
          await fetch(`${base}${API}/sobjects/${object}`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify(args.fields ?? {}),
          }),
        );
      },
    },
  ],
};
