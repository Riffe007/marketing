-- Campaign totals from Salesforce for Insights. Totals only: no names, emails or other details of
-- people are ever copied here.

create table public.salesforce_campaigns (
  id text primary key,
  name text not null,
  type text,
  status text,
  is_active boolean,
  start_date date,
  end_date date,
  sent numeric not null default 0,
  people integer not null default 0,
  responses integer not null default 0,
  opportunities integer not null default 0,
  won integer not null default 0,
  amount_won numeric not null default 0,
  budget numeric,
  cost numeric,
  synced_at timestamptz not null default now(),
  -- The hub campaign it belongs to: matched by name, unless a person chose (then it is left alone).
  campaign_id uuid references public.campaigns (id) on delete set null,
  link_manual boolean not null default false
);
create index salesforce_campaigns_campaign_idx on public.salesforce_campaigns (campaign_id);

-- One row: when the totals were last brought in, and new leads by source over 90 days.
create table public.salesforce_sync (
  id boolean primary key default true check (id),
  attempted_at timestamptz,
  synced_at timestamptz,
  error text,
  lead_sources jsonb not null default '[]'
);

alter table public.salesforce_campaigns enable row level security;
alter table public.salesforce_sync enable row level security;

-- Fundraising totals are for managers, the board and admins.
create policy "salesforce campaigns: leaders read" on public.salesforce_campaigns
  for select to authenticated using (public.can_approve());
create policy "salesforce campaigns: leaders link" on public.salesforce_campaigns
  for update to authenticated using (public.can_approve()) with check (public.can_approve());
create policy "salesforce sync: leaders read" on public.salesforce_sync
  for select to authenticated using (public.can_approve());
create policy "active accounts only" on public.salesforce_campaigns
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
create policy "active accounts only" on public.salesforce_sync
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());

revoke all on public.salesforce_campaigns, public.salesforce_sync from anon, authenticated;
grant select on public.salesforce_campaigns, public.salesforce_sync to authenticated;
grant update (campaign_id, link_manual) on public.salesforce_campaigns to authenticated;
grant select, insert, update, delete on public.salesforce_campaigns, public.salesforce_sync to service_role;

-- A short lock for work that must not run twice at once. Salesforce's refresh tokens work once,
-- and using one twice ends the sign-in. Server only.
create table public.hub_locks (name text primary key, until timestamptz not null);
alter table public.hub_locks enable row level security;
revoke all on public.hub_locks from anon, authenticated;
grant select, insert, update, delete on public.hub_locks to service_role;

create function public.take_hub_lock(lock_name text, seconds integer)
returns boolean
language sql
security definer
set search_path = public
as $$
  with taken as (
    insert into public.hub_locks (name, until) values (lock_name, now() + make_interval(secs => seconds))
    on conflict (name) do update set until = excluded.until where hub_locks.until < now()
    returning 1
  )
  select exists (select 1 from taken);
$$;
revoke execute on function public.take_hub_lock(text, integer) from public, anon, authenticated;
grant execute on function public.take_hub_lock(text, integer) to service_role;
