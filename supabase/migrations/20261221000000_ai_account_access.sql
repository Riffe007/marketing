-- Who may use which AI account.
--
-- Shared accounts (owner_id null) are added by admins. An admin can limit one to some roles
-- and/or named people; with no limits, everyone may use it. Admins may always use them.
--
-- Personal accounts (owner_id set) hold one person's own key. Only that person may use them,
-- and only while an admin allows personal keys under Settings. They never use the server's
-- key and are never the hub's default model.

alter table public.app_settings
  add column personal_ai_keys boolean not null default false;

alter table public.llm_providers
  add column owner_id uuid references public.profiles (id) on delete cascade,
  add column allowed_roles text[] not null default '{}'
    check (allowed_roles <@ array['advisor', 'manager', 'board', 'admin']::text[]),
  add column allowed_users uuid[] not null default '{}'
    check (cardinality(allowed_users) <= 500),
  add constraint llm_providers_personal_is_private
    check (owner_id is null or (cardinality(allowed_roles) = 0 and cardinality(allowed_users) = 0 and key_env is null));

create index llm_providers_owner_idx on public.llm_providers (owner_id) where owner_id is not null;

-- Whether the signed-in person may use an account with these settings.
create function public.can_use_provider(p_owner uuid, p_roles text[], p_users uuid[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_owner is not null then
      p_owner = auth.uid()
      and public.is_active()
      and coalesce((select personal_ai_keys from public.app_settings limit 1), false)
    when cardinality(p_roles) = 0 and cardinality(p_users) = 0 then true
    else auth.uid() = any (p_users)
      or exists (
        select 1 from public.profiles
        where id = auth.uid() and active and (role = 'admin' or role = any (p_roles))
      )
  end;
$$;

revoke all on function public.can_use_provider(uuid, text[], uuid[]) from public, anon;
grant execute on function public.can_use_provider(uuid, text[], uuid[]) to authenticated;

-- Providers: admins see every account (to manage shared ones and remove personal ones);
-- everyone else sees only what they may use.
drop policy "providers: read" on public.llm_providers;
create policy "providers: read" on public.llm_providers
  for select to authenticated
  using (public.is_admin() or public.can_use_provider(owner_id, allowed_roles, allowed_users));

-- Admins add and change shared accounts, and may remove anyone's personal one.
drop policy "providers: admin write" on public.llm_providers;
create policy "providers: admin insert" on public.llm_providers
  for insert to authenticated with check (public.is_admin() and owner_id is null);
create policy "providers: admin update" on public.llm_providers
  for update to authenticated
  using (public.is_admin() and owner_id is null)
  with check (public.is_admin() and owner_id is null);
create policy "providers: admin delete" on public.llm_providers
  for delete to authenticated using (public.is_admin());

-- People manage their own personal accounts while personal keys are allowed.
create policy "providers: own" on public.llm_providers
  for all to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and coalesce((select personal_ai_keys from public.app_settings limit 1), false)
  );

-- Models follow their account: visible when the account is.
drop policy "models: read" on public.llm_models;
create policy "models: read" on public.llm_models
  for select to authenticated
  using (exists (select 1 from public.llm_providers p where p.id = provider_id));

drop policy "models: admin write" on public.llm_models;
create policy "models: admin write" on public.llm_models
  for all to authenticated
  using (public.is_admin() and exists (select 1 from public.llm_providers p where p.id = provider_id and p.owner_id is null))
  with check (public.is_admin() and exists (select 1 from public.llm_providers p where p.id = provider_id and p.owner_id is null));
create policy "models: own" on public.llm_models
  for all to authenticated
  using (exists (select 1 from public.llm_providers p where p.id = provider_id and p.owner_id = auth.uid()))
  with check (exists (select 1 from public.llm_providers p where p.id = provider_id and p.owner_id = auth.uid()));

-- A personal model is never the hub's default.
create function public.llm_models_check_default()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.is_default and exists (
    select 1 from public.llm_providers where id = new.provider_id and owner_id is not null
  ) then
    raise exception 'A personal model cannot be the hub''s default.';
  end if;
  return new;
end;
$$;

create trigger llm_models_check_default
  before insert or update of is_default, provider_id on public.llm_models
  for each row execute function public.llm_models_check_default();
