# SAVI Marketing Hub

A marketing operations platform for SAVI: plan campaigns, create and approve content, publish, and measure what worked. A sidebar groups the screens (Overview, Measure, Create, Automate, Workspace); Ctrl K (⌘K) jumps to any screen, agent or action.

- **Command center** (home): results for the last 7, 30 or 90 days with changes against the period before, a trend chart, every running campaign's health, pipeline, timeline and progress to target, what is coming up, rule-based insights, and (for approvers) the hub's own health: scheduler, publishing, approvals, automations and email. Advisors see their own work.
- **Campaigns**: a goal, audience, dates, channels, and an optional target (people reached, engagements, clicks or sign-ups) and budget; the AI plans the schedule and drafts every piece. Each campaign is marked On track, Needs attention or At risk, with the reasons and the next step.
- **Insights**: what stands out in the results (wins, risks and blind spots, worked out by fixed rules), plus an AI analysis for a period or a campaign. Every analysis is saved for the team.
- **Approvals**: the inbox where an approver signs off on everything before it goes public.
- **Calendar**: what is going out when, with military and veteran observances marked.
- **Websites**: describe a page and the AI builds it; change it by asking or by clicking on it; add your own pictures and videos; publish once approved.
- **Analytics**: results per piece, rolled up by channel and campaign, over time and against benchmarks.
- **Automations**: campaigns that create themselves on a schedule, ahead of an observance, or when another tool says so.
- **Create**: describe a topic once and get drafts for LinkedIn, Facebook, Instagram, X, email and newsletter, grounded in SAVI's own documents.
- **Chat**: open-ended conversation with an assistant that knows SAVI's voice and documents.
- **Images**: create an image from a description, or restyle an uploaded one.
- **Video**: create a short clip from a description, or from an image as the opening frame.
- **Library**: revise, schedule and track saved content.
- **Agents**: no-code helpers with their own instructions, model and tools. Agents appear in the sidebar and in Ctrl K.
- **Knowledge**: the documents drafts and agents draw facts from, the knowledge graph read from them, and the ontology that shapes it.
- **Integrations** (admin): connect outside apps; their actions become agent tools.
- **Models** (admin): the registry of AI models advisors and agents can use.

Next.js (App Router) on Vercel, Supabase (auth, Postgres, pgvector), Claude through Anthropic's SDK, and OpenAI or any OpenAI-compatible model API.

## Setup

1. **Supabase**: create a project, then apply the schema:
   ```bash
   supabase login
   supabase link --project-ref <ref>
   supabase db push
   ```
   Under Authentication → URL Configuration, set the Site URL to the deployed URL and add `<url>/auth/confirm` to the redirect URLs.
2. **Environment**: copy `.env.example` to `.env.local` and fill in the three Supabase values. Set the same variables in Vercel.
3. **First admin**: invite yourself in the database, since every account, the first included, needs an invitation:
   ```sql
   insert into public.invitations (email, role, bootstrap) values ('you@example.org', 'admin', true);
   ```
   A `bootstrap` invitation needs no private link, and works only while the hub has no active admin. Locally, run it in Studio's SQL editor (http://127.0.0.1:54323); in production, in the Supabase dashboard's SQL editor.
4. **Run**: `pnpm dev`, sign up with that email, and follow the setup checklist on the command center.

