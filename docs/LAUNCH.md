# Launch and handover

How to take the SAVI Marketing Hub live, keep it running without code, and hand it to SAVI.

**Who does what**

- **Tim**: the developer and first admin. Does sections 1, 2 and 7.
- **SAVI admin**: the person SAVI names to run the hub. Does sections 3 to 6 with Tim, then section 8 alone.

Only section 1 uses a terminal. Everything after it happens in web dashboards or in the hub.

**Where things stand (December 20, 2026)**

| Part | State |
|---|---|
| App | Live at https://marketing-one-wine-81.vercel.app on Vercel, project `marketing`, Node 24. The live version predates this update. |
| Database | Supabase project `supabase-savi`. 22 of 32 migrations are applied; the other 10 arrive with this update. One active admin (Tim), no campaigns or content. |
| Automatic deploys | Built, but switched off: the GitHub secrets below are not set yet. |
| AI, email, integrations | Nothing connected yet. |

---

## 1. Deploy this update (Tim, once)

Every merge into `main` runs the checks, applies new database migrations, then deploys the app. It needs six secrets and one switch in GitHub. Run these in the project folder. Each one prompts for its value, so nothing lands in your shell history:

```
gh secret set SUPABASE_ACCESS_TOKEN   # supabase.com/dashboard/account/tokens -> Generate new token
gh secret set SUPABASE_DB_PASSWORD    # Supabase -> supabase-savi -> Database -> Settings (reset it if unknown)
gh secret set SUPABASE_PROJECT_REF    # dfamusxwiznsuixcaznz
gh secret set VERCEL_TOKEN            # vercel.com/account/tokens -> Create
gh secret set VERCEL_ORG_ID           # team_uflrwiS0oWnbSXttHk2ou0MO   (from .vercel/project.json)
gh secret set VERCEL_PROJECT_ID       # prj_q8OPZVVUNr4PRCyiLaqZacnkPqCv
gh variable set DEPLOY_ENABLED --body true
```

Then merge pull request #1 (`readiness-fixes` into `main`). Watch it under GitHub → Actions → "Deploy to production". It runs three steps: Checks, then "Update the production database", then "Deploy the app to Vercel". When all three are green, open `https://marketing-one-wine-81.vercel.app/api/health`. It should show `"ok":true`.

The scheduler starts itself the first time the new version boots. Section 5 confirms it.

Also in GitHub (Settings → Branches): protect `main` by requiring a pull request and passing checks. From then on, nobody can deploy untested code by accident.

## 2. Supabase sign-in settings (Tim, about 15 minutes, dashboard only)

In supabase.com → `supabase-savi`:

1. **Authentication → URL Configuration.**
   - Site URL: `https://marketing-one-wine-81.vercel.app`, or the custom domain from section 3.
   - Redirect URLs: add `<that address>/auth/confirm`.
   - Without this, email links point to localhost.
2. **Authentication → Sign In / Providers → Email.**
   - Minimum password length: 8.
   - Turn off "Confirm email". Invitations already prove who someone is.
3. **Email sending.** Do this after Resend is set up in section 3. In Resend, open Integrations → Supabase and connect this project. Supabase's own sender reaches only a handful of addresses an hour.
4. **Backups.** Database → Backups: turn on point-in-time recovery. It needs the Supabase Pro plan and a small add-on.

## 3. Accounts SAVI should own

Every account the hub depends on should belong to SAVI and be paid with SAVI's card, not Tim's. Then nothing breaks when Tim leaves. The SAVI admin creates each one under a shared SAVI address (for example `marketing@savivets.org`), not a personal inbox:

| Account | What it powers | Where |
|---|---|---|
| Anthropic (Claude) | Writing, chat, agents, plans, insights, landing pages, reading documents into the knowledge graph | platform.claude.com. Add billing and a monthly spend limit. |
| OpenAI | Knowledge search (embeddings), images, video. Also a fallback for writing. | platform.openai.com. Add billing and a monthly budget. |
| Resend | Every email: invitations, password resets, notifications, sign-in emails | resend.com. Verify the `savivets.org` sending domain with the DNS records it gives. |
| Custom domain (optional) | An address like `hub.savivets.org` | Vercel project → Settings → Domains; add the DNS record at SAVI's domain registrar. Then update the Site URL from section 2. |

Section 7 moves GitHub, Vercel and Supabase over as well.

## 4. Set up the hub (SAVI admin and Tim together, no code)

Sign in as an admin and work down the sidebar:

1. **People.** Invite the SAVI admin. Use the "Invite an admin from SAVI" link on Settings, which opens the invite form with Admin already chosen. Until email is connected, use **Create an account**, which makes a temporary password to pass on (they choose their own at first sign-in), or **Copy link**. Once they join, Settings stops warning about having fewer than two admins.
2. **AI models.** Under "Add an AI company", choose one, paste its key and press **Add and check**. The hub tests the key and adds the right models.
   - **OpenAI** writes, makes images and searches Knowledge, so SAVI always needs it.
   - **Anthropic (Claude)** writes, chats and plans. Press **Make default** beside a Claude model to use it.
   - **Google** makes videos. It needs billing turned on in Google AI Studio. The Video screen appears once it is connected.
