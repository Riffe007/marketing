import { readJson, type IntegrationDef } from "./types";

export const resend: IntegrationDef = {
  id: "resend",
  name: "Email (Resend)",
  description: "Send emails from a verified SAVI address: alerts, invitations, and newsletters to lists kept in the hub.",
  colors: ["#34c759", "#1f8f3e"],
  fields: [
    { key: "api_key", label: "Resend API key", secret: true },
    {
      key: "from",
      label: "From address",
      placeholder: "SAVI <outreach@yourdomain.org>",
      help: "Must be on a domain verified in Resend.",
    },
    {
      key: "postal_address",
      label: "SAVI's mailing address",
      optional: true,
      placeholder: "SAVI, 123 Main St, City, ST 12345",
      help: "Needed for newsletters: the law requires a postal address in every one. A PO box is fine.",
    },
    { key: "reply_to", label: "Replies go to", optional: true, placeholder: "info@yourdomain.org", help: "Leave blank to use the From address." },
  ],
  async test(config) {
    const res = await fetch("https://api.resend.com/domains", {
      headers: { Authorization: `Bearer ${config.api_key}` },
    });
    if (!res.ok) throw new Error(`Resend rejected the key (${res.status}).`);
    return "Connected to Resend.";
  },
  tools: [
    {
      name: "send_email",
      publishes: true,
      label: "Send an email",
      description:
        "Send a plain-text email. Only use when the advisor has explicitly asked for an email to be sent and has given or confirmed the recipients.",
      sideEffect: true,
      parameters: {
        type: "object",
        properties: {
          to: { type: "array", items: { type: "string" }, description: "Recipient addresses" },
          subject: { type: "string" },
          text: { type: "string", description: "Plain-text body" },
        },
        required: ["to", "subject", "text"],
      },
      preview: (args, config) => [
        { label: "From", value: config.from ?? "" },
        { label: "To", value: (Array.isArray(args.to) ? args.to : [args.to]).join(", ") },
        { label: "Subject", value: String(args.subject ?? "") },
        { label: "Message", value: String(args.text ?? "") },
      ],
      async execute(args, ctx) {
        const to = Array.isArray(args.to) ? args.to.map(String) : [String(args.to ?? "")];
        if (!to.length || to.length > 50) throw new Error("Give between 1 and 50 recipients.");
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ctx.config.api_key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: ctx.config.from,
            to,
            subject: String(args.subject ?? ""),
            text: String(args.text ?? ""),
          }),
        });
        const data = await readJson(res);
        if (!res.ok) throw new Error(`Resend returned ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
        return { sent: true, recipients: to.length };
      },
    },
  ],
};