To add the second admin, invite them from People with the Admin role (or change an existing person's role there).

For local development, `supabase start` runs the stack in Docker and applies the migrations.

## People and roles

- **Sign-up is by invitation only.** An admin invites an email address on the People screen; the database refuses sign-up for anyone else. The first admin is invited directly in the database (Setup, step 3), so nobody can claim an empty hub.
- **Three roles.** Advisors create. Managers also approve content and see the whole team's work. Admins also manage people, models, integrations and automations.
- **No approving your own work.** Once the hub has a second approver, nobody can approve their own content or publish their own page. While there is only one approver, they can.
- **An invitation works once.** If someone's account is removed, they need a new invitation.
- **Deactivating someone** cuts off their access immediately, including any session they already have, and keeps everything they made. Reactivating restores it.
- **There is always an active admin.** The last one cannot be demoted or deactivated.

A new table added in a later migration needs the "active accounts only" policy from `20261009010000_access_control.sql`.

## The approval gate

Nothing reaches the public without an approver's sign-off, and this is enforced in the database rather than by the screens:

- Content moves draft → awaiting approval → approved → posted. Only an approver can move it to approved or posted; a direct database request from anyone else is refused.
- Changing the wording, channel, image or campaign of approved content sends it back to draft.
- Approval is for the exact version the approver saw: if the piece or page changed since they opened it, approving is refused and they are asked to look again.
- An approver who changed someone's piece or page cannot also approve it, once another approver exists. Nobody can change who a piece belongs to.
- Approving is refused while the text still has a `[placeholder]` to fill in.
- The scheduler (`/api/cron/publish`, every ten minutes) sends only approved items whose time has come, through the connected webhook automation, with a link to the piece's image, and marks them posted. The database runs it (pg_cron, with its secret in the vault); it switches itself on the first time the production hub starts and is managed under Settings. Each piece is claimed before it is sent, so it is never sent twice, and carries an `idempotency_key` the automation can use to ignore repeats. After five failed attempts it stops and the approvers are emailed; rescheduling the piece tries again.
- Tools that publish as SAVI straight away (sending an email, posting through the webhook) are only offered to approvers in the chat and agents. Advisors save drafts and send them for approval.
- A website's public version only changes when an approver publishes it. Published pages are served at `/s/<name>` in a sandbox, so nothing in a page can reach a signed-in hub session.
- Agents still ask the person running them before any action that sends, posts or creates something.

Approvers are managers and admins (`can_approve()` in the database, `content.approve` in `src/lib/policy.ts`).

## Deployment

Every change merged to `main` is checked, then the production database is updated, then the app is deployed. See [docs/LAUNCH.md](docs/LAUNCH.md) for the launch checklist and handover, and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the pipeline.

## Automated campaigns

An automation is a no-code rule set up by an admin on the Automations screen:

1. **When:** every week, every month, a set number of days before chosen observances, or when a connected tool calls its address (for example a new event in Salesforce).
2. **What:** a campaign template. The name, goal and key message can include `{month}`, `{year}`, `{observance}`, or any value the connected tool sends.
3. **Then:** send every piece to the approvals inbox, or leave them as drafts.

When it fires, the hub creates the campaign in the owner's name, has the AI plan and write each piece with suggested dates, and submits them. An approver still has to approve each piece; approved pieces are then sent at their scheduled time by the scheduler.

Automations never approve or publish. Each occasion (a given day, observance or incoming event) is acted on once, however often the timer runs. Runs and failures are listed on the Automations screen and in Activity.

The timer is `/api/cron/publish`. It sends due content first, then starts each due automation in a request of its own (`/api/cron/automation`), so a slow AI plan never holds up sending or another automation. A run cut off part-way is retried on the next timer run after 15 minutes, and the half-made campaign it left is removed.

A connected tool calling an automation's address gets an answer straight away (`202`, `{"created": true, "status": "drafting"}`, or `{"created": false, "reason": "Already handled"}`); the campaign is drafted in the background and appears on the Automations screen.

## Notifications

Through Resend (Integrations), the scheduler emails approvers when new items are waiting for approval, and approvers and admins when a piece could not be sent after every attempt, an automation failed for good, or approved content is due but no publishing automation is connected. Each item is mentioned once. Until Resend is connected nothing is emailed, and the first email afterwards covers what was missed.

Approvers and admins also get:
- **Campaign at risk**: when a campaign turns At risk (pieces that could not be sent, due soon but unapproved, well behind its target, over budget), repeated weekly while it stays so.
- **Weekly summary**: on the first scheduler run after Monday 8:00 US Eastern, last week's results against the week before, the campaigns that need attention, and what stands out.

## Safety limits

- **Personal details never go to the AI.** Text containing a Social Security number, VA claim or file number, date of birth or DoD ID is refused before it reaches a model, in every feature and in knowledge base documents (`reviewOutgoingText` in `src/lib/policy.ts`).
- **Daily AI limit per person:** 300 requests and 40 images or videos in any 24 hours, changed by an admin under Settings (0 turns a limit off). Set a monthly budget on the OpenAI account as well.
- **Addresses the server fetches** (API connections, MCP apps, webhooks, website import) must be public https addresses; private and internal ones are refused after looking up the name, and the connection is pinned to the address checked (`src/lib/safe-fetch.ts`).
- **MCP apps' own "read-only" labels are not trusted** unless an admin ticks that option on the app's card; otherwise every tool asks first.
- **The activity log and AI-usage records are written by the server only.**
- **Health check:** `GET /api/health` answers 200 when the app and database are up.

## Tests

- `pnpm test`: unit tests (`tests/unit`) for permissions, the personal-data check, automation timing, address checks, the scheduler secret, campaign health (including budget), the insight rules and the weekly summary timing.
- `supabase test db`: database tests (`supabase/tests`) for sign-up, the approval gate, who can read the monitoring tables, that the API roles cannot empty tables, and that the knowledge graph follows its ontology, run against a fresh database with every migration.

Both run in CI on every pull request and before every deploy.

## Results and reports

- Each posted piece has a Results form (delivered, opens, impressions, engagements, clicks, sign-ups, unsubscribes, cost). The author or an approver fills it in.
- Connected tools can send results in instead: an admin creates a key on the Analytics screen, and the tool posts to `/api/metrics` with the piece's id, which the scheduler includes when it sends a piece out.
- Published web pages count their own visits.
- The scheduler records every run (`scheduler_runs`); the command center and Activity screen show when it last ran and what it sent, and flag it when it stops.
- Analytics shows totals, rates by channel type, campaigns side by side, the best-performing pieces, and a spreadsheet download. Every rate shows how it is worked out.
- Industry averages are kept up to date by anyone on the team, in one table on the Analytics screen, each with its source. None are built in, and every change is recorded with who made it.
- The AI campaign planner is given SAVI's best-performing past pieces, so new plans build on what worked.

## Knowledge graph

SAVI's documents are searched two ways at once, by meaning (pgvector) and by keywords (Postgres full-text search), and are also read into a knowledge graph.

- **Ontology** (Knowledge → Ontology): the kinds of things the knowledge is about (Programs and Benefits as Offerings, Eligibility criteria, Audiences, Government agencies, Events, Topics, Resources…) and the links allowed between them, such as *Benefit administered by Government agency* or *Offering requires Eligibility criterion*. Classes form a hierarchy and map to schema.org and SKOS where they match. Admins can extend it. The database refuses any fact the ontology does not allow.
- **Reading documents**: when a document is added, the AI reads it in parts and extracts things and facts, limited to the ontology. Every fact must quote the words it comes from, and anything not found in the text is dropped. New things are matched to existing ones by name, alias and meaning, so the graph does not fill with duplicates. It never extracts private individuals. Long documents are read over several scheduler runs, carrying on where the last one stopped.
- **Review** (Knowledge → To review): AI-read facts are *unconfirmed* until an admin confirms or rejects them. Agents can use unconfirmed facts but must say an eligibility rule or a benefit amount from one should be checked. Rejected facts are never used, and stay rejected when a document is read again. Admins can also edit things, add facts by hand and merge duplicates.
- **Agents** search with four read-only tools: `search_knowledge_base` (passages, the things they name and the facts around them), `find_entities`, `explore_entity` (follows links up to two steps) and `describe_ontology`. Drafting, campaign planning and page building get the same combined search automatically.
- **Export**: `/api/knowledge/ontology.ttl` (OWL) and `/api/knowledge/graph.ttl` (`?confirmed=1` for confirmed facts only), in Turtle, for use in other tools or a dedicated graph database later.
- **Integration test**: `pnpm test:integration` reads a document into the graph against the local database (`supabase start`), with the AI model and embeddings replaced by fixed answers. It needs Node 24.

## What the database records

| What | Where | Notes |
|---|---|---|
| People and roles | `profiles` | Created at sign-up |
| Campaigns and every piece of content | `campaigns`, `content_items` | Status, schedule, who approved and when |
| Exactly what each piece said at every step | `content_versions` | Kept even if the piece is later edited or deleted |
| Results per piece, latest totals | `content_metrics` | Entered by hand or sent in by a connected tool |
| Results over time | `content_metric_snapshots` | One row per reading, for trends |
| Industry averages and their history | `benchmarks`, `benchmark_history` | Who changed what, and the previous value |
| Web pages and every published version | `sites`, `site_versions` | Plus a visit count per page |
| Images and videos made | `media_items` | Files in private storage |
| Agents and paused actions | `agents`, `agent_pending_runs` | |
| Everything anyone did | `audit_log` | Append-only: no one can edit or delete entries |
| Every AI request | `ai_usage` | Person, feature, model, size; exact tokens when the provider reports them |
| Every scheduler send | `publish_log` | Success or failure, with the reason |
| Knowledge base | `kb_documents`, `kb_chunks` | |
| Models, providers, integrations, API connections | `llm_*`, `integration_connections`, `custom_api*` | Credentials are in Supabase Vault, not in tables |

Admins see the activity trail, AI use and scheduler sends on the **Activity** screen.

Not stored: chat conversations, and the text of agent conversations beyond the actions they proposed and took.

## Managing it from the screens (no code)

Everything below is done by an admin inside the hub; nothing needs a redeploy.

- **AI keys and models** (Models): paste a provider's API key, press Test, then Save. Add another provider (Anthropic, Google, OpenRouter, or any OpenAI-compatible service) the same way, and list the models you want advisors to see. To change a key, paste the new one over it.
  - **Several accounts and who may use them:** add the same company more than once (one account per team, say). Each shared account is open to everyone, or limited under "Who can use it" to roles or named people (admins always may). Model lists show each person only what they may use; background work uses shared accounts only.
  - **Own keys:** only an admin can move a person from SAVI's accounts to their own key (People). That person then adds their key on their profile and uses only it, never the shared accounts; admins can remove it but not read it, and it is never the hub's default. The database enforces all of this (`supabase/tests/database/ai_accounts.test.sql`).
  - **Claude** (for example `claude-opus-5-5`) is called through Anthropic's own SDK: drafting, chat and agents with tools, campaign plans (held to an exact format), Insights, landing pages and reading documents into the knowledge graph. When a current Claude model declines a request, Anthropic answers it with a fallback model in the same call. Claude does not make images or video, and knowledge search uses OpenAI embeddings, so keep an OpenAI key for those.
- **Built-in integrations** (Integrations): fill in the Salesforce, email or webhook settings and press Connect.
- **Any other app with an API** (Integrations → Add an API): enter its web address and key, then describe each thing it can do (name, what it is for, request type, path, and the details an agent fills in). Each action becomes a tool in the agent builder. Actions that change data ask the advisor for approval first.
- **Image and video models** (Models): add a model and set "Used for" to Images or Video. They are called through the provider's OpenAI-style image and video endpoints, so OpenAI's models work as-is; other providers work only if they offer the same endpoints.
- **Agents** (Agents → New agent): name it, write its instructions in plain language, tick its tools.

Keys and credentials are stored encrypted in Supabase Vault. They are never shown again after saving, never sent to the browser, and never sent to the AI model.

Knowledge base search always uses OpenAI embeddings, so the OpenAI provider needs a key even if another model does the writing.

## Extending it in code

- **A provider in the dropdown:** add an entry to `PROVIDER_PRESETS` in `src/lib/models.ts`.
- **A built-in integration** (for apps needing more than simple requests, such as Salesforce's sign-in flow): copy `src/lib/integrations/resend.ts`, edit it, and add it to the list in `src/lib/integrations/index.ts`. Mark tools that send, post or create with `sideEffect: true` and give them a `preview`.
- **A built-in tool:** add a `ToolDef` to `src/lib/tools/builtin.ts`.

## Where rules live

`src/lib/policy.ts` is the single place that decides who may do what (`can`), which agent actions need sign-off and from whom (`approvalsRequired`), what text may be sent to a model (`reviewOutgoingText`), and what is recorded (`audit`). Pages, server actions and the agent runner call it rather than checking roles or tool flags themselves. New roles, manager approval rules, personal-data checks and the audit table go there.

Data access itself is enforced by row-level security in `supabase/migrations`; keep the two in step.

## Not built yet

- Invitations are emailed only once Resend is connected; until then the admin sends the sign-up link themselves.

- Automations cannot be edited after creation (pause, delete and recreate), and only admins can set them up.

- Posting goes through one webhook automation that routes by channel; there are no direct social or email-platform connections yet.
- Results come in by hand or from a connected tool; nothing reads them from LinkedIn, Meta, Google or an email platform yet. There is no paid-ads module and no mailing lists yet.
- Calendar items cannot be dragged to reschedule; open the item and change its time.
- Website builder: one page per site, no forms that collect data, no custom domains.

- Chat conversations are not saved; a chat lasts until the page is closed or New chat is pressed.
- Generated images and videos stay in each person's own gallery; they cannot yet be attached to library content.

- Agents run when someone asks; there are no scheduled or triggered runs.
- Advisors can approve or decline an agent's action but not edit it in place; they decline and ask for the change.
- Scheduling content is a reminder; posting happens through an agent with a webhook, or by hand.
- PDF and Word upload to the knowledge base (paste text or upload `.txt`/`.md`).
- Custom API actions send text values only, as a flat JSON body or query; APIs that need nested data or a multi-step sign-in need a built-in integration.
