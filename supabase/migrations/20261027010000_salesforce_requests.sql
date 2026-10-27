-- Built-in integrations that anyone may request, like apps and APIs: Salesforce for now. Email
-- (Resend) and webhooks stay admin-only, since they send as SAVI and publish. A request does
-- nothing until an approver approves it.

alter table public.integration_connections
  add column status text not null default 'approved' check (status in ('pending', 'approved', 'declined')),
  add column requested_by uuid references public.profiles (id) on delete set null,
  add column reviewed_by uuid references public.profiles (id) on delete set null,
  add column reviewed_at timestamptz,
  add column review_note text;

-- Connections that already exist were made by an admin and stay approved; new ones start as requests.
alter table public.integration_connections alter column status set default 'pending';
alter table public.integration_connections alter column requested_by set default auth.uid();

-- Mirrors `requestable` in src/lib/integrations.
create function public.integration_requestable(integration text)
returns boolean
language sql
immutable
as $$
  select integration in ('salesforce');
$$;

-- Settings rows hold no credentials (those are in Vault), so approvers may read them to decide.
create policy "integrations: approvers and requesters read" on public.integration_connections
  for select to authenticated
  using (public.can_approve() or requested_by = auth.uid());
create policy "integrations: request" on public.integration_connections
  for insert to authenticated
  with check (
    public.integration_requestable(id) and requested_by = auth.uid()
    and status = 'pending' and not enabled and reviewed_by is null
  );
create policy "integrations: change own request" on public.integration_connections
  for update to authenticated
  using (requested_by = auth.uid() and status in ('pending', 'declined'))
  with check (
    public.integration_requestable(id) and requested_by = auth.uid()
    and status = 'pending' and not enabled and reviewed_by is null
  );
create policy "integrations: withdraw own request" on public.integration_connections
  for delete to authenticated
  using (requested_by = auth.uid() and status in ('pending', 'declined'));

-- Only approved connections count as connected, so a request's tools never run.
create or replace function public.connected_integrations()
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select id from public.integration_connections where enabled and status = 'approved';
$$;

-- The only way to approve or decline a request, with the same rules as for apps and APIs.
create function public.review_builtin_integration(target text, decision text, note text default null)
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
  select requested_by into requester from public.integration_connections
  where id = target and status = 'pending' for update;
  if not found then
    raise exception 'This request was already decided or withdrawn.' using errcode = 'P0001';
  end if;
  if requester = auth.uid() and public.other_approver_exists() then
    raise exception 'Someone else must decide on your own request.' using errcode = '42501';
  end if;
  update public.integration_connections
  set status = decision, enabled = (decision = 'approved'), reviewed_by = auth.uid(), reviewed_at = now(),
      review_note = nullif(trim(note), ''), updated_at = now()
  where id = target;
end;
$$;

revoke execute on function public.review_builtin_integration(text, text, text) from public, anon;
grant execute on function public.review_builtin_integration(text, text, text) to authenticated;
