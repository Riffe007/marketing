# Deployment

Every change merged to `main` goes to production automatically, in this order:

1. **Checks.** Lint, build, and every database migration applied to an empty database.
2. **Database.** New migrations are applied to the production Supabase project.
3. **App.** The site is built and deployed to Vercel.

If a step fails, the later steps do not run, so the app is never deployed against a database that is missing something it needs. Pull requests run step 1 only.

Until setup is finished, only the checks run.

## One-time setup

### 1. Supabase

1. Create a project at supabase.com and note its **database password** and **project reference** (the code in its URL).
2. Create an access token at supabase.com/dashboard/account/tokens.
3. In the project, under Authentication → URL Configuration, set the Site URL to the production address and add `<address>/auth/confirm` to the redirect URLs. Without this, confirmation emails link to localhost.
4. Send all email through Resend. Create a Resend account and verify your sending domain there with the DNS records it gives you. Then:
   - **The hub's own emails** (invitations and password resets): connect Resend in the hub under Integrations → Resend, with a From address on that domain. Without it, invite people with "Copy link" on the People screen.
   - **Supabase's sign-in emails**: in Resend, open Integrations → Supabase and connect this project, which sets Supabase's SMTP to Resend with no copying of keys. (By hand instead: Authentication → Emails → SMTP Settings in Supabase, host `smtp.resend.com`, port `465`, user `resend`, password a Resend API key.) Supabase's built-in sender allows only a few emails an hour and only reliably reaches members of your Supabase team.
5. Under Authentication → Sign In / Providers → Email, turn off "Confirm email". Each invitation carries a private link that the database checks at sign-up, so a confirmation email adds nothing.

### 2. Vercel

1. In this folder run `vercel link` and create a new project. Do not connect the Git repository in Vercel; deploys come from GitHub Actions (`vercel.json` also turns Vercel's own Git deploys off, so the two cannot both deploy).
2. Open `.vercel/project.json` and note `orgId` and `projectId`.
3. Create a token at vercel.com/account/tokens.
4. In the Vercel project, add these environment variables for Production:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase publishable (anon) key |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret (service role) key |
   | `CRON_SECRET` | A long random string; protects the scheduler |

AI keys and integration credentials are not set here. An admin enters them in the hub.

### 3. GitHub

In the repository, under Settings → Secrets and variables → Actions:

| Kind | Name | Value |
|---|---|---|
| Secret | `SUPABASE_ACCESS_TOKEN` | From step 1.2 |
| Secret | `SUPABASE_DB_PASSWORD` | From step 1.1 |
| Secret | `SUPABASE_PROJECT_REF` | From step 1.1 |
| Secret | `VERCEL_TOKEN` | From step 2.3 |
| Secret | `VERCEL_ORG_ID` | From step 2.2 |
| Secret | `VERCEL_PROJECT_ID` | From step 2.2 |
| Variable | `DEPLOY_ENABLED` | `true` |

Setting `DEPLOY_ENABLED` to `true` is what switches production deploys on. Do it last.

### 4. The first admin

Every account needs an invitation, the first one included. After the database has been updated for the first time, open the Supabase dashboard's SQL editor and run:

```sql
insert into public.invitations (email, role) values ('you@example.org', 'admin');
```

Then sign up on the hub with that email. Further people are invited from the People screen.

### 5. Recommended

- **Protect `main`.** Under Settings → Branches, require a pull request and the "Checks" jobs to pass before merging.
- **Add an approval step.** Under Settings → Environments → production, add required reviewers. Both the database and app steps then wait for a person to approve.

## Things to know

- **Migrations only go forward.** A change that removes or renames something cannot be undone by reverting the code. Write a new migration to reverse it, and take a backup first for anything destructive.
- **Rolling back the app.** Promote the previous deployment in the Vercel dashboard. This does not roll back the database.
- **The scheduler runs once a day**, which is the most Vercel's free plan allows. It runs at 14:05 UTC, just after the 14:00 UTC slot the planner gives each piece. On a paid plan, change the `schedule` in `vercel.json` (for example `*/10 * * * *` for every ten minutes).
- **No preview deployments.** Pull requests are checked but not deployed. A preview step can be added later.
- **Browser tests are not part of the checks yet.**