3. **Integrations.** The hub's own **Setup guide** (in the sidebar, for admins) walks through each of these step by step, with everything to copy and what to do if it goes wrong.
   - **Gmail and Google Docs:** follow the Setup guide, signed in as the Google account SAVI sends from. Gmail then sends invitations, resets and alerts, so these do not need Resend or a domain. Newsletters still go through Mailchimp or Resend.
   - **Resend:** paste the API key and a From address on the verified domain, such as `hub@savivets.org`.
   - **Mailchimp:** if SAVI uses it, paste an API key. Its audiences appear under **Mailing lists**, and newsletters go out through SAVI's own Mailchimp plan.
   - **Newsletters without Mailchimp:** add SAVI's mailing address to the Resend card, then make a list under **Mailing lists** and turn on delivery reports there.
   - **Webhooks:** connect posting tools (for example Zapier or Make) to reach other channels.
   - **Facebook and Instagram, LinkedIn, X:** follow the steps on each card, then press **Sign in**. LinkedIn must first approve the app for its Community Management API.
   - **Salesforce:** a Salesforce administrator creates an External Client App, then an admin presses **Sign in**. The hub reads campaign totals only, never people's records. Agree this with SAVI's Salesforce team first.
   - Anyone can request an integration. It goes live only once an approver approves it.
4. **Settings.**
   - "The hub's address": the live address.
   - "Email domains that may sign up": `savivets.org`.
   - Daily AI limits: defaults are 300 AI requests and 40 images or videos per person per day.
   - Check that **Scheduler** shows *On* with a recent successful call.
5. **Knowledge.** Import pages from savivets.org and upload SAVI's playbooks and fact sheets. Each document is read into the knowledge graph in the background. Then review what it found under the Review tab.
6. **People, again.** Invite staff with the right role:
   - **Manager**: approves and publishes.
   - **Advisor**: drafts and sees only their own results.
   - Keep exactly two admins.

## 5. Check that it works (about 30 minutes)

Tick each before telling staff it is ready:

- [ ] `/api/health` shows `"ok":true`.
- [ ] An invitation email arrives, the link opens the hub, and sign-up works.
- [ ] Password reset sends an email and the link works.
- [ ] Write: write a draft, and ask Assistant a question. Claude answers both.
- [ ] Campaigns: create a campaign and generate a plan. Channels and dates fill in.
- [ ] Agents: run an agent that uses the knowledge base. It finds the answer and cites it.
- [ ] Knowledge: one uploaded document shows as read in the Graph tab, and search finds it.
- [ ] Images: generate one image.
- [ ] Approvals: submit a piece. A manager approves it and it schedules.
- [ ] Settings → Scheduler: the latest call shows status 200 within ten minutes.
- [ ] Home and Insights show the test campaign, and nothing else.

Afterwards, delete the test campaign and content.

## 6. Running it day to day (SAVI admin, no code)

| Task | Where |
|---|---|
| Add or remove a person, change a role | People |
| Replace an AI key, or switch models | AI models: paste the new key over the old one, press Test |
| Connect a new tool, approve a requested integration | Integrations |
| See that scheduled posts and automations are running | Settings → Scheduler (latest call and status). **Run now** forces a run. |
| See what happened and who did it | Activity |
| Campaign results and AI-written insights | Home, Analytics, Insights |
| Change sign-up domains or AI limits | Settings |

Keys and settings live in the database, encrypted where secret, so they survive every update. Nobody needs to touch Vercel, Supabase or GitHub for these.

**Check monthly:**
- AI spend at Anthropic and OpenAI.
- The Scheduler status.
- That two admins are active.

## 7. Hand ownership to SAVI (Tim, before leaving the board)

Do this while Tim is still an admin, so each step can be checked.

1. **GitHub.**
   - Create a free GitHub organization for SAVI, with the SAVI admin as an owner.
   - In the repository: Settings → Transfer ownership → that organization. Links and the history move with it.
2. **Vercel.**
   - Create a SAVI team on the Pro plan. Hobby is for non-commercial personal use.
   - Make the SAVI admin an owner.
   - In the project: Settings → Advanced → Transfer project to that team. Environment variables and domains move with it.
3. **Supabase.**
   - Create a SAVI organization with the SAVI admin as owner.
   - In the project: Settings → General → Transfer project.
4. **Replace the deploy secrets.** `SUPABASE_ACCESS_TOKEN` and `VERCEL_TOKEN` belong to Tim's personal accounts, and deploys stop the day those accounts lose access.
   - The SAVI admin creates new tokens from SAVI's accounts and replaces them in the repository: Settings → Secrets and variables → Actions.
   - `VERCEL_ORG_ID` changes to the new team's ID: Vercel → Team Settings → General.
   - Merge a small change to confirm a deploy still runs.
5. **In the hub.**
   - The SAVI admin invites a second SAVI admin.
   - Once that admin is active, Tim changes their own role under People to Advisor. That ends the supreme admin protection, which stops other admins changing the account.
   - The SAVI admin then switches Tim's account off. The hub refuses to switch off the last active admin, so it cannot be locked out.
6. **Remove Tim** from the GitHub organization, the Vercel team and the Supabase organization.

## 8. When SAVI needs a developer

The hub runs without code. These still need a developer:

- New kinds of integration, such as buying ads.
- Changes to screens, agents' built-in behavior or the database.

Any developer, or Claude Code, can pick it up. The README explains the project and `docs/DEPLOYMENT.md` explains the pipeline. Changes go in through a pull request, and merging deploys them.

**Database changes only go forward.** Rolling back the app means promoting an earlier deployment in Vercel, which does not undo database changes.
