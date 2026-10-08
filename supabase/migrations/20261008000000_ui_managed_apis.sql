-- Keys and API connections managed from the hub's screens instead of server settings.

-- Encrypted secrets ---------------------------------------------------------
-- Credentials live in Supabase Vault (encrypted at rest). Only the server's
-- service role can call these; no signed-in user can read a secret back.
create function public.hub_set_secret(secret_name text, secret_value text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  existing uuid;
begin
  select id into existing from vault.secrets where name = secret_name;
  if existing is null then
    perform vault.create_secret(secret_value, secret_name);
  else
    perform vault.update_secret(existing, secret_value);
  end if;
end;
$$;

create function public.hub_get_secret(secret_name text)
returns text
language sql
stable
security definer
set search_path = public, vault
as $$
  select decrypted_secret from vault.decrypted_secrets where name = secret_name;
$$;

create function public.hub_delete_secret(secret_name text)
returns void
language sql
security definer
set search_path = public, vault
as $$
  delete from vault.secrets where name = secret_name;
$$;

create function public.hub_secret_names(prefix text)
returns setof text
language sql
stable
security definer
set search_path = public, vault
as $$
  select name from vault.secrets where name like replace(prefix, '_', '\_') || '%';
$$;

revoke execute on function public.hub_set_secret(text, text) from public, anon, authenticated;
revoke execute on function public.hub_get_secret(text) from public, anon, authenticated;
revoke execute on function public.hub_delete_secret(text) from public, anon, authenticated;
revoke execute on function public.hub_secret_names(text) from public, anon, authenticated;
grant execute on function public.hub_set_secret(text, text) to service_role;
grant execute on function public.hub_get_secret(text) to service_role;
grant execute on function public.hub_delete_secret(text) to service_role;
grant execute on function public.hub_secret_names(text) to service_role;

-- AI providers ----------------------------------------------------------------
-- A provider is one account with an AI company; its key is the secret
-- "provider:<id>". key_env is an optional server-variable fallback.
create table public.llm_providers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  preset text not null default 'custom',
  base_url text,
  key_env text check (key_env is null or key_env ~ '^[A-Z0-9_]+_API_KEY$'),
  created_at timestamptz not null default now()
);

alter table public.llm_providers enable row level security;

create policy "providers: read" on public.llm_providers
  for select to authenticated using (true);
create policy "providers: admin write" on public.llm_providers
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

insert into public.llm_providers (name, preset, key_env) values ('OpenAI', 'openai', 'OPENAI_API_KEY');

alter table public.llm_models
  add column provider_id uuid references public.llm_providers (id) on delete cascade;
update public.llm_models set provider_id = (select id from public.llm_providers limit 1);
alter table public.llm_models
  alter column provider_id set not null,
  drop column api_key_env,
  drop column base_url;

-- Custom APIs -------------------------------------------------------------------
-- An API an admin connects from the screen. Its credential is the secret
-- "api:<id>"; each action becomes a tool agents can be given.
create table public.custom_apis (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  base_url text not null,
  auth_type text not null default 'none' check (auth_type in ('none', 'bearer', 'header', 'basic')),
  auth_header text,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.custom_api_actions (
  id uuid primary key default gen_random_uuid(),
  api_id uuid not null references public.custom_apis (id) on delete cascade,
  tool_name text not null unique,
  name text not null,
  description text not null,
  method text not null default 'GET' check (method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  path text not null default '/',
  params jsonb not null default '[]'::jsonb,
  side_effect boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.custom_apis enable row level security;
alter table public.custom_api_actions enable row level security;

create policy "custom apis: read" on public.custom_apis
  for select to authenticated using (true);
create policy "custom apis: admin write" on public.custom_apis
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "custom api actions: read" on public.custom_api_actions
  for select to authenticated using (true);
create policy "custom api actions: admin write" on public.custom_api_actions
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
