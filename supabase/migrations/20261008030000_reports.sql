-- Marketing results: what each piece achieved, and the benchmarks to compare against

-- One row of totals per posted piece. Filled in by hand, or by a connected
-- tool posting to /api/metrics.
create table public.content_metrics (
  content_item_id uuid primary key references public.content_items (id) on delete cascade,
  delivered integer not null default 0 check (delivered >= 0),
  impressions integer not null default 0 check (impressions >= 0),
  opens integer not null default 0 check (opens >= 0),
  clicks integer not null default 0 check (clicks >= 0),
  engagements integer not null default 0 check (engagements >= 0),
  conversions integer not null default 0 check (conversions >= 0),
  unsubscribes integer not null default 0 check (unsubscribes >= 0),
  spend numeric(10, 2) not null default 0 check (spend >= 0),
  source text not null default 'manual',
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.content_metrics enable row level security;

-- Results are shared so the whole team can learn from them.
create policy "metrics: read" on public.content_metrics
  for select to authenticated using (true);
create policy "metrics: author or approver writes" on public.content_metrics
  for all to authenticated
  using (
    exists (
      select 1 from public.content_items c
      where c.id = content_item_id and (c.user_id = auth.uid() or public.can_approve())
    )
  )
  with check (
    exists (
      select 1 from public.content_items c
      where c.id = content_item_id and (c.user_id = auth.uid() or public.can_approve())
    )
  );

-- Posted pieces are readable by the team, so reports can cover everyone's work.
create policy "content: read posted" on public.content_items
  for select to authenticated using (status = 'posted');

-- Benchmarks: the averages SAVI chooses to compare itself against. Entered by
-- an admin with the source they came from; nothing is assumed.
create table public.benchmarks (
  id uuid primary key default gen_random_uuid(),
  channel_group text not null check (channel_group in ('email', 'social')),
  metric text not null check (metric in ('open_rate', 'click_rate', 'engagement_rate', 'conversion_rate', 'unsubscribe_rate')),
  value numeric(7, 3) not null check (value >= 0 and value <= 100),
  source text,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (channel_group, metric)
);

alter table public.benchmarks enable row level security;

create policy "benchmarks: read" on public.benchmarks
  for select to authenticated using (true);
create policy "benchmarks: admin write" on public.benchmarks
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Visits to published web pages.
alter table public.sites add column views integer not null default 0;

create function public.count_site_view(site_slug text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.sites set views = views + 1 where slug = site_slug and published_html is not null;
$$;

revoke execute on function public.count_site_view(text) from public, anon, authenticated;
grant execute on function public.count_site_view(text) to service_role;

-- The sites guard treats any update as a possible publish attempt only when the
-- public copy or status changes, so counting a view passes through untouched.
