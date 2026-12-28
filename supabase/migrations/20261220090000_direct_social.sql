-- Posting straight to Facebook, Instagram and LinkedIn, and reading results back.

-- Where each piece ended up, so its results can be looked up. Written by the server only.
create table public.social_posts (
  content_item_id uuid primary key references public.content_items (id) on delete cascade,
  platform text not null check (platform in ('facebook', 'instagram', 'linkedin')),
  external_id text not null,
  posted_at timestamptz not null default now(),
  checked_at timestamptz,
  check_error text
);
create index social_posts_due_idx on public.social_posts (checked_at nulls first, posted_at);

alter table public.social_posts enable row level security;
create policy "social posts: read" on public.social_posts for select to authenticated using (true);
create policy "active accounts only" on public.social_posts
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
revoke insert, update, delete, truncate, references, trigger on public.social_posts from anon, authenticated;
grant select, insert, update, delete on public.social_posts to service_role;

-- The claim can be limited to the channels that have somewhere to go, so a piece for a channel
-- that is not connected keeps waiting instead of using up its attempts. Null means every channel.
drop function public.claim_due_content(integer, integer);
create function public.claim_due_content(max_items integer default 25, max_attempts integer default 5, only_channels text[] default null)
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
      and (only_channels is null or channel = any (only_channels))
    order by scheduled_for
    limit max_items
    for update skip locked
  )
  returning c.*;
$$;
revoke execute on function public.claim_due_content(integer, integer, text[]) from public, anon, authenticated;
grant execute on function public.claim_due_content(integer, integer, text[]) to service_role;
