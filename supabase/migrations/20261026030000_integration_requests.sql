-- Anyone can ask for an app (MCP) or API to be connected, with no code. A request does nothing
-- until an approver approves it. Admins can still connect, switch off and remove directly.

alter table public.mcp_servers
  add column status text not null default 'approved' check (status in ('pending', 'approved', 'declined')),
  add column requested_by uuid default auth.uid() references public.profiles (id) on delete set null,
  add column reviewed_by uuid references public.profiles (id) on delete set null,
  add column reviewed_at timestamptz,
  add column review_note text;

alter table public.custom_apis
  add column status text not null default 'approved' check (status in ('pending', 'approved', 'declined')),
  add column requested_by uuid default auth.uid() references public.profiles (id) on delete set null,
  add column reviewed_by uuid references public.profiles (id) on delete set null,
  add column reviewed_at timestamptz,
  add column review_note text;

-- Connections that already exist were added by an admin and stay approved; new ones start as requests.
alter table public.mcp_servers alter column status set default 'pending';
alter table public.custom_apis alter column status set default 'pending';

-- Requesters create and change their own requests until they are approved, and can withdraw them.
-- They can never approve: every row they write is a pending request.
create policy "mcp servers: request" on public.mcp_servers
  for insert to authenticated
  with check (requested_by = auth.uid() and status = 'pending' and reviewed_by is null);
create policy "mcp servers: change own request" on public.mcp_servers
  for update to authenticated
  using (requested_by = auth.uid() and status in ('pending', 'declined'))
  with check (requested_by = auth.uid() and status = 'pending' and reviewed_by is null);
create policy "mcp servers: withdraw own request" on public.mcp_servers
  for delete to authenticated
  using (requested_by = auth.uid() and status in ('pending', 'declined'));

create policy "custom apis: request" on public.custom_apis
  for insert to authenticated
  with check (requested_by = auth.uid() and status = 'pending' and reviewed_by is null);
create policy "custom apis: change own request" on public.custom_apis
  for update to authenticated
  using (requested_by = auth.uid() and status in ('pending', 'declined'))
  with check (requested_by = auth.uid() and status = 'pending' and reviewed_by is null);
create policy "custom apis: withdraw own request" on public.custom_apis
  for delete to authenticated
  using (requested_by = auth.uid() and status in ('pending', 'declined'));

create policy "custom api actions: own request" on public.custom_api_actions
  for all to authenticated
  using (exists (
    select 1 from public.custom_apis a
    where a.id = api_id and a.requested_by = auth.uid() and a.status in ('pending', 'declined')
  ))
  with check (exists (
    select 1 from public.custom_apis a
    where a.id = api_id and a.requested_by = auth.uid() and a.status in ('pending', 'declined')
  ));

-- The only way to approve or decline a request. Approvers only, and nobody decides their own
-- request while someone else could.
create function public.review_integration(kind text, target uuid, decision text, note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  requester uuid;
begin
  if not public.can_approve() then
    raise exception 'Only an approver can decide on a connection request.' using errcode = '42501';
  end if;
  if decision not in ('approved', 'declined') then
    raise exception 'Unknown decision.';
  end if;

  if kind = 'mcp' then
    select requested_by into requester from public.mcp_servers where id = target and status = 'pending' for update;
  elsif kind = 'api' then
    select requested_by into requester from public.custom_apis where id = target and status = 'pending' for update;
  else
    raise exception 'Unknown kind of connection.';
  end if;
  if not found then
    raise exception 'This request was already decided or withdrawn.' using errcode = 'P0001';
  end if;
  if requester = auth.uid() and public.other_approver_exists() then
    raise exception 'Someone else must decide on your own request.' using errcode = '42501';
  end if;

  if kind = 'mcp' then
    update public.mcp_servers
    set status = decision, enabled = (decision = 'approved'), reviewed_by = auth.uid(), reviewed_at = now(),
        review_note = nullif(trim(note), '')
    where id = target;
  else
    update public.custom_apis
    set status = decision, enabled = (decision = 'approved'), reviewed_by = auth.uid(), reviewed_at = now(),
        review_note = nullif(trim(note), '')
    where id = target;
  end if;
end;
$$;

revoke execute on function public.review_integration(text, uuid, text, text) from public, anon;
grant execute on function public.review_integration(text, uuid, text, text) to authenticated;
