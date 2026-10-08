-- Model registry, integrations and no-code agents

-- Models -------------------------------------------------------------------
-- Every model is reached through an OpenAI-compatible API. API keys are never
-- stored here: api_key_env names the server environment variable holding the key.
create table public.llm_models (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  model_id text not null,
  base_url text,
  api_key_env text not null default 'OPENAI_API_KEY' check (api_key_env ~ '^[A-Z0-9_]+_API_KEY$'),
  enabled boolean not null default true,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index llm_models_one_default on public.llm_models (is_default) where is_default;

alter table public.llm_models enable row level security;

create policy "models: read" on public.llm_models
  for select to authenticated using (true);
create policy "models: admin write" on public.llm_models
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

insert into public.llm_models (label, model_id, api_key_env, is_default)
values ('GPT-5 mini (OpenAI)', 'gpt-5-mini', 'OPENAI_API_KEY', true);

-- Integrations -------------------------------------------------------------
-- config holds credentials, so only admins (and the server's service role) can read it.
create table public.integration_connections (
  id text primary key,
  config jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.integration_connections enable row level security;

create policy "integrations: admin all" on public.integration_connections
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Lets advisors see which integrations are connected without exposing credentials.
create function public.connected_integrations()
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select id from public.integration_connections where enabled;
$$;

revoke execute on function public.connected_integrations() from public, anon;
grant execute on function public.connected_integrations() to authenticated;

-- Agents -------------------------------------------------------------------
create table public.agents (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  emoji text not null default '🤖',
  color text not null default 'navy',
  instructions text not null,
  model_id uuid references public.llm_models (id) on delete set null,
  tools text[] not null default '{}',
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.agents enable row level security;

create policy "agents: read" on public.agents
  for select to authenticated using (true);
create policy "agents: create own" on public.agents
  for insert to authenticated with check (created_by = auth.uid());
create policy "agents: owner or admin update" on public.agents
  for update to authenticated
  using (created_by = auth.uid() or public.is_admin())
  with check (created_by = auth.uid() or public.is_admin());
create policy "agents: owner or admin delete" on public.agents
  for delete to authenticated
  using (created_by = auth.uid() or public.is_admin());
