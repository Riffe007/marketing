-- Readiness fixes before the beta:
--   * invitations cannot be reused, and only the first admin's can skip the private link;
--   * approvals cover what is actually sent (channel, image, campaign), approve exactly the
--     version the approver saw, and count whoever last changed a piece as one of its authors;
--   * the scheduler claims each piece before sending it, so it is never sent twice, and gives
--     up after a few failed attempts instead of retrying for ever;
--   * activity and AI-usage records are written by the server only;
--   * limits on uploaded files, and indexes for the approvals inbox and send history.

-- Invitations ---------------------------------------------------------------------------------

-- Only an invitation made directly in the database for the very first admin can be used without
-- a private link, and only while the hub has no active admin.
alter table public.invitations add column bootstrap boolean not null default false;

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
  -- An invitation works once. Someone whose account was removed needs a new one.
  if invite.accepted_at is not null then
    raise exception 'invalid_invite: the invitation for % has already been used.', new.email using errcode = 'P0001';
  end if;
  if invite.bootstrap then
    if exists (select 1 from public.profiles where role = 'admin' and active) then
      raise exception 'invalid_invite: the invitation for % is not valid.', new.email using errcode = 'P0001';
    end if;
  elsif invite.token_hash is null
     or token is null
     or encode(sha256(convert_to(token, 'UTF8')), 'hex') <> invite.token_hash
     or invite.sent_at is null
     or invite.sent_at < now() - interval '14 days' then
    raise exception 'invalid_invite: the invitation link for % is not valid or has expired.', new.email using errcode = 'P0001';
  end if;
  update public.invitations
  set accepted_at = now(), token_hash = null, bootstrap = false
  where email = invite.email;

  insert into public.profiles (id, email, full_name, role)
  values (new.id, new.email, nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), invite.role);
  return new;
end;
$$;

-- Content approval ----------------------------------------------------------------------------

alter table public.content_items
  -- Goes up by one each time what would be sent changes; approving names the revision seen.
  add column revision integer not null default 1,
  add column last_edited_by uuid references public.profiles (id) on delete set null,
  -- Scheduler bookkeeping.
  add column publish_attempts integer not null default 0,
  add column publish_claimed_at timestamptz,
  add column publish_gave_up_at timestamptz;

update public.content_items set last_edited_by = user_id;

create or replace function public.guard_content_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  was_cleared boolean;
  is_cleared boolean;
  changed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'in_review') then
      new.status := 'draft';
    end if;
    new.approved_by := null;
    new.approved_at := null;
    new.revision := 1;
    new.last_edited_by := coalesce(auth.uid(), new.user_id);
    new.publish_attempts := 0;
    new.publish_claimed_at := null;
    new.publish_gave_up_at := null;
    return new;
  end if;

  -- A piece's author never changes: otherwise an approver could hand their own piece to a
  -- colleague and approve it in the same request.
  if new.user_id is distinct from old.user_id and auth.uid() is not null then
    raise exception 'The author of a piece cannot be changed.' using errcode = '42501';
  end if;

  -- Anything that changes what would be sent, or where.
  changed := new.title is distinct from old.title
    or new.body is distinct from old.body
    or new.channel is distinct from old.channel
    or new.media_id is distinct from old.media_id
    or new.campaign_id is distinct from old.campaign_id;

  if changed then
    new.revision := old.revision + 1;
    new.last_edited_by := coalesce(auth.uid(), old.last_edited_by);
    new.updated_at := now();
  else
    new.revision := old.revision;
    new.last_edited_by := old.last_edited_by;
  end if;

  was_cleared := old.status in ('approved', 'posted');
  is_cleared := new.status in ('approved', 'posted');

  if old.status = 'approved' and changed then
    new.status := 'draft';
    new.approved_by := null;
    new.approved_at := null;
    new.review_note := 'Edited after approval, so it needs approving again.';
    new.publish_attempts := 0;
    new.publish_claimed_at := null;
    new.publish_gave_up_at := null;
    return new;
  end if;

  if is_cleared and not was_cleared then
    -- auth.uid() is null only for the server's own service role.
    if auth.uid() is not null then
      if not public.can_approve() then
        raise exception 'Only an approver can approve content.' using errcode = '42501';
      end if;
      if old.user_id = auth.uid() and public.other_approver_exists() then
        raise exception 'You cannot approve your own content. Another approver needs to sign it off.' using errcode = '42501';
      end if;
      if new.last_edited_by = auth.uid() and public.other_approver_exists() then
        raise exception 'You changed this piece, so another approver needs to sign it off.' using errcode = '42501';
      end if;
    end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
    new.publish_attempts := 0;
    new.publish_claimed_at := null;
    new.publish_gave_up_at := null;
  elsif not is_cleared then
    new.approved_by := null;
    new.approved_at := null;
    new.publish_claimed_at := null;
  else
    -- Keep the recorded approver, unless that account no longer exists.
    if exists (select 1 from public.profiles where id = old.approved_by) then
      new.approved_by := old.approved_by;
    else
      new.approved_by := null;
    end if;
    new.approved_at := old.approved_at;
  end if;

  -- Moving the time of an approved piece gives it a fresh set of attempts.
  if new.status = 'approved' and new.scheduled_for is distinct from old.scheduled_for then
    new.publish_attempts := 0;
    new.publish_gave_up_at := null;
  end if;

  if new.status = 'in_review' and old.status <> 'in_review' then
    new.submitted_at := now();
  end if;
  return new;
