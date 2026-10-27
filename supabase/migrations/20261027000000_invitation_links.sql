-- Each invitation carries a private link. Sign-up needs the token from that link, so only the
-- person who received the invitation can claim the account, without relying on a confirmation
-- email. Only a SHA-256 hash of the token is stored; links expire after 14 days.

alter table public.invitations
  add column token_hash text,
  add column sent_at timestamptz;

-- Invitations made before this have no link that anyone received; giving them an unknowable
-- hash means they are sent again (with a new link) before they can be used.
update public.invitations
set token_hash = encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex')
where accepted_at is null;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  invite public.invitations;
  token text := new.raw_user_meta_data ->> 'invite_token';
begin
  select * into invite from public.invitations where email = lower(new.email);
  if not found then
    raise exception 'not_invited: % has not been invited to the hub.', new.email using errcode = 'P0001';
  end if;
  -- Invitations made in the app have a link; only one made directly in the database
  -- (the first admin, see docs/DEPLOYMENT.md) has none.
  if invite.token_hash is not null and (
    token is null
    or encode(sha256(convert_to(token, 'UTF8')), 'hex') <> invite.token_hash
    or invite.sent_at is null
    or invite.sent_at < now() - interval '14 days'
  ) then
    raise exception 'invalid_invite: the invitation link for % is not valid or has expired.', new.email using errcode = 'P0001';
  end if;
  update public.invitations set accepted_at = now(), token_hash = null where email = invite.email;

  insert into public.profiles (id, email, full_name, role)
  values (new.id, new.email, nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), invite.role);
  return new;
end;
$$;
