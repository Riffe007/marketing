import { check, sendWithGmail } from "@/lib/google";
import type { IntegrationDef } from "./types";

const recipients = (to: unknown) => (Array.isArray(to) ? to : [to]).map((v) => String(v ?? "").trim()).filter(Boolean);

export const google: IntegrationDef = {
  id: "google",
  name: "Gmail and Google Docs",
  description:
    "Send the hub's invitations, password resets and alerts from SAVI's Gmail, save pieces as Google Docs, and add Google Docs to Knowledge. The hub cannot read anyone's email.",
  colors: ["#ea4335", "#1a73e8"],
  fields: [
    { key: "client_id", label: "Client ID", placeholder: "…apps.googleusercontent.com" },
    { key: "client_secret", label: "Client secret", secret: true },
  ],
  validate: (config) => (/\.apps\.googleusercontent\.com$/.test(config.client_id ?? "") ? null : "The Client ID ends in .apps.googleusercontent.com."),
  signIn: {
    setupUrl: "https://console.cloud.google.com/auth/clients",
    steps: [
      "In Google Cloud, turn on the Gmail API and the Google Drive API, then create a Web application client.",
      "Paste the return address below as an authorized redirect URI.",
      "Copy the Client ID and secret here and press Connect, then Sign in with the Google account SAVI sends from.",
    ],
  },
  test: async () => `Connected as ${await check()}.`,
  tools: [
    {
      name: "gmail_send",
      publishes: true,
      label: "Send an email with Gmail",
      description: "Send a plain-text email from SAVI's Gmail. Only use when the advisor has explicitly asked for an email to be sent and has given or confirmed the recipients.",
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
      preview: (args) => [
        { label: "To", value: recipients(args.to).join(", ") },
        { label: "Subject", value: String(args.subject ?? "") },
        { label: "Message", value: String(args.text ?? "") },
      ],
      async execute(args) {
        const to = recipients(args.to);
        if (!to.length || to.length > 50) throw new Error("Give between 1 and 50 recipients.");
        if (to.some((address) => !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(address))) throw new Error("One of the recipients is not an email address.");
        await sendWithGmail({ to, subject: String(args.subject ?? ""), text: String(args.text ?? "") });
        return { sent: true, recipients: to.length };
      },
    },
  ],
};
