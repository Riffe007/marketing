-- Agent runs paused while an advisor reviews an action that acts for real.
-- A row is deleted the moment it is answered, so an approval can only be used once.
create table public.agent_pending_runs (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  conversation jsonb not null,
  pending jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.agent_pending_runs enable row level security;

create policy "pending runs: owner all" on public.agent_pending_runs
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
