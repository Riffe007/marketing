-- One admin can be the supreme admin: no other admin can change their role or switch their
-- account off. Set only by the server (no screen or signed-in person can grant it):
--   update public.profiles set supreme = true where email = '...';
alter table public.profiles add column supreme boolean not null default false;
alter table public.profiles add constraint profiles_supreme_is_active_admin check (not supreme or (role = 'admin' and active));
create unique index profiles_one_supreme on public.profiles (supreme) where supreme;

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
  if target is distinct from auth.uid() and exists (select 1 from public.profiles where id = target and supreme) then
    raise exception 'Only the supreme admin can change their own account.' using errcode = '42501';
  end if;
  if not (new_role = 'admin' and new_active) and not exists (
    select 1 from public.profiles where role = 'admin' and active and id <> target
  ) then
    raise exception 'This is the only active admin. Make someone else an admin first.' using errcode = 'P0001';
  end if;

  -- A supreme admin who steps down gives up the protection too.
  update public.profiles
  set role = new_role,
      active = new_active,
      supreme = supreme and new_role = 'admin' and new_active,
      deactivated_at = case when new_active then null else coalesce(deactivated_at, now()) end
  where id = target;
end;
$$;
