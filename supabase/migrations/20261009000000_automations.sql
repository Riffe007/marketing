-- Automated campaigns: rules that create and draft a campaign on their own.
-- An automation never approves or publishes anything; what it makes goes to
-- the approvals inbox like everything else.

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  enabled boolean not null default true,
  -- The campaign and its pieces are created in this person's name.
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  trigger_type text not null check (trigger_type in ('weekly', 'monthly', 'observance', 'webhook')),
  trigger_config jsonb not null default '{}'::jsonb,
  campaign_template jsonb not null,
  auto_submit boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.automations enable row level security;

create policy "automations: read" on public.automations
  for select to authenticated using (true);
create policy "automations: admin create own" on public.automations
  for insert to authenticated with check (public.is_admin() and owner_id = auth.uid());
create policy "automations: admin update" on public.automations
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "automations: admin delete" on public.automations
  for delete to authenticated using (public.is_admin());

alter table public.campaigns
  add column automation_id uuid references public.automations (id) on delete set null;

-- One row per time an automation fired. The unique key is what stops the same
-- occasion (a given Monday, a given observance, a given incoming event) from
-- producing two campaigns, however many times the timer runs.
create table public.automation_runs (
  id bigint generated always as identity primary key,
  automation_id uuid not null references public.automations (id) on delete cascade,
  run_key text not null,
  at timestamptz not null default now(),
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  campaign_id uuid references public.campaigns (id) on delete set null,
  pieces integer,
  error text,
  unique (automation_id, run_key)
);

create index automation_runs_at_idx on public.automation_runs (automation_id, at desc);

alter table public.automation_runs enable row level security;

-- Written only by the server; everyone can see what ran.
create policy "automation runs: read" on public.automation_runs
  for select to authenticated using (true);
