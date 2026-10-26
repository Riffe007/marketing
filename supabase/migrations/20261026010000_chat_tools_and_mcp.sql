-- Chat with tools, images on drafts, and apps connected over MCP.

-- The chat pauses for approval the same way agents do; its held runs belong to no agent.
alter table public.agent_pending_runs alter column agent_id drop not null;

-- A draft can carry the image made for it.
alter table public.content_items
  add column media_id uuid references public.media_items (id) on delete set null;

-- Only the content's author can attach an image, and only one of their own: attaching one is what
-- lets reviewers see it (below), so it must not be a way to reach someone else's images.
create function public.check_content_media()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.media_id is not null
     and new.media_id is distinct from (case when tg_op = 'UPDATE' then old.media_id end)
     and not exists (
       select 1 from public.media_items m
       where m.id = new.media_id and m.user_id = new.user_id and m.kind = 'image'
     ) then
    raise exception 'The image must be one of the author''s own images.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger content_media_owner
  before insert or update of media_id on public.content_items
  for each row execute function public.check_content_media();

-- Approvers review drafts with their images, so they can see images attached to content they can see.
create policy "media: read when attached to visible content" on public.media_items
  for select to authenticated
  using (exists (select 1 from public.content_items c where c.media_id = media_items.id));

-- Apps connected over MCP (Model Context Protocol). Their tools become available to the chat
-- and to agents. The key is kept in encrypted storage under "mcp:<id>", never in this table.
create table public.mcp_servers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 60),
  description text,
  url text not null check (url ~ '^https://'),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.mcp_servers enable row level security;

create policy "mcp servers: read" on public.mcp_servers
  for select to authenticated using (true);
create policy "mcp servers: admin write" on public.mcp_servers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "active accounts only" on public.mcp_servers
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
