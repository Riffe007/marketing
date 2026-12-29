/**
 * The setup guide's words: everything an admin does on another company's website to connect it,
 * in order, for someone who has never done it. Kept as data so a renamed button is a one-line fix.
 */
export type GuideStep = {
  text: string;
  link?: { label: string; href: string };
  /** Things to paste into the other website, each with its own Copy button. */
  copy?: { label: string; value: string }[];
};

export type Guide = {
  id: string;
  title: string;
  why: string;
  /** What to have ready, so nobody gets stuck halfway. */
  ready: string[];
  steps: GuideStep[];
  /** What usually goes wrong, and what to do. */
  trouble?: string[];
};

const names = (list: string[]) => list.map((value) => ({ label: value, value }));

export function setupGuides(returnAddress: string): Guide[] {
  const paste = [{ label: "Return address", value: returnAddress }];
  const card = (id: string, label: string) => ({ label, href: `/integrations?open=${id}#${id}` });
  return [
    {
      id: "ai",
      title: "AI writing and images",
      why: "Lets the hub write, answer questions and make images.",
      ready: ["An OpenAI account in SAVI's name, with a payment card and a monthly budget."],
      steps: [
        { text: "On OpenAI's website, create a new secret key and copy it. OpenAI shows it only once.", link: { label: "Open OpenAI's keys page", href: "https://platform.openai.com/api-keys" } },
        { text: "In AI models, paste it in the OpenAI box and press Save key. The hub checks it straight away.", link: { label: "Open AI models", href: "/models" } },
      ],
      trouble: ["The AI stops with \"key has expired\": create a new key the same way and paste it over the old one. Nothing else changes."],
    },
    {
      id: "claude",
      title: "Claude (optional)",
      why: "Another AI for writing, chat and plans. It works alongside OpenAI, which is still needed for images and Knowledge search.",
      ready: ["An Anthropic account in SAVI's name with credit added. A Claude.ai subscription is separate."],
      steps: [
        { text: "On Claude's website, create an API key and copy it. It is shown only once.", link: { label: "Open Claude's keys page", href: "https://platform.claude.com/settings/keys" } },
        { text: "In AI models, choose Anthropic (Claude) under Add an AI company, paste the key and press Add and check. The hub adds the right models.", link: { label: "Open AI models", href: "/models" } },
        { text: "To have Claude do the hub's writing, press Make default beside it. Press it beside another model to switch back." },
      ],
      trouble: ["Claude says there is no credit: add some under Billing on Claude's website. The key does not need to change."],
    },
    {
      id: "video",
      title: "Video (optional)",
      why: "Makes short clips with sound, from a description or a picture. Google makes them, because Claude and OpenAI do not offer video. The hub's writing AI can write the scene.",
      ready: ["A Google account for SAVI with a payment card. Google charges for each second of video."],
      steps: [
        { text: "In Google AI Studio, press Create API key and copy it.", link: { label: "Open Google's keys page", href: "https://aistudio.google.com/apikey" } },
        { text: "Turn on billing for that key in Google AI Studio, and set a budget. Google has no free videos." },
        { text: "In AI models, choose Google under Add an AI company, paste the key and press Add and check.", link: { label: "Open AI models", href: "/models" } },
        { text: "Video now appears in the menu. Make one short clip to check.", link: { label: "Open Video", href: "/video" } },
      ],
      trouble: [
        "A video fails and mentions billing: check that billing is on for the same Google project as the key.",
        "Google refuses a description: take out real people, children and anything violent, then try again.",
      ],
    },
    {
      id: "knowledge",
      title: "SAVI's own facts",
      why: "The AI writes from these. Without them it has nothing about SAVI to rely on.",
      ready: ["SAVI's mission, programs, contact details and any brand or style guide, as documents or web pages."],
      steps: [{ text: "Add each document or web page. The hub reads them in the background.", link: { label: "Open Knowledge", href: "/knowledge" } }],
    },
    {
      id: "meta",
      title: "Facebook and Instagram",
      why: "Approved posts go to SAVI's Facebook Page and Instagram by themselves, and results come back.",
      ready: [
        "A Facebook login that has full control of SAVI's Page. Use this same login for every step.",
        "SAVI's Instagram set to a professional (business) account and linked to the Page.",
        "The web address of SAVI's privacy policy.",
      ],
      steps: [
        { text: "Start a new app. Type a name such as SAVI Marketing Hub and a SAVI email address, then press Next.", link: { label: "Create a Meta app", href: "https://developers.facebook.com/apps/creation/" } },
        { text: "Under Use cases, tick \"Manage everything on your Page\" and \"Manage messaging and content on Instagram\". Press Next, choose SAVI's business, and carry on to \"Go to dashboard\"." },
        { text: "In the dashboard, open \"Customize the Manage everything on your Page use case\" and press Add beside each of these:", copy: names(["pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights"]) },
        { text: "Go back and open the Instagram use case. Choose \"API setup with Facebook Login\" (not Instagram Login) and add each of these:", copy: names(["instagram_basic", "instagram_content_publish", "instagram_manage_insights"]) },
        { text: "Open the settings for Facebook Login, paste this into \"Valid OAuth Redirect URIs\", and save.", copy: paste },
        { text: "Open App settings, then Basic. Add the privacy policy address and save. Copy the App ID and App secret onto the Facebook card in the hub and press Connect.", link: card("meta", "Open the Facebook card") },
        { text: "Back at Meta, open Publish and press Go live. Until you do, the public may not see what the hub posts." },
        { text: "On the Facebook card in the hub, press Sign in and allow everything it asks for.", link: card("meta", "Open the Facebook card") },
      ],
      trouble: [
        "Instagram is missing after signing in: link it to the Facebook Page in Instagram's settings, then press Sign in again.",
        "\"URL blocked\" or a redirect error: the return address was not saved exactly. Copy it again from here.",
        "The sign-in stops working after someone changes their Facebook password or leaves: a Page admin presses Sign in again.",
      ],
    },
    {
      id: "linkedin",
      title: "LinkedIn",
      why: "Approved posts go to SAVI's LinkedIn page. LinkedIn checks each organization first, so start this one early.",
      ready: [
        "Someone who is a super admin of SAVI's LinkedIn page.",
        "A SAVI work email address. LinkedIn turns down personal ones such as Gmail or Outlook.",
        "SAVI's legal name, registered address, website and privacy policy address.",
      ],
      steps: [
        { text: "Create a new app for SAVI's LinkedIn page and use it for nothing else. Do not put the word LinkedIn in its name.", link: { label: "Create a LinkedIn app", href: "https://www.linkedin.com/developers/apps/new" } },
        { text: "In the app's Settings, press Verify beside the company page. Send the link it gives you to the page's super admin, who opens it and approves." },
        { text: "In the app's Products, ask for access to the Community Management API and fill in the form. Choose page management and page analytics as the use. Do not add any other product." },
        { text: "Confirm the email LinkedIn sends you (look in junk mail too), then wait for its decision. You can leave this guide and come back." },
        { text: "Once approved, open the app's Auth page and add this as an authorized redirect address.", copy: paste },
        { text: "Copy the Client ID and Client secret onto the LinkedIn card in the hub, press Connect, then Sign in as an admin of the page.", link: card("linkedin", "Open the LinkedIn card") },
      ],
      trouble: [
        "LinkedIn says no: fix what it names, then create a new app and apply again. It does not accept a second request from the same app.",
        "The product cannot be selected: the app already has another product. Create a new app.",
        "LinkedIn ends each sign-in after about 60 days. The hub reminds admins two weeks before; press Sign in again.",
      ],
    },
    {
      id: "x",
      title: "X (Twitter)",
      why: "Approved posts go to SAVI's X account. X charges a small amount for each one.",
      ready: ["The login for SAVI's X account.", "A payment card for X's prepaid credits."],
      steps: [
        { text: "Sign in to X's developer console as SAVI, press Create App and give it a name and a short description.", link: { label: "Open X's developer console", href: "https://console.x.com" } },
        { text: "In the app's sign-in (user authentication) settings, choose Read and write, and Web App. Paste this as the callback address, enter SAVI's website, and save.", copy: paste },
        { text: "Copy the OAuth 2.0 Client ID and Client secret straight away, because X shows the secret only once. Paste them onto the X card and press Connect. The API key and API secret are different; do not use those.", link: card("x", "Open the X card") },
        { text: "Buy a small amount of credit in the console. Without credit, X refuses every post." },
        { text: "On the X card, press Sign in while signed in to X as SAVI, not as yourself.", link: card("x", "Open the X card") },
      ],
      trouble: ["Posts stop going out: check the credit in X's console first."],
    },
    {
      id: "google",
      title: "Gmail and Google Docs",
      why: "Sends invitations, password resets and alerts from SAVI's Gmail, saves pieces as Google Docs, and adds Docs to Knowledge. The hub cannot read anyone's email.",
      ready: ["The Google account SAVI wants to send from, such as marketing@. Everyone will see its address, so avoid a personal one."],
      steps: [
        { text: "Sign in to Google Cloud as that account and create a project called Marketing Hub.", link: { label: "Create a project", href: "https://console.cloud.google.com/projectcreate" } },
        { text: "Open the Gmail API page and press Enable.", link: { label: "Open Gmail API", href: "https://console.cloud.google.com/apis/library/gmail.googleapis.com" } },
        { text: "Open the Google Drive API page and press Enable.", link: { label: "Open Drive API", href: "https://console.cloud.google.com/apis/library/drive.googleapis.com" } },
        { text: "Open Google Auth platform and press Get started. Name it SAVI Marketing Hub. For the audience, choose Internal if it is offered, otherwise Personal. Do not choose External: Google would end the sign-in every 7 days.", link: { label: "Open Google Auth platform", href: "https://console.cloud.google.com/auth/overview" } },
        { text: "Open Clients, press Create Client and choose Web application. Under Authorized redirect URIs press Add URI, paste this, and press Create.", link: { label: "Open Clients", href: "https://console.cloud.google.com/auth/clients" }, copy: paste },
        { text: "Copy the Client ID and Client secret onto the Google card in the hub and press Connect.", link: card("google", "Open the Google card") },
        { text: "Press Sign in, choose the same Google account, and tick every box." },
      ],
      trouble: [
        "\"redirect_uri_mismatch\": the return address was not saved exactly. Copy it again from here.",
        "\"Access blocked\": sign in with the account that made the project, or ask SAVI's Google administrator to allow the app.",
        "Newsletters do not go through Gmail, which limits how many emails an account may send. Use Mailchimp or Resend for those.",
      ],
    },
    {
      id: "mailchimp",
      title: "Newsletters with Mailchimp",
      why: "Use this if SAVI has Mailchimp. People and unsubscribes stay there. Otherwise skip it and use Email (Resend).",
      ready: ["A Mailchimp login with Manager or Admin access, belonging to someone who is staying. If that person is removed from Mailchimp, the key stops working."],
      steps: [
        { text: "In Mailchimp, press your profile icon, then Profile, then Extras, then API keys.", link: { label: "Open Mailchimp", href: "https://login.mailchimp.com" } },
        { text: "Press Create A Key, name it Marketing Hub, press Generate Key, then Copy Key to Clipboard. Mailchimp shows it only once." },
        { text: "Paste it onto the Mailchimp card and press Connect. SAVI's audiences appear under Mailing lists.", link: card("mailchimp", "Open the Mailchimp card") },
        { text: "In Mailchimp, check that the audience has a From name, a From email address and SAVI's mailing address." },
        { text: "Before the first real newsletter, send one to a small audience of SAVI's own addresses." },
      ],
      trouble: ["Mailchimp keys last one year. The hub reminds admins two weeks before; create a new key and paste it over the old one."],
    },
    {
      id: "resend",
      title: "Email (Resend)",
      why: "Sends newsletters to lists kept in the hub. It also sends invitations and alerts, but Gmail can do that without a domain.",
      ready: ["SAVI's own web domain, and whoever looks after it (to add a few records)."],
      steps: [
        { text: "In Resend, add SAVI's domain. It shows a few records; send them to whoever looks after the domain and wait until Resend says Verified.", link: { label: "Open Resend's domains page", href: "https://resend.com/domains" } },
        { text: "Create an API key with Full access and copy it. Resend shows it only once.", link: { label: "Open Resend's keys page", href: "https://resend.com/api-keys" } },
        { text: "Paste it onto the Email card with a From address on that domain. Add SAVI's mailing address if you will send newsletters this way. Press Connect.", link: card("resend", "Open the Email card") },
        { text: "If you will send newsletters this way, open Mailing lists and turn on delivery reports.", link: { label: "Open Mailing lists", href: "/lists" } },
      ],
    },
    {
      id: "salesforce",
      title: "Salesforce",
      why: "Brings each campaign's totals into Insights. The hub never reads anyone's personal details.",
      ready: ["SAVI's Salesforce administrator. Do this one together with them."],
      steps: [
        { text: "In Salesforce, open Setup, search for App Manager and press New External Client App. Enter a name and contact email.", link: { label: "Open Salesforce", href: "https://login.salesforce.com" } },
        { text: "Turn on OAuth and paste this as the callback URL.", copy: paste },
        { text: "Add these two permissions, then press Create.", copy: names(["Manage user data via APIs (api)", "Perform requests at any time (refresh_token, offline_access)"]) },
        { text: "In External Client App Manager, open the app, then Settings, then OAuth Settings, and press Consumer Key and Secret. Salesforce emails a code to confirm it is you." },
        { text: "Copy both onto the Salesforce card with SAVI's Salesforce address, press Connect, then Sign in with an account that can see campaigns.", link: card("salesforce", "Open the Salesforce card") },
      ],
    },
    {
      id: "admins",
      title: "A second admin",
      why: "If the only admin is away or leaves, nobody else can fix a connection.",
      ready: ["One more person at SAVI who can be trusted with every setting."],
      steps: [{ text: "Invite them, or change their role to Admin.", link: { label: "Open People", href: "/users" } }],
    },
  ];
}
