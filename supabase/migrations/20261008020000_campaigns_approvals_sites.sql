-- Campaigns, the approval gate, and the website builder

-- Campaigns -------------------------------------------------------------------
-- Shared across the team: everyone can see them, the owner or an admin edits.
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  goal text,
  audience text,
  key_message text,
  channels text[] not null default '{}',
  start_date date,
  end_date date,
  status text not null default 'planning' check (status in ('planning', 'active', 'done')),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.campaigns enable row level security;

create policy "campaigns: read" on public.campaigns
  for select to authenticated using (true);
create policy "campaigns: create own" on public.campaigns
  for insert to authenticated with check (owner_id = auth.uid());
create policy "campaigns: owner or admin update" on public.campaigns
  for update to authenticated
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());
create policy "campaigns: owner or admin delete" on public.campaigns
  for delete to authenticated
  using (owner_id = auth.uid() or public.is_admin());

-- The approval gate --------------------------------------------------------------
-- Who may approve outgoing material. Admins for now; the manager role joins later.
create function public.can_approve()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin();
$$;

-- Content moves draft -> in_review -> approved -> posted. "Scheduled" is simply
-- approved content with a scheduled_for time.
alter table public.content_items drop constraint content_items_status_check;
update public.content_items set status = 'approved' where status in ('ready', 'scheduled');
alter table public.content_items
  add constraint content_items_status_check check (status in ('draft', 'in_review', 'approved', 'posted')),
  add column campaign_id uuid references public.campaigns (id) on delete set null,
  add column submitted_at timestamptz,
  add column approved_by uuid references public.profiles (id) on delete set null,
  add column approved_at timestamptz,
  add column review_note text,
  add column posted_at timestamptz,
  add column publish_result text;

create index content_items_campaign_idx on public.content_items (campaign_id);
create index content_items_due_idx on public.content_items (scheduled_for) where status = 'approved';

create policy "content: approver update" on public.content_items
  for update to authenticated
  using (public.can_approve()) with check (public.can_approve());
create policy "content: read campaign pieces" on public.content_items
  for select to authenticated using (campaign_id is not null);

-- Enforced in the database so no screen, agent or direct request can skip it:
--  * new content always starts as a draft (or in review);
--  * only an approver can move content to approved or posted;
--  * changing the words of approved content sends it back to draft.
create function public.guard_content_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  was_cleared boolean;
  is_cleared boolean;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'in_review') then
      new.status := 'draft';
    end if;
    new.approved_by := null;
    new.approved_at := null;
    return new;
  end if;

  was_cleared := old.status in ('approved', 'posted');
  is_cleared := new.status in ('approved', 'posted');

  if was_cleared and old.status = 'approved'
     and (new.title is distinct from old.title or new.body is distinct from old.body) then
    new.status := 'draft';
    new.approved_by := null;
    new.approved_at := null;
    new.review_note := 'Edited after approval, so it needs approving again.';
    return new;
  end if;

  if is_cleared and not was_cleared then
    -- auth.uid() is null only for the server's own service role.
    if auth.uid() is not null and not public.can_approve() then
      raise exception 'Only an approver can approve content.' using errcode = '42501';
    end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif not is_cleared then
    new.approved_by := null;
    new.approved_at := null;
  else
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;

  if new.status = 'in_review' and old.status <> 'in_review' then
    new.submitted_at := now();
  end if;
  return new;
end;
$$;

create trigger content_items_guard
  before insert or update on public.content_items
  for each row execute function public.guard_content_approval();

-- Websites ------------------------------------------------------------------------
-- html is the working copy; published_html is what the public sees, and only an
-- approver can change it.
create table public.sites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete set null,
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  brief text,
  html text not null default '',
  status text not null default 'draft' check (status in ('draft', 'in_review', 'published')),
  review_note text,
  published_html text,
  published_at timestamptz,
  published_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.sites enable row level security;

create policy "sites: read" on public.sites
  for select to authenticated using (true);
create policy "sites: create own" on public.sites
  for insert to authenticated with check (owner_id = auth.uid());
create policy "sites: owner or approver update" on public.sites
  for update to authenticated
  using (owner_id = auth.uid() or public.can_approve())
  with check (owner_id = auth.uid() or public.can_approve());
create policy "sites: owner or admin delete" on public.sites
  for delete to authenticated
  using (owner_id = auth.uid() or public.is_admin());

create function public.guard_site_publishing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'draft';
    new.published_html := null;
    new.published_at := null;
    new.published_by := null;
    return new;
  end if;

  if new.published_html is distinct from old.published_html
     or (new.status = 'published' and old.status <> 'published') then
    if auth.uid() is not null and not public.can_approve() then
      raise exception 'Only an approver can publish a website.' using errcode = '42501';
    end if;
    new.published_at := now();
    new.published_by := auth.uid();
  end if;
  return new;
end;
$$;

create trigger sites_guard
  before insert or update on public.sites
  for each row execute function public.guard_site_publishing();

-- Pictures and videos used on websites must be loadable by the public.
insert into storage.buckets (id, name, public)
values ('site-assets', 'site-assets', true)
on conflict (id) do nothing;

create policy "site assets: add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'site-assets' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "site assets: list own" on storage.objects
  for select to authenticated
  using (bucket_id = 'site-assets' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "site assets: remove own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'site-assets' and (storage.foldername(name))[1] = auth.uid()::text);
