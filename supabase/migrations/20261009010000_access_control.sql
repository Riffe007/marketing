-- Access control: invite-only sign-up, a manager role, deactivation, and no
-- approving your own work.

-- Roles ---------------------------------------------------------------------------
-- advisor < manager < admin. Managers approve content and see the team's work;
-- admins also manage people, models, integrations and automations.
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('advisor', 'manager', 'admin')),
  add column active boolean not null default true,
  add column deactivated_at timestamptz;

-- Invitations ------------------------------------------------------------------------
create table public.invitations (
  email text primary key check (email = lower(email)),
  role text not null default 'advisor' check (role in ('advisor', 'manager', 'admin')),
  invited_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);

alter table public.invitations enable row level security;

create policy "invitations: admin all" on public.invitations
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Sign-up is refused, by the database itself, for anyone who has not been
-- invited. The very first account (when the hub is empty) becomes the admin.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  invite public.invitations;
  assigned text;
begin
  if not exists (select 1 from public.profiles) then
    assigned := 'admin';
  else
    select * into invite from public.invitations where email = lower(new.email);
    if not found then
      raise exception 'not_invited: % has not been invited to the hub.', new.email using errcode = 'P0001';
    end if;
    assigned := invite.role;
    update public.invitations set accepted_at = now() where email = invite.email;
  end if;

  insert into public.profiles (id, email, full_name, role)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name', assigned);
  return new;
end;
$$;

-- Active accounts only -----------------------------------------------------------------
create function public.is_active()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select active from public.profiles where id = auth.uid()), false);
$$;

-- A deactivated person keeps their history but can no longer read or change
-- anything. This adds a blanket rule on top of every table's own rules, so it
-- takes effect immediately, even for someone still holding a valid session.
-- A table added in a later migration must be given the same policy.
do $$
declare
  t record;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public' and rowsecurity
  loop
    execute format(
      'create policy "active accounts only" on public.%I as restrictive for all to authenticated using (public.is_active()) with check (public.is_active())',
      t.tablename
    );
  end loop;
end;
$$;

-- Approvers -----------------------------------------------------------------------------
create or replace function public.can_approve()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and active and role in ('manager', 'admin')
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and active and role = 'admin'
  );
$$;

-- Whether someone else could approve instead. While there is only one approver
-- in the whole hub, they may approve their own work; as soon as there is a
-- second, nobody can.
create function public.other_approver_exists()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where active and role in ('manager', 'admin') and id is distinct from auth.uid()
  );
$$;

-- Managers see the whole team's content, as admins already did.
drop policy "content: admin read" on public.content_items;
create policy "content: approver read" on public.content_items
  for select to authenticated using (public.can_approve());

create or replace function public.guard_content_approval()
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
    if auth.uid() is not null then
      if not public.can_approve() then
        raise exception 'Only an approver can approve content.' using errcode = '42501';
      end if;
      if new.user_id = auth.uid() and public.other_approver_exists() then
        raise exception 'You cannot approve your own content. Another approver needs to sign it off.' using errcode = '42501';
      end if;
    end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif not is_cleared then
    new.approved_by := null;
    new.approved_at := null;
  else
    -- Keep the recorded approver, unless that account no longer exists.
    if exists (select 1 from public.profiles where id = old.approved_by) then
      new.approved_by := old.approved_by;
    else
      new.approved_by := null;
    end if;
    new.approved_at := old.approved_at;
  end if;

  if new.status = 'in_review' and old.status <> 'in_review' then
    new.submitted_at := now();
  end if;
  return new;
end;
$$;

create or replace function public.guard_site_publishing()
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
    if auth.uid() is not null then
      if not public.can_approve() then
        raise exception 'Only an approver can publish a website.' using errcode = '42501';
      end if;
      -- Taking a page down is always allowed; putting your own page up is not.
      if new.published_html is not null and old.owner_id = auth.uid() and public.other_approver_exists() then
        raise exception 'You cannot publish your own page. Another approver needs to sign it off.' using errcode = '42501';
      end if;
    end if;
    new.published_at := now();
    new.published_by := auth.uid();
  end if;
  return new;
end;
$$;

-- Changing people -------------------------------------------------------------------------
-- The only way to change someone's role or switch their account on or off.
-- Admins only, and the hub can never be left without an active admin.
create function public.admin_update_user(target uuid, new_role text, new_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change people.' using errcode = '42501';
  end if;
  if new_role not in ('advisor', 'manager', 'admin') then
    raise exception 'Unknown role.';
  end if;
  if not (new_role = 'admin' and new_active) and not exists (
    select 1 from public.profiles where role = 'admin' and active and id <> target
  ) then
    raise exception 'This is the only active admin. Make someone else an admin first.' using errcode = 'P0001';
  end if;

  update public.profiles
  set role = new_role,
      active = new_active,
      deactivated_at = case when new_active then null else coalesce(deactivated_at, now()) end
  where id = target;
end;
$$;

revoke execute on function public.admin_update_user(uuid, text, boolean) from public, anon;
grant execute on function public.admin_update_user(uuid, text, boolean) to authenticated;
