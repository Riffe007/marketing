// Kept free of server code so the "Connect an app" form can use it in the browser.

export type CatalogApp = {
  id: string;
  name: string;
  category: "Marketing and content" | "Ads" | "Automation" | "Work management" | "Websites and data";
  /** The MCP server's address. Empty when the person has to supply it. */
  url: string;
  authType: "oauth" | "key";
  description: string;
  /** Shown under the form: what to do before or after connecting. */
  help: string;
  /** Needs a client registered with the app by hand (client ID and secret, optionally scopes). */
  ownClient?: { scope?: string };
  /** Reaches systems where a change could break something (hosting, databases, payments). */
  sensitive?: boolean;
};

/**
 * Apps with an MCP server the hub can connect to. Addresses and sign-in support
 * were checked against each server in October 2026; apps change, so "Other app"
 * stays available for anything not listed or moved.
 */
export const MCP_CATALOG: CatalogApp[] = [
  {
    id: "canva",
    name: "Canva",
    category: "Marketing and content",
    url: "https://mcp.canva.com/mcp",
    authType: "oauth",
    description: "Create and edit designs, use brand templates and brand kits",
    help: "After approval, click Sign in and approve the hub in Canva. Some tools depend on your Canva plan.",
  },
  {
    id: "google-drive",
    name: "Google Drive",
    category: "Marketing and content",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    authType: "oauth",
    description: "Search, read and create files in Drive",
    help: "Google needs its own sign-in client: in Google Cloud, enable the Drive MCP API, create an OAuth client (Web application) with the return address below, and enter its ID and secret. The Drive MCP server is in Google's Developer Preview.",
    ownClient: { scope: "https://www.googleapis.com/auth/drive.file" },
  },
  {
    id: "notion",
    name: "Notion",
    category: "Marketing and content",
    url: "https://mcp.notion.com/mcp",
    authType: "oauth",
    description: "Read and write pages and databases in Notion",
    help: "After approval, click Sign in and choose which Notion pages the hub may use.",
  },
  {
    id: "hubspot",
    name: "HubSpot",
    category: "Marketing and content",
    url: "https://mcp.hubspot.com/",
    authType: "oauth",
    description: "Contacts, companies, deals and marketing data in HubSpot",
    help: "HubSpot needs its own sign-in client: create an MCP auth app in HubSpot's developer account with the return address below, and enter its client ID and secret.",
    ownClient: {},
  },
  {
    id: "meta-ads",
    name: "Meta Ads",
    category: "Ads",
    url: "https://mcp.facebook.com/ads",
    authType: "oauth",
    description: "Facebook and Instagram ad campaigns, audiences and results",
    help: "After approval, click Sign in with a Facebook account that manages SAVI's ad account. Meta is rolling this out in stages, so some ad accounts may not have access yet. Anything that changes a campaign or spends money waits for approval each time.",
    sensitive: true,
  },
  {
    id: "google-ads",
    name: "Google Ads",
    category: "Ads",
    url: "",
    authType: "key",
    description: "Google Ads campaigns, keywords and results (read-only)",
    help: "Google does not host its Ads MCP server: it has to be deployed once (for example to Google Cloud Run) from Google's open-source google-ads-mcp. Enter the address it runs at, and the token protecting it if it has one. It reads data only and cannot change campaigns. To create or change campaigns without that setup, connect Zapier or Make and use their Google Ads actions.",
    sensitive: true,
  },
  {
    id: "zapier",
    name: "Zapier",
    category: "Automation",
    url: "https://mcp.zapier.com/api/mcp/mcp",
    authType: "oauth",
    description: "Thousands of apps (LinkedIn, Mailchimp, Google Ads and more) through the actions you choose in Zapier",
    help: "First, at mcp.zapier.com, add the actions you want (for example LinkedIn: Create Company Update). After approval, click Sign in.",
  },
  {
    id: "make",
    name: "Make",
    category: "Automation",
    url: "https://mcp.make.com",
    authType: "oauth",
    description: "Run your Make scenarios as tools",
    help: "After approval, click Sign in and choose which scenarios the hub may run.",
  },
  {
    id: "asana",
    name: "Asana",
    category: "Work management",
    url: "https://mcp.asana.com/mcp",
    authType: "oauth",
    description: "Tasks and projects in Asana",
    help: "After approval, click Sign in and approve the hub in Asana.",
  },
  {
    id: "linear",
    name: "Linear",
    category: "Work management",
    url: "https://mcp.linear.app/mcp",
    authType: "oauth",
    description: "Issues and projects in Linear",
    help: "After approval, click Sign in and approve the hub in Linear.",
  },
  {
    id: "vercel",
    name: "Vercel",
    category: "Websites and data",
    url: "https://mcp.vercel.com",
    authType: "oauth",
    description: "Projects, deployments and logs on Vercel",
    help: "After approval, click Sign in with the Vercel account. The assistant can then see your projects and deployments; anything that changes them waits for approval each time.",
    sensitive: true,
  },
  {
    id: "netlify",
    name: "Netlify",
    category: "Websites and data",
    url: "https://netlify-mcp.netlify.app/mcp",
    authType: "oauth",
    description: "Sites, deploys and forms on Netlify",
    help: "After approval, click Sign in with the Netlify account. Anything that changes a site waits for approval each time.",
    sensitive: true,
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "Websites and data",
    url: "https://mcp.supabase.com/mcp?read_only=true&project_ref=",
    authType: "oauth",
    description: "Read a Supabase project's data (read-only)",
    help: "Add the project's ID at the end of the address (Project Settings → General → Project ID). The address keeps it read-only and limited to that one project; do not remove read_only=true. Do not connect the hub's own database here.",
    sensitive: true,
  },
  {
    id: "github",
    name: "GitHub",
    category: "Websites and data",
    url: "https://api.githubcopilot.com/mcp/",
    authType: "key",
    description: "Repositories, issues and pull requests on GitHub",
    help: "Create a fine-grained personal access token on GitHub for only the repositories the hub should reach, and paste it as the key.",
    sensitive: true,
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "Websites and data",
    url: "https://mcp.stripe.com",
    authType: "oauth",
    description: "Donations, payments and customers in Stripe",
    help: "After approval, click Sign in with the Stripe account. Anything that creates or changes a payment waits for approval each time.",
    sensitive: true,
  },
];
