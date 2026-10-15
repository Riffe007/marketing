# SAVI Marketing Hub

A home screen of apps for SAVI advisors:

- **Campaigns**: a goal, audience, dates and channels; the AI plans the schedule and drafts every piece.
- **Approvals**: the inbox where an approver signs off on everything before it goes public.
- **Calendar**: what is going out when, with military and veteran observances marked.
- **Websites**: describe a page and the AI builds it; change it by asking or by clicking on it; add your own pictures and videos; publish once approved.
- **Reports**: results per piece, rolled up by channel and campaign, compared with benchmarks, with an AI summary of what worked.
- **Automations**: campaigns that create themselves on a schedule, ahead of an observance, or when another tool says so.
- **Create**: describe a topic once and get drafts for LinkedIn, Facebook, Instagram, X, email and newsletter, grounded in SAVI's own documents.
- **Chat**: open-ended conversation with an assistant that knows SAVI's voice and documents.
- **Images**: create an image from a description, or restyle an uploaded one.
- **Video**: create a short clip from a description, or from an image as the opening frame.
- **Library**: revise, schedule and track saved content.
- **Agents**: no-code helpers with their own instructions, model and tools. Each agent gets an icon on the home screen.
- **Knowledge**: the documents drafts and agents draw facts from.
- **Integrations** (admin): connect outside apps; their actions become agent tools.
- **Models** (admin): the registry of AI models advisors and agents can use.

Next.js (App Router) on Vercel, Supabase (auth, Postgres, pgvector), OpenAI-compatible model APIs.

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
   insert into public.invitations (email, role) values ('you@example.org', 'admin');
   ```
   Locally, run it in Studio's SQL editor (http://127.0.0.1:54323); in production, in the Supabase dashboard's SQL editor.
4. **Run**: `pnpm dev`, sign up with that email, and follow the Getting started checklist on the home screen.

To promote someone else to admin, set `role = 'admin'` on their row in `profiles`.

For local development, `supabase start` runs the stack in Docker and applies the migrations.

## People and roles

- **Sign-up is by invitation only.** An admin invites an email address on the People screen; the database refuses sign-up for anyone else. The first admin is invited directly in the database (Setup, step 3), so nobody can claim an empty hub.
- **Three roles.** Advisors create. Managers also approve content and see the whole team's work. Admins also manage people, models, integrations and automations.
- **No approving your own work.** Once the hub has a second approver, nobody can approve their own content or publish their own page. While there is only one approver, they can.
- **Deactivating someone** cuts off their access immediately, including any session they already have, and keeps everything they made. Reactivating restores it.
- **There is always an active admin.** The last one cannot be demoted or deactivated.

A new table added in a later migration needs the "active accounts only" policy from `20261009010000_access_control.sql`.

## The approval gate

Nothing reaches the public without an approver's sign-off, and this is enforced in the database rather than by the screens:

- Content moves draft → awaiting approval → approved → posted. Only an approver can move it to approved or posted; a direct database request from anyone else is refused.
- Changing the wording of approved content sends it back to draft.
- The scheduler (`/api/cron/publish`) sends only approved items whose time has come, through the connected webhook automation, and marks them posted. It needs `CRON_SECRET` set and a cron entry calling it.
- A website's public version only changes when an approver publishes it. Published pages are served at `/s/<name>` in a sandbox, so nothing in a page can reach a signed-in hub session.
- Agents still ask the person running them before any action that sends, posts or creates something.

Approvers are managers and admins (`can_approve()` in the database, `content.approve` in `src/lib/policy.ts`).

## Deployment

Every change merged to `main` is checked, then the production database is updated, then the app is deployed. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the one-time setup.

## Automated campaigns

An automation is a no-code rule set up by an admin on the Automations screen:

1. **When:** every week, every month, a set number of days before chosen observances, or when a connected tool calls its address (for example a new event in Salesforce).
2. **What:** a campaign template. The name, goal and key message can include `{month}`, `{year}`, `{observance}`, or any value the connected tool sends.
3. **Then:** send every piece to the approvals inbox, or leave them as drafts.

When it fires, the hub creates the campaign in the owner's name, has the AI plan and write each piece with suggested dates, and submits them. An approver still has to approve each piece; approved pieces are then sent at their scheduled time by the scheduler.

Automations never approve or publish. Each occasion (a given day, observance or incoming event) is acted on once, however often the timer runs. Runs and failures are listed on the Automations screen and in Activity.

The timer is `/api/cron/publish`. It sends due content first, then starts each due automation in a request of its own (`/api/cron/automation`), so a slow AI plan never holds up sending or another automation. A run cut off part-way is retried on the next timer run after 15 minutes, and the half-made campaign it left is removed.

A connected tool calling an automation's address gets an answer straight away (`202`, `{"created": true, "status": "drafting"}`, or `{"created": false, "reason": "Already handled"}`); the campaign is drafted in the background and appears on the Automations screen.

## Results and reports

- Each posted piece has a Results form (delivered, opens, impressions, engagements, clicks, sign-ups, unsubscribes, cost). The author or an approver fills it in.
- Connected tools can send results in instead: an admin creates a key on the Reports screen, and the tool posts to `/api/metrics` with the piece's id, which the scheduler includes when it sends a piece out.
- Published web pages count their own visits.
- Reports shows totals, rates by channel type, campaigns side by side, the best-performing pieces, and a spreadsheet download. Every rate shows how it is worked out.
- Industry averages are kept up to date by anyone on the team, in one table on the Reports screen, each with its source. None are built in, and every change is recorded with who made it.
- The AI campaign planner is given SAVI's best-performing past pieces, so new plans build on what worked.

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

- Invitations are not emailed; the admin sends the sign-up link themselves.

- Automations cannot be edited after creation (pause, delete and recreate), and only admins can set them up.
- Approvers are not notified when an automation puts pieces in their inbox; the header count is the only signal.

- The scheduler runs once a day on Vercel's free plan (13:00 UTC, set in `vercel.json`). Between runs an approver can use "Send what is due now" on the calendar.
- Posting goes through one webhook automation that routes by channel; there are no direct social or email-platform connections yet.
- Calendar items cannot be dragged to reschedule; open the item and change its time.
- Website builder: one page per site, no forms that collect data, no custom domains.

- Chat conversations are not saved; a chat lasts until the page is closed or New chat is pressed.
- Generated images and videos stay in each person's own gallery; they cannot yet be attached to library content.

- Agents run when someone asks; there are no scheduled or triggered runs.
- Advisors can approve or decline an agent's action but not edit it in place; they decline and ask for the change.
- Scheduling content is a reminder; posting happens through an agent with a webhook, or by hand.
- PDF and Word upload to the knowledge base (paste text or upload `.txt`/`.md`).
- Custom API actions send text values only, as a flat JSON body or query; APIs that need nested data or a multi-step sign-in need a built-in integration.
