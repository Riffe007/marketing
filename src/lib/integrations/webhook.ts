import { safeFetch } from "@/lib/safe-fetch";
import { httpsUrl, readJson, type IntegrationDef } from "./types";

// A webhook into Zapier, Make, n8n or any HTTPS endpoint: the quickest way to
// reach an app that has no dedicated integration yet.
export const webhook: IntegrationDef = {
  id: "webhook",
  name: "Webhook (Zapier, Make)",
  description: "Hand content to an automation that posts, emails or files it in another app.",
  colors: ["#ff9500", "#d9541e"],
  fields: [
    { key: "url", label: "Webhook URL", placeholder: "https://hooks.zapier.com/…", secret: true },
    {
      key: "purpose",
      label: "What this webhook does",
      placeholder: "e.g. Schedules the post on SAVI's LinkedIn and Facebook pages",
      help: "Agents read this to decide when to use it.",
    },
    { key: "secret", label: "Shared secret header", secret: true, optional: true, help: "Sent as X-Webhook-Secret." },
  ],
  validate(config) {
    try {
      httpsUrl(config.url);
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  },
  tools: [
    {
      name: "send_to_webhook",
      publishes: true,
      label: "Send to webhook automation",
      description:
        "Send data to SAVI's connected automation. Call describe_webhook first if you are unsure what it does. Only use when the advisor has asked for the content to be sent, posted or handed off.",
      sideEffect: true,
      parameters: {
        type: "object",
        properties: {
          payload: {
            type: "object",
            description: "The data to send, e.g. { channel, title, body, scheduled_for }",
          },
        },
        required: ["payload"],
      },
      preview: (args, config) => [
        { label: "Goes to", value: config.purpose || "The connected webhook automation" },
        ...Object.entries((args.payload as Record<string, unknown>) ?? {}).map(([label, value]) => ({
          label,
          value: typeof value === "string" ? value : JSON.stringify(value, null, 2),
        })),
      ],
      async execute(args, ctx) {
        const url = httpsUrl(ctx.config.url);
        const res = await safeFetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(ctx.config.secret ? { "X-Webhook-Secret": ctx.config.secret } : {}),
          },
          body: JSON.stringify(args.payload ?? {}),
        });
        const data = await readJson(res);
        if (!res.ok) throw new Error(`The webhook returned ${res.status}.`);
        return { delivered: true, response: JSON.stringify(data).slice(0, 500) };
      },
    },
    {
      name: "describe_webhook",
      label: "Check what the webhook does",
      description: "Returns the admin's description of what the connected webhook automation does.",
      parameters: { type: "object", properties: {} },
      async execute(_args, ctx) {
        return ctx.config.purpose || "No description was provided.";
      },
    },
  ],
};
