-- Board of Directors role: the same oversight and approval as a manager, under its own name.
-- advisor < manager < board < admin.

alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('advisor', 'manager', 'board', 'admin'));

alter table public.invitations drop constraint invitations_role_check;
alter table public.invitations
  add constraint invitations_role_check check (role in ('advisor', 'manager', 'board', 'admin'));

create or replace function public.can_approve()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and active and role in ('manager', 'board', 'admin')
  );
$$;

create or replace function public.other_approver_exists()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where active and role in ('manager', 'board', 'admin') and id is distinct from auth.uid()
  );
$$;

create or replace function public.admin_update_user(target uuid, new_role text, new_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change people.' using errcode = '42501';
  end if;
  if new_role not in ('advisor', 'manager', 'board', 'admin') then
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

-- Approvers see the whole team's work, so they need to see who wrote it.
drop policy "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or approver" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.can_approve());
