import { SOCIAL_CONNECTIONS, socialAccount, type SocialConnection } from "@/lib/social";
import type { IntegrationDef } from "./types";

const testSignIn = (id: SocialConnection) => async () => {
  const account = await socialAccount(id);
  if (!account) throw new Error("Not signed in yet. Save the ID and secret, then press Sign in.");
  return `Connected to ${await SOCIAL_CONNECTIONS[id].check(account)}.`;
};

const appFields = (idLabel: string, secretLabel: string, page: string) => [
  { key: "client_id", label: idLabel },
  { key: "client_secret", label: secretLabel, secret: true },
  { key: "account", label: page, optional: true, help: "Only needed if you manage more than one. Its exact name or ID." },
];

export const metaPages: IntegrationDef = {
  id: "meta",
  name: "Facebook and Instagram",
  description: "Post approved pieces to SAVI's Facebook Page and Instagram, and bring their results back.",
  colors: ["#1877f2", "#0b5cab"],
  fields: appFields("App ID", "App secret", "Facebook Page"),
  signIn: {
    setupUrl: "https://developers.facebook.com/apps",
    steps: [
      "Create a Business app at developers.facebook.com and add Facebook Login plus the Pages and Instagram use cases.",
      "In Facebook Login settings, paste the return address below as a valid redirect address.",
      "Copy the App ID and App secret here and press Connect, then Sign in as an admin of the Page.",
    ],
  },
  test: testSignIn("meta"),
  tools: [],
};

export const linkedinPage: IntegrationDef = {
  id: "linkedin",
  name: "LinkedIn page",
  description: "Post approved pieces to SAVI's LinkedIn company page, and bring their results back.",
  colors: ["#0a66c2", "#004182"],
  fields: appFields("Client ID", "Client secret", "LinkedIn company page"),
  signIn: {
    setupUrl: "https://www.linkedin.com/developers/apps",
    steps: [
      "Create an app at linkedin.com/developers for SAVI's company page, and request the Community Management API. LinkedIn reviews the request.",
      "Under Auth, add the return address below as a redirect address.",
      "Copy the Client ID and secret here and press Connect, then Sign in as an admin of the page. LinkedIn asks for this again about every 60 days.",
    ],
  },
  test: testSignIn("linkedin"),
  tools: [],
};
