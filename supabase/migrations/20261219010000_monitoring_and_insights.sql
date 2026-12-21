-- Monitoring and insights:
--   * a campaign can say what success looks like (a target for one measure) and its budget,
--     so dashboards can show progress against it;
--   * every scheduler run is recorded, so the hub can show whether sending is healthy;
--   * AI analyses of results are kept, so the team can come back to them.

-- Campaign targets ---------------------------------------------------------------------------
alter table public.campaigns
  add column target_metric text check (target_metric in ('reach', 'engagements', 'clicks', 'conversions')),
  add column target_value integer check (target_value > 0),
  add column budget numeric(10, 2) check (budget >= 0);

-- Scheduler runs -------------------------------------------------------------------------------
create table public.scheduler_runs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- How long the run took, and what it did.
  duration_ms integer,
  due integer not null default 0,
  sent integer not null default 0,
  failed integer not null default 0,
  gave_up integer not null default 0,
  automations_started integer not null default 0,
  automations_failed integer not null default 0,
  -- Why nothing could be sent, when that was the case.
  blocked_reason text,
  ok boolean not null default true
);

create index scheduler_runs_at_idx on public.scheduler_runs (at desc);

alter table public.scheduler_runs enable row level security;

-- Approvers and admins watch sending; written only by the server.
create policy "scheduler runs: approver read" on public.scheduler_runs
  for select to authenticated using (public.can_approve());
create policy "active accounts only" on public.scheduler_runs
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());

-- Saved analyses -----------------------------------------------------------------------------
create table public.insight_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  -- What was analysed: { from, to, campaign, campaign_name }.
  scope jsonb not null default '{}'::jsonb,
  title text not null check (length(title) between 1 and 200),
  body text not null check (length(body) between 1 and 20000),
  model text,
  pieces integer
);

create index insight_reports_created_idx on public.insight_reports (created_at desc);

alter table public.insight_reports enable row level security;

-- The whole team learns from them, like the results they are based on.
create policy "insights: read" on public.insight_reports
  for select to authenticated using (true);
create policy "insights: add own" on public.insight_reports
  for insert to authenticated with check (created_by = auth.uid());
create policy "insights: remove own or admin" on public.insight_reports
  for delete to authenticated using (created_by = auth.uid() or public.is_admin());
create policy "active accounts only" on public.insight_reports
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
