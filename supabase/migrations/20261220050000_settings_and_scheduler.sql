-- Settings an admin manages on screen instead of in the hosting provider's environment, and
-- a scheduler the hub sets up for itself inside the database: pg_cron calls the hub's timer
-- every ten minutes through pg_net, with a secret that lives only in Vault. Nobody has to
-- copy a secret anywhere, and it all survives redeploys.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Settings ---------------------------------------------------------------------------------------
-- One row. Empty values fall back to the deployment's environment, then to built-in defaults.
create table public.app_settings (
  id boolean primary key default true check (id),
  -- The address the scheduler calls, such as https://hub.savivets.org.
  hub_url text check (hub_url is null or hub_url ~ '^https?://[^/\s]+$'),
  -- Sign-up is limited to these email domains when any are listed.
  allowed_email_domains text[] not null default '{}' check (cardinality(allowed_email_domains) <= 20),
  ai_daily_request_limit integer check (ai_daily_request_limit is null or ai_daily_request_limit between 0 and 100000),
  ai_daily_media_limit integer check (ai_daily_media_limit is null or ai_daily_media_limit between 0 and 10000),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null
);
insert into public.app_settings (id) values (true);

alter table public.app_settings enable row level security;
create policy "settings: read" on public.app_settings for select to authenticated using (true);
create policy "settings: admin change" on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "active accounts only" on public.app_settings
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
revoke insert, delete, truncate, references, trigger on public.app_settings from anon, authenticated;

-- The scheduler ----------------------------------------------------------------------------------

-- Whether a request's token is the scheduler's secret. Server only.
create function public.scheduler_secret_matches(token text)
returns boolean
language sql
stable
security definer
set search_path = public, vault
as $$
  select coalesce(token, '') <> '' and exists (
    select 1 from vault.decrypted_secrets where name = 'hub_scheduler_secret' and decrypted_secret = token
  );
$$;
revoke execute on function public.scheduler_secret_matches(text) from public, anon, authenticated;
grant execute on function public.scheduler_secret_matches(text) to service_role;

-- Calls the hub's timer now. The secret is read from Vault when the call is made, so it never
-- appears in the job's definition.
create function public.scheduler_call()
returns bigint
language plpgsql
security definer
set search_path = public, vault, extensions
as $$
declare
  target text := (select hub_url from public.app_settings);
  secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'hub_scheduler_secret');
begin
  if target is null or secret is null then
    raise exception 'The scheduler has not been turned on.' using errcode = 'P0001';
  end if;
  return net.http_get(
    url := target || '/api/cron/publish',
    headers := jsonb_build_object('authorization', 'Bearer ' || secret),
    timeout_milliseconds := 300000
  );
end;
$$;
revoke execute on function public.scheduler_call() from public, anon, authenticated;

-- Turns the scheduler on (or moves it to a new address): saves the address, makes the secret
-- if there is none yet, and schedules the call every ten minutes. Admins only.
create function public.scheduler_enable(address text)
returns void
language plpgsql
security definer
set search_path = public, vault, cron
as $$
declare
  clean text := regexp_replace(trim(coalesce(address, '')), '/+$', '');
  host text;
begin
  if not public.is_admin() then
    raise exception 'Only admins can turn on the scheduler.' using errcode = '42501';
  end if;
  host := substring(clean from '^https?://([^/:]+)');
  if host is null or (clean !~ '^https://' and host not in ('localhost', '127.0.0.1', 'host.docker.internal')) then
    raise exception 'Use the hub''s full https:// address, such as https://hub.savivets.org.' using errcode = '22023';
  end if;

  update public.app_settings set hub_url = clean, updated_at = now(), updated_by = auth.uid();
  if not exists (select 1 from vault.secrets where name = 'hub_scheduler_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'hub_scheduler_secret',
      'Sent by the database scheduler to the hub''s timer.');
  end if;

  perform cron.unschedule(jobid) from cron.job where jobname = 'hub-scheduler';
  perform cron.schedule('hub-scheduler', '*/10 * * * *', 'select public.scheduler_call()');
end;
$$;
revoke execute on function public.scheduler_enable(text) from public, anon;
grant execute on function public.scheduler_enable(text) to authenticated;

-- Stops the scheduler. Admins only.
create function public.scheduler_disable()
returns void
language plpgsql
security definer
set search_path = public, cron
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can turn off the scheduler.' using errcode = '42501';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'hub-scheduler';
end;
$$;
revoke execute on function public.scheduler_disable() from public, anon;
grant execute on function public.scheduler_disable() to authenticated;

-- Runs the timer once, now. Admins only.
create function public.scheduler_run_now()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can run the scheduler.' using errcode = '42501';
  end if;
  perform public.scheduler_call();
end;
$$;
revoke execute on function public.scheduler_run_now() from public, anon;
grant execute on function public.scheduler_run_now() to authenticated;

-- What the Settings screen shows: whether the job is scheduled, and how the hub answered the
-- most recent call (a 401 means the secret was refused; no answer means the address is wrong
-- or the hub is down). Admins only.
create function public.scheduler_status()
returns table (enabled boolean, schedule text, hub_url text, last_call_at timestamptz, last_status integer, last_error text)
language plpgsql
stable
security definer
set search_path = public, cron, net
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see the scheduler settings.' using errcode = '42501';
  end if;
  return query
  select
    exists (select 1 from cron.job j where j.jobname = 'hub-scheduler' and j.active),
    (select j.schedule from cron.job j where j.jobname = 'hub-scheduler'),
    s.hub_url,
    r.created,
    r.status_code,
    coalesce(r.error_msg, case when r.timed_out then 'The hub took too long to answer.' end)
  from public.app_settings s
  left join lateral (
    select x.created, x.status_code, x.error_msg, x.timed_out from net._http_response x order by x.id desc limit 1
  ) r on true;
end;
$$;
revoke execute on function public.scheduler_status() from public, anon;
grant execute on function public.scheduler_status() to authenticated;

-- Turns the scheduler on by itself the first time the production hub starts, at its own
-- address, so a new deployment needs no setup. It does nothing once an address has been saved,
-- so an admin who turns the scheduler off or moves it keeps that choice. Server only.
create function public.scheduler_setup(address text)
returns boolean
language plpgsql
security definer
set search_path = public, vault, cron
as $$
declare
  clean text := regexp_replace(trim(coalesce(address, '')), '/+$', '');
begin
  if clean !~ '^https://[^/\s]+$' then
    return false;
  end if;
  -- Locks the settings row, so two servers starting together set it up once.
  update public.app_settings set hub_url = clean, updated_at = now() where hub_url is null;
  if not found then
    return false;
  end if;
  if not exists (select 1 from vault.secrets where name = 'hub_scheduler_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'hub_scheduler_secret',
      'Sent by the database scheduler to the hub''s timer.');
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'hub-scheduler';
  perform cron.schedule('hub-scheduler', '*/10 * * * *', 'select public.scheduler_call()');
  return true;
end;
$$;
revoke execute on function public.scheduler_setup(text) from public, anon, authenticated;
grant execute on function public.scheduler_setup(text) to service_role;
