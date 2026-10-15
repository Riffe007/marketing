-- Launch hardening: every account needs an invitation, and deactivated
-- accounts lose access to stored files as well as tables.

-- Sign-up now requires an invitation even on an empty hub, so nobody can claim
-- the first admin account by finding the address first. The first admin is
-- invited directly in the database (see docs/DEPLOYMENT.md).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  invite public.invitations;
begin
  select * into invite from public.invitations where email = lower(new.email);
  if not found then
    raise exception 'not_invited: % has not been invited to the hub.', new.email using errcode = 'P0001';
  end if;
  update public.invitations set accepted_at = now() where email = invite.email;

  insert into public.profiles (id, email, full_name, role)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name', invite.role);
  return new;
end;
$$;

-- The "active accounts only" rule, for the media and site-assets file buckets.
create policy "files: active accounts only" on storage.objects
  as restrictive for all to authenticated
  using (public.is_active()) with check (public.is_active());
