-- Mailing lists, and sending approved emails and newsletters to them. A list is either kept in the
-- hub and sent through Resend, or is an audience in SAVI's Mailchimp account, where the people stay.

-- People and lists ------------------------------------------------------------------------------

create table public.mailing_lists (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  description text check (length(description) <= 500),
  provider text not null default 'hub' check (provider in ('hub', 'mailchimp')),
  -- The Mailchimp audience, and how many people it had when last looked up.
  external_id text,
  external_count integer not null default 0,
  check ((provider = 'hub') = (external_id is null)),
  unique (provider, external_id),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index mailing_lists_name_idx on public.mailing_lists (provider, lower(trim(name))) where provider = 'hub';

-- One row per address, whatever lists it is on, so one unsubscribe stops every newsletter.
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  email text not null unique
    check (email = lower(trim(email)) and length(email) <= 254 and email ~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$'),
  first_name text check (length(first_name) <= 100),
  last_name text check (length(last_name) <= 100),
  status text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed', 'bounced', 'complained')),
  status_at timestamptz not null default now(),
  -- In this person's unsubscribe link.
  token uuid not null unique default gen_random_uuid(),
  -- How they agreed to hear from SAVI, as stated by whoever added them.
  consent text not null check (length(trim(consent)) between 3 and 300),
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.mailing_list_members (
  list_id uuid not null references public.mailing_lists (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (list_id, contact_id)
);
create index mailing_list_members_contact_idx on public.mailing_list_members (contact_id);

-- Sending ---------------------------------------------------------------------------------------

alter table public.content_items
  add column list_id uuid references public.mailing_lists (id) on delete set null,
  add column send_started_at timestamptz,
  add constraint content_items_list_channel_check check (list_id is null or channel in ('email', 'newsletter'));
create index content_items_list_idx on public.content_items (list_id) where list_id is not null;

create table public.newsletter_batches (
  content_item_id uuid not null references public.content_items (id) on delete cascade,
  number integer not null,
  state text not null default 'waiting' check (state in ('waiting', 'sent', 'failed')),
  attempts integer not null default 0,
  claimed_at timestamptz,
  -- Part of the key that stops a repeat being sent twice; goes up only after a clear refusal.
  generation integer not null default 1,
  -- Set just before asking for the batch to be sent, and cleared after a clear refusal. While it
  -- is set the batch may already have gone out.
  asked_at timestamptz,
  error text,
  primary key (content_item_id, number)
);

create table public.newsletter_recipients (
  id uuid primary key default gen_random_uuid(),
  content_item_id uuid not null,
  batch integer not null,
  contact_id uuid references public.contacts (id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'sent', 'skipped', 'failed')),
  delivered_at timestamptz,
  opened_at timestamptz,
  clicked_at timestamptz,
  bounced_at timestamptz,
  complained_at timestamptz,
  unsubscribed_at timestamptz,
  foreign key (content_item_id, batch) references public.newsletter_batches (content_item_id, number) on delete cascade,
  unique (content_item_id, contact_id)
);
create index newsletter_recipients_batch_idx on public.newsletter_recipients (content_item_id, batch);
create index newsletter_recipients_contact_idx on public.newsletter_recipients (contact_id);

-- Who may see and change what -------------------------------------------------------------------

alter table public.mailing_lists enable row level security;
alter table public.contacts enable row level security;
alter table public.mailing_list_members enable row level security;
alter table public.newsletter_batches enable row level security;
alter table public.newsletter_recipients enable row level security;

revoke all on public.mailing_lists, public.contacts, public.mailing_list_members, public.newsletter_batches, public.newsletter_recipients
  from anon, authenticated;
grant select, insert, update, delete on public.mailing_lists, public.contacts, public.mailing_list_members, public.newsletter_batches, public.newsletter_recipients
  to service_role;

-- Everyone can choose a list; only approvers see or change who is on one.
grant select, insert (name, description), delete on public.mailing_lists to authenticated;
grant update (name, description) on public.mailing_lists to authenticated;
-- Not the token: with it, anyone could unsubscribe that person.
grant select (id, email, first_name, last_name, status, status_at, consent, added_by, created_at), delete on public.contacts to authenticated;
grant select, delete on public.mailing_list_members to authenticated;

create policy "lists: read" on public.mailing_lists for select to authenticated using (true);
create policy "lists: approvers add" on public.mailing_lists for insert to authenticated with check (public.can_approve() and created_by = auth.uid());
create policy "lists: approvers change" on public.mailing_lists for update to authenticated using (public.can_approve()) with check (public.can_approve());
create policy "lists: approvers delete" on public.mailing_lists for delete to authenticated using (public.can_approve());
create policy "contacts: approvers read" on public.contacts for select to authenticated using (public.can_approve());
-- Someone who opted out stays on record, so they can never be added back by accident.
create policy "contacts: approvers delete" on public.contacts for delete to authenticated using (public.can_approve() and status = 'subscribed');
create policy "members: approvers read" on public.mailing_list_members for select to authenticated using (public.can_approve());
create policy "members: approvers remove" on public.mailing_list_members for delete to authenticated using (public.can_approve());

create policy "active accounts only" on public.mailing_lists as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
create policy "active accounts only" on public.contacts as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
create policy "active accounts only" on public.mailing_list_members as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());

-- How many people each list reaches. Numbers only, so everyone may see them.
create function public.mailing_list_counts()
returns table (list_id uuid, subscribed bigint, total bigint)
language sql stable security definer set search_path = public
as $$
  select m.list_id, count(*) filter (where c.status = 'subscribed'), count(*)
  from public.mailing_list_members m join public.contacts c on c.id = m.contact_id
  where public.is_active()
  group by m.list_id
  union all
  select id, external_count, external_count from public.mailing_lists where provider = 'mailchimp' and public.is_active();
$$;

-- Adds people to a list. Someone already known keeps their status: an import never signs a
-- person who opted out back up.
create function public.add_contacts(target_list uuid, people jsonb, how text)
returns table (added integer, already integer, opted_out integer)
language plpgsql security definer set search_path = public
as $$
declare
  ids uuid[];
begin
  if not (public.is_active() and public.can_approve()) then
    raise exception 'Only an approver can add people to a list.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.mailing_lists where id = target_list and provider = 'hub') then
    raise exception 'Add people to this list in Mailchimp.' using errcode = '22023';
  end if;
  if jsonb_array_length(people) > 5000 then
    raise exception 'Add at most 5,000 people at a time.' using errcode = '22023';
  end if;

  with given as (
    select distinct on (lower(trim(p ->> 'email'))) lower(trim(p ->> 'email')) as email,
      nullif(left(trim(p ->> 'first_name'), 100), '') as first_name, nullif(left(trim(p ->> 'last_name'), 100), '') as last_name
    from jsonb_array_elements(people) p
    order by lower(trim(p ->> 'email'))
  ), saved as (
    insert into public.contacts as c (email, first_name, last_name, consent, added_by)
    select g.email, g.first_name, g.last_name, trim(how), auth.uid() from given g
    on conflict (email) do update
      set first_name = coalesce(excluded.first_name, c.first_name), last_name = coalesce(excluded.last_name, c.last_name)
    returning c.id
  )
  select array_agg(id) into ids from saved;

  opted_out := (select count(*) from public.contacts where id = any (ids) and status <> 'subscribed');
  with joined as (
    insert into public.mailing_list_members (list_id, contact_id)
    select target_list, id from public.contacts where id = any (ids) and status = 'subscribed'
    on conflict do nothing
    returning 1
  )
  select count(*) into added from joined;
  already := coalesce(cardinality(ids), 0) - added - opted_out;
  return next;
end;
$$;

-- Approvers can opt someone out who asks by phone or in person. Only an admin can sign someone
-- back up, when that person asks; an address that bounced or complained stays off.
create function public.set_contact_status(target uuid, wanted text)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if not (public.is_active() and public.can_approve()) then
    raise exception 'Only an approver can do that.' using errcode = '42501';
  end if;
  if wanted = 'unsubscribed' then
    update public.contacts set status = 'unsubscribed', status_at = now() where id = target and status = 'subscribed';
  elsif wanted = 'subscribed' then
    if not public.is_admin() then
      raise exception 'Only an admin can sign someone back up.' using errcode = '42501';
    end if;
    update public.contacts set status = 'subscribed', status_at = now() where id = target and status = 'unsubscribed';
  else
    raise exception 'Unknown status.' using errcode = '22023';
  end if;
  return found;
end;
$$;

-- How far a newsletter has got. Numbers only.
create function public.newsletter_progress(item uuid)
returns table (recipients bigint, waiting bigint, sent bigint, skipped bigint, failed bigint, bounced bigint, opened bigint, clicked bigint, unsubscribed bigint)
language sql stable security definer set search_path = public
as $$
  select count(*), count(*) filter (where state = 'waiting'), count(*) filter (where state = 'sent'),
    count(*) filter (where state = 'skipped'), count(*) filter (where state = 'failed'),
    count(bounced_at), count(opened_at), count(clicked_at), count(unsubscribed_at)
  from public.newsletter_recipients
  where content_item_id = item and (auth.role() = 'service_role' or public.is_active());
$$;

revoke execute on function public.mailing_list_counts(), public.add_contacts(uuid, jsonb, text), public.set_contact_status(uuid, text), public.newsletter_progress(uuid)
  from public, anon;
grant execute on function public.mailing_list_counts(), public.add_contacts(uuid, jsonb, text), public.set_contact_status(uuid, text) to authenticated;
grant execute on function public.newsletter_progress(uuid) to authenticated, service_role;

-- For the server only -----------------------------------------------------------------------------

-- Fixes who receives an approved newsletter that is due, in batches of 100. Does nothing the second time.
create function public.start_newsletter(item uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  list uuid;
begin
  update public.content_items set send_started_at = now()
  where id = item and status = 'approved' and approved_at is not null
    and list_id in (select id from public.mailing_lists where provider = 'hub')
    and scheduled_for <= now() and send_started_at is null
  returning list_id into list;
  if list is null then return false; end if;

  create temporary table if not exists newsletter_people (contact_id uuid, batch integer) on commit drop;
  truncate newsletter_people;
  insert into newsletter_people
  select c.id, ((row_number() over (order by c.created_at, c.id) - 1) / 100 + 1)::integer
  from public.mailing_list_members m join public.contacts c on c.id = m.contact_id
  where m.list_id = list and c.status = 'subscribed';

  insert into public.newsletter_batches (content_item_id, number) select distinct item, batch from newsletter_people;
  insert into public.newsletter_recipients (content_item_id, batch, contact_id) select item, batch, contact_id from newsletter_people;
  return true;
end;
$$;

-- The next batch to send. A batch that failed, or whose sender stopped, is offered again after ten minutes.
create function public.claim_newsletter_batch()
returns setof public.newsletter_batches
language sql security definer set search_path = public
as $$
  update public.newsletter_batches b
  set claimed_at = now(), attempts = b.attempts + 1
  where (b.content_item_id, b.number) = (
    select w.content_item_id, w.number
    from public.newsletter_batches w join public.content_items c on c.id = w.content_item_id
    where w.state = 'waiting' and (w.claimed_at is null or w.claimed_at < now() - interval '10 minutes')
      and c.status = 'approved' and c.list_id is not null and c.scheduled_for <= now() and c.publish_gave_up_at is null
    order by c.scheduled_for, w.content_item_id, w.number
    limit 1
    for update of w skip locked
  )
  returning b.*;
$$;

-- Approved newsletters that are due and go to a Mailchimp audience. Each is claimed like any other piece.
create function public.claim_mailchimp_newsletters(max_attempts integer default 5)
returns setof public.content_items
language sql security definer set search_path = public
as $$
  update public.content_items c
  set publish_claimed_at = now(), publish_attempts = c.publish_attempts + 1
  where c.id in (
    select p.id from public.content_items p join public.mailing_lists l on l.id = p.list_id
    where l.provider = 'mailchimp' and p.status = 'approved' and p.approved_at is not null and p.scheduled_for <= now()
      and p.publish_gave_up_at is null and p.publish_attempts < max_attempts
      and (p.publish_claimed_at is null or p.publish_claimed_at < now() - interval '10 minutes')
    order by p.scheduled_for
    limit 10
    for update of p skip locked
  )
  returning c.*;
$$;
revoke execute on function public.claim_mailchimp_newsletters(integer) from public, anon, authenticated;
grant execute on function public.claim_mailchimp_newsletters(integer) to service_role;

-- Remembers which Mailchimp campaign a piece became, so a retry never makes or sends a second one.
alter table public.social_posts drop constraint social_posts_platform_check;
alter table public.social_posts add constraint social_posts_platform_check
  check (platform in ('facebook', 'instagram', 'linkedin', 'x', 'mailchimp'));

-- What happened to one email, as reported by the email service.
create function public.record_newsletter_event(recipient uuid, event text, happened timestamptz)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  person uuid;
begin
  update public.newsletter_recipients set
    delivered_at = case when event in ('delivered', 'opened', 'clicked') then coalesce(delivered_at, happened) else delivered_at end,
    -- A click means it was opened, even when the open itself was not seen.
    opened_at = case when event in ('opened', 'clicked') then coalesce(opened_at, happened) else opened_at end,
    clicked_at = case when event = 'clicked' then coalesce(clicked_at, happened) else clicked_at end,
    bounced_at = case when event = 'bounced' then coalesce(bounced_at, happened) else bounced_at end,
    complained_at = case when event = 'complained' then coalesce(complained_at, happened) else complained_at end
  where id = recipient
  returning contact_id into person;
  if event in ('bounced', 'complained') then
    update public.contacts set status = event, status_at = happened
    where id = person and (status = 'subscribed' or event = 'complained');
  end if;
end;
$$;

-- Opts out whoever holds this link. `recipient` says which newsletter they left from.
create function public.unsubscribe_contact(link uuid, recipient uuid default null)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  person uuid;
begin
  select id into person from public.contacts where token = link;
  if person is null then return false; end if;
  update public.contacts set status = 'unsubscribed', status_at = now() where id = person and status = 'subscribed';
  update public.newsletter_recipients set unsubscribed_at = coalesce(unsubscribed_at, now()) where id = recipient and contact_id = person;
  return true;
end;
$$;

-- People who opted out in Mailchimp, or whose address failed there, stay off the hub's lists too.
-- Only ever takes people off: someone already opted out here is left as they are.
create function public.import_opt_outs(emails text[], wanted text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  changed integer;
begin
  if wanted is null or wanted not in ('unsubscribed', 'bounced') then
    raise exception 'Unknown status.' using errcode = '22023';
  end if;
  insert into public.contacts as c (email, status, consent)
  select distinct lower(trim(e)), wanted, 'Opted out in Mailchimp' from unnest(emails) e
  where length(trim(e)) <= 254 and lower(trim(e)) ~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$'
  on conflict (email) do update set status = excluded.status, status_at = now() where c.status = 'subscribed';
  get diagnostics changed = row_count;
  return changed;
end;
$$;
revoke execute on function public.import_opt_outs(text[], text) from public, anon, authenticated;
grant execute on function public.import_opt_outs(text[], text) to service_role;

-- Newsletter totals into the results everyone sees. Numbers typed in by people are never lowered.
create function public.refresh_newsletter_metrics()
returns integer
language sql security definer set search_path = public
as $$
  with totals as (
    select r.content_item_id, count(*) filter (where r.state = 'sent' and r.bounced_at is null)::integer as delivered,
      count(r.opened_at)::integer as opens, count(r.clicked_at)::integer as clicks, count(r.unsubscribed_at)::integer as unsubscribes
    from public.newsletter_recipients r join public.content_items c on c.id = r.content_item_id
    where c.status = 'posted' and c.send_started_at > now() - interval '30 days'
    group by r.content_item_id
  ), saved as (
    insert into public.content_metrics as m (content_item_id, delivered, opens, clicks, unsubscribes, source, updated_at)
    select content_item_id, delivered, opens, clicks, unsubscribes, 'Newsletter', now() from totals
    on conflict (content_item_id) do update
      set delivered = excluded.delivered, opens = greatest(m.opens, excluded.opens), clicks = greatest(m.clicks, excluded.clicks),
        unsubscribes = greatest(m.unsubscribes, excluded.unsubscribes), source = excluded.source, updated_at = excluded.updated_at
      where (m.delivered, m.opens, m.clicks, m.unsubscribes)
        is distinct from (excluded.delivered, greatest(m.opens, excluded.opens), greatest(m.clicks, excluded.clicks), greatest(m.unsubscribes, excluded.unsubscribes))
    returning 1
  )
  select count(*)::integer from saved;
$$;

revoke execute on function public.start_newsletter(uuid), public.claim_newsletter_batch(), public.record_newsletter_event(uuid, text, timestamptz),
  public.unsubscribe_contact(uuid, uuid), public.refresh_newsletter_metrics() from public, anon, authenticated;
grant execute on function public.start_newsletter(uuid), public.claim_newsletter_batch(), public.record_newsletter_event(uuid, text, timestamptz),
  public.unsubscribe_contact(uuid, uuid), public.refresh_newsletter_metrics() to service_role;

-- Existing rules ----------------------------------------------------------------------------------

-- A piece with a mailing list is sent to that list, never handed to the posting automation as well.
create or replace function public.claim_due_content(max_items integer default 25, max_attempts integer default 5, only_channels text[] default null)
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
      and list_id is null
      and publish_gave_up_at is null
      and publish_attempts < max_attempts
      and (publish_claimed_at is null or publish_claimed_at < now() - interval '10 minutes')
      and (only_channels is null or channel = any (only_channels))
    order by scheduled_for
    limit max_items
    for update skip locked
  )
  returning c.*;
$$;

-- As before, plus: changing the mailing list needs a new approval, and nothing changes mid-send.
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
    new.send_started_at := null;
    return new;
  end if;

  -- Once a newsletter has started going out, everyone must get the same words. (Deleting its list
  -- still clears list_id.)
  if auth.uid() is not null then
    new.send_started_at := old.send_started_at;
  end if;
  if old.send_started_at is not null and (new.title is distinct from old.title or new.body is distinct from old.body
     or new.channel is distinct from old.channel or new.media_id is distinct from old.media_id
     or (new.list_id is distinct from old.list_id and new.list_id is not null)) then
    raise exception 'This has started going out, so it cannot be changed. Write a new piece instead.' using errcode = '42501';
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
    or new.campaign_id is distinct from old.campaign_id
    or new.list_id is distinct from old.list_id;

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