end;
$$;

-- The scheduler's claim: up to `max_items` approved pieces that are due, not already being sent
-- by another run (a claim older than ten minutes is treated as abandoned), and not given up on.
-- Each claimed piece counts one attempt. Server only.
create function public.claim_due_content(max_items integer default 25, max_attempts integer default 5)
returns setof public.content_items
language sql
security definer
set search_path = public
as $$
  update public.content_items c
  set publish_claimed_at = now(), publish_attempts = c.publish_attempts + 1
  where c.id in (
    select id from public.content_items
    where status = 'approved'
      and approved_at is not null
      and scheduled_for <= now()
      and publish_gave_up_at is null
      and publish_attempts < max_attempts
      and (publish_claimed_at is null or publish_claimed_at < now() - interval '10 minutes')
    order by scheduled_for
    limit max_items
    for update skip locked
  )
  returning c.*;
$$;

revoke execute on function public.claim_due_content(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_due_content(integer, integer) to service_role;

drop index if exists public.content_items_due_idx;
create index content_items_due_idx on public.content_items (scheduled_for)
  where status = 'approved' and publish_gave_up_at is null;
create index content_items_in_review_idx on public.content_items (submitted_at) where status = 'in_review';
create index publish_log_item_idx on public.publish_log (content_item_id, at desc);

-- Website publishing ------------------------------------------------------------------------

alter table public.sites
  add column revision integer not null default 1,
  add column last_edited_by uuid references public.profiles (id) on delete set null;

update public.sites set last_edited_by = owner_id;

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
    new.revision := 1;
    new.last_edited_by := coalesce(auth.uid(), new.owner_id);
    return new;
  end if;

  if new.owner_id is distinct from old.owner_id and auth.uid() is not null then
    raise exception 'The owner of a page cannot be changed.' using errcode = '42501';
  end if;

  if new.html is distinct from old.html then
    new.revision := old.revision + 1;
    new.last_edited_by := coalesce(auth.uid(), old.last_edited_by);
  else
    new.revision := old.revision;
    new.last_edited_by := old.last_edited_by;
  end if;

  if new.published_html is distinct from old.published_html
     or (new.status = 'published' and old.status <> 'published') then
    if auth.uid() is not null then
      if not public.can_approve() then
        raise exception 'Only an approver can publish a website.' using errcode = '42501';
      end if;
      -- Taking a page down is always allowed; putting up your own page, or one you changed, is not.
      if new.published_html is not null
         and (old.owner_id = auth.uid() or new.last_edited_by = auth.uid())
         and public.other_approver_exists() then
        raise exception 'You made or changed this page, so another approver needs to publish it.' using errcode = '42501';
      end if;
      -- What goes public must be the working copy exactly as it was reviewed.
      if new.published_html is not null and new.published_html is distinct from new.html then
        raise exception 'Only the current working copy can be published.' using errcode = '42501';
      end if;
    end if;
    new.published_at := now();
    new.published_by := auth.uid();
  end if;
  return new;
end;
$$;

-- Custom API actions ---------------------------------------------------------------------------

-- Only an admin may say that an action which can change data (anything but GET) runs without
-- the person's approval. The screens already enforce this; this makes the database agree.
create function public.guard_custom_api_action()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() and new.method <> 'GET' then
    new.side_effect := true;
  end if;
  return new;
end;
$$;

create trigger custom_api_actions_guard
  before insert or update on public.custom_api_actions
  for each row execute function public.guard_custom_api_action();

-- MCP apps ------------------------------------------------------------------------------------

-- Whether tools the app itself marks as read-only may run without asking. Off by default: an
-- app's own labels are not trusted unless an admin says so.
alter table public.mcp_servers add column trust_read_only_hints boolean not null default false;

-- Activity and AI usage -----------------------------------------------------------------------

-- Written by the server only, so nobody can add entries in their own name or leave theirs out.
drop policy if exists "audit: add own" on public.audit_log;
drop policy if exists "usage: add own" on public.ai_usage;
revoke insert on public.audit_log from authenticated, anon;
revoke insert on public.ai_usage from authenticated, anon;

-- (ai_usage_user_idx on (user_id, at) already serves the daily AI limit.)

-- Notifications --------------------------------------------------------------------------------

-- When the scheduler last emailed each kind of notice, so each item is mentioned once.
create table public.notification_marks (
  kind text primary key,
  sent_up_to timestamptz not null
);
alter table public.notification_marks enable row level security;
-- No policies: server only.

-- Files --------------------------------------------------------------------------------------

update storage.buckets
set file_size_limit = 200 * 1024 * 1024,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']
where id = 'media';

update storage.buckets
set file_size_limit = 50 * 1024 * 1024,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm']
where id = 'site-assets';
