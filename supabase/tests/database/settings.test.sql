-- Hub settings and the database scheduler: who may change them, and that the scheduler's
-- secret never leaves the database. Run with `supabase test db`; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(16);

create function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.act_as_server() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.rows_changed(statement text) returns integer language plpgsql as $$
declare n integer;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;

-- An admin and an advisor; a clean scheduler.
update public.profiles set active = false;
insert into public.invitations (email, role, bootstrap) values ('admin@test.dev', 'admin', true);
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000000a', 'admin@test.dev', '{}');
insert into public.invitations (email, role, token_hash, sent_at)
  values ('v1@test.dev', 'advisor', encode(sha256(convert_to('token-v1', 'UTF8')), 'hex'), now());
insert into auth.users (id, email, raw_user_meta_data)
  values ('00000000-0000-0000-0000-0000000000b1', 'v1@test.dev', '{"invite_token": "token-v1"}');
update public.app_settings set hub_url = null, allowed_email_domains = '{}', ai_daily_request_limit = null;
select cron.unschedule(jobid) from cron.job where jobname = 'hub-scheduler';
delete from vault.secrets where name = 'hub_scheduler_secret';

-- Settings ------------------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.app_settings), 1, 'everyone signed in can read the settings');
select is(pg_temp.rows_changed($$update public.app_settings set ai_daily_request_limit = 99999$$), 0,
  'an advisor cannot change the settings');
select throws_ok($$insert into public.app_settings (id) values (true)$$, '42501', null, 'nobody adds a second settings row');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select is(pg_temp.rows_changed($$update public.app_settings set allowed_email_domains = '{savivets.org}', ai_daily_request_limit = 50$$), 1,
  'an admin changes the settings');
select throws_ok($$update public.app_settings set ai_daily_request_limit = -1$$, '23514', null, 'limits cannot be negative');

-- The scheduler -----------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select public.scheduler_enable('https://hub.example.org')$$, '42501', null, 'an advisor cannot turn on the scheduler');
select throws_ok($$select public.scheduler_status()$$, '42501', null, 'an advisor cannot see the scheduler settings');
select throws_ok($$select public.scheduler_secret_matches('x')$$, '42501', null, 'signed-in people cannot test secrets');
select throws_ok($$select public.scheduler_setup('https://hub.example.org')$$, '42501', null, 'only the server sets the scheduler up by itself');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select throws_ok($$select public.scheduler_enable('http://hub.example.org')$$, '22023', null, 'the address must be https');
select lives_ok($$select public.scheduler_enable('https://hub.example.org/')$$, 'an admin turns on the scheduler');
select ok((select enabled and hub_url = 'https://hub.example.org' from public.scheduler_status()),
  'it is scheduled at the address, without the trailing slash');

select pg_temp.act_as_server();
select is((select count(*)::int from cron.job where jobname = 'hub-scheduler' and command not like '%Bearer%'), 1,
  'the job holds no secret; it is read from the vault at each call');
select ok(public.scheduler_secret_matches((select decrypted_secret from vault.decrypted_secrets where name = 'hub_scheduler_secret'))
  and not public.scheduler_secret_matches('wrong') and not public.scheduler_secret_matches(''),
  'the hub accepts the vault''s secret and nothing else');
select is(public.scheduler_setup('https://other.example.org'), false,
  'setting up by itself does nothing once an address has been saved');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.scheduler_disable();
select is((select enabled from public.scheduler_status()), false, 'an admin turns the scheduler off');

select * from finish();
rollback;
