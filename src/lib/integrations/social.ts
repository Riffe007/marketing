import { SOCIAL_CONNECTIONS, socialAccount, type SocialConnection } from "@/lib/social";
import { DEFAULT_VERSION } from "@/lib/social/linkedin";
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
  fields: [
    ...appFields("Client ID", "Client secret", "LinkedIn company page"),
    {
      key: "api_version",
      label: "LinkedIn API version",
      optional: true,
      placeholder: DEFAULT_VERSION,
      help: "Leave blank unless LinkedIn says a version is ending. Then enter a newer one as year and month, such as 202711, save, and sign in again.",
    },
  ],
  validate: (config) => (!config.api_version || /^20\d{2}(0[1-9]|1[0-2])$/.test(config.api_version) ? null : "Enter the API version as year and month, such as 202711."),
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

export const xAccount: IntegrationDef = {
  id: "x",
  name: "X (Twitter)",
  description: "Post approved pieces to SAVI's X account, and bring their results back.",
  colors: ["#0f1419", "#536471"],
  fields: [
    { key: "client_id", label: "Client ID", secret: true },
    { key: "client_secret", label: "Client secret", secret: true, help: "The OAuth 2.0 Client ID and secret, not the API key and secret." },
  ],
  signIn: {
    setupUrl: "https://console.x.com",
    steps: [
      "Create an app in X's developer console and add credits there. X charges for each post, and more when it has a link.",
      "In the app's sign-in settings, choose Read and write and Web App, then paste the return address below as the callback address.",
      "Copy the OAuth 2.0 Client ID and secret here and press Connect. Then Sign in as SAVI's X account.",
    ],
  },
  test: testSignIn("x"),
  tools: [],
};
