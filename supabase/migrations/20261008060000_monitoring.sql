-- Monitoring and record-keeping: who did what, what it cost, exactly what was
-- approved and published, and how results changed over time.

-- Activity trail ------------------------------------------------------------------
-- Append-only: rows can be added but never changed or removed by anyone signed in.
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid references public.profiles (id) on delete set null,
  type text not null,
  agent_id uuid,
  detail jsonb,
  ok boolean
);

create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, at desc);
create index audit_log_type_idx on public.audit_log (type, at desc);

alter table public.audit_log enable row level security;

create policy "audit: add own" on public.audit_log
  for insert to authenticated with check (actor_id = auth.uid());
create policy "audit: admin read" on public.audit_log
  for select to authenticated using (public.is_admin());

-- AI usage ------------------------------------------------------------------------
-- One row per call to a model, for spending and adoption reports.
create table public.ai_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references public.profiles (id) on delete set null,
  feature text not null,          -- draft, chat, agent, campaign-plan, website, insights, image, video
  model text not null,
  input_chars integer not null default 0,
  output_chars integer not null default 0,
  input_tokens integer,           -- exact, when the provider reports them
  output_tokens integer,
  units numeric(10, 2)            -- images made, or seconds of video
);

create index ai_usage_at_idx on public.ai_usage (at desc);
create index ai_usage_user_idx on public.ai_usage (user_id, at desc);

alter table public.ai_usage enable row level security;

create policy "usage: add own" on public.ai_usage
  for insert to authenticated with check (user_id = auth.uid());
create policy "usage: read own or admin" on public.ai_usage
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- What was said, approved and sent ---------------------------------------------------
-- Every wording or status change of a piece, so there is a permanent record of
-- exactly what was approved and what went out, even if it is edited or deleted later.
create table public.content_versions (
  id bigint generated always as identity primary key,
  content_item_id uuid not null,   -- kept even after the piece is deleted
  at timestamptz not null default now(),
  changed_by uuid references public.profiles (id) on delete set null,
  status text not null,
  channel text not null,
  title text not null,
  body text not null,
  scheduled_for timestamptz,
  approved_by uuid
);

create index content_versions_item_idx on public.content_versions (content_item_id, at desc);

alter table public.content_versions enable row level security;

create policy "content versions: author or admin read" on public.content_versions
  for select to authenticated
  using (
    public.is_admin()
    or exists (select 1 from public.content_items c where c.id = content_item_id and c.user_id = auth.uid())
  );

create function public.record_content_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT'
     or new.title is distinct from old.title
     or new.body is distinct from old.body
     or new.status is distinct from old.status
     or new.scheduled_for is distinct from old.scheduled_for then
    insert into public.content_versions (content_item_id, changed_by, status, channel, title, body, scheduled_for, approved_by)
    values (new.id, auth.uid(), new.status, new.channel, new.title, new.body, new.scheduled_for, new.approved_by);
  end if;
  return null;
end;
$$;

create trigger content_items_version
  after insert or update on public.content_items
  for each row execute function public.record_content_version();

-- Each attempt by the scheduler to send a piece out.
create table public.publish_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  content_item_id uuid not null,
  channel text not null,
  ok boolean not null,
  detail text
);

create index publish_log_at_idx on public.publish_log (at desc);

alter table public.publish_log enable row level security;

create policy "publish log: admin read" on public.publish_log
  for select to authenticated using (public.is_admin());

-- Every version of a web page that was made public.
create table public.site_versions (
  id bigint generated always as identity primary key,
  site_id uuid not null,
  at timestamptz not null default now(),
  published_by uuid references public.profiles (id) on delete set null,
  html text            -- null records that the page was taken down
);

create index site_versions_site_idx on public.site_versions (site_id, at desc);

alter table public.site_versions enable row level security;

create policy "site versions: admin read" on public.site_versions
  for select to authenticated using (public.is_admin());

create function public.record_site_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.published_html is distinct from old.published_html then
    insert into public.site_versions (site_id, published_by, html) values (new.id, auth.uid(), new.published_html);
  end if;
  return null;
end;
$$;

create trigger sites_version
  after update on public.sites
  for each row execute function public.record_site_version();

-- Results over time ---------------------------------------------------------------
-- content_metrics holds the latest totals; this keeps each reading, so growth
-- after posting (day 1, day 7, day 30) can be charted.
create table public.content_metric_snapshots (
  id bigint generated always as identity primary key,
  content_item_id uuid not null references public.content_items (id) on delete cascade,
  captured_at timestamptz not null default now(),
  delivered integer not null,
  impressions integer not null,
  opens integer not null,
  clicks integer not null,
  engagements integer not null,
  conversions integer not null,
  unsubscribes integer not null,
  spend numeric(10, 2) not null,
  source text
);

create index content_metric_snapshots_item_idx on public.content_metric_snapshots (content_item_id, captured_at);

alter table public.content_metric_snapshots enable row level security;

create policy "metric snapshots: read" on public.content_metric_snapshots
  for select to authenticated using (true);

create function public.snapshot_content_metrics()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.content_metric_snapshots
    (content_item_id, delivered, impressions, opens, clicks, engagements, conversions, unsubscribes, spend, source)
  values
    (new.content_item_id, new.delivered, new.impressions, new.opens, new.clicks, new.engagements, new.conversions, new.unsubscribes, new.spend, new.source);
  return null;
end;
$$;

create trigger content_metrics_snapshot
  after insert or update on public.content_metrics
  for each row execute function public.snapshot_content_metrics();
