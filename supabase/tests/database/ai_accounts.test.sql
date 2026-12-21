-- AI accounts: shared ones limited to roles or people, and an admin moving someone onto their
-- own key, which only they may use. Run with `supabase test db`; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(25);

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

-- An admin, an advisor and a manager, all on shared accounts; no AI accounts.
update public.profiles set active = false;
delete from public.llm_providers;
insert into public.invitations (email, role, bootstrap) values ('admin@test.dev', 'admin', true);
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000000a', 'admin@test.dev', '{}');
insert into public.invitations (email, role, token_hash, sent_at) values
  ('v1@test.dev', 'advisor', encode(sha256(convert_to('token-v1', 'UTF8')), 'hex'), now()),
  ('m1@test.dev', 'manager', encode(sha256(convert_to('token-m1', 'UTF8')), 'hex'), now());
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000b1', 'v1@test.dev', '{"invite_token": "token-v1"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'm1@test.dev', '{"invite_token": "token-m1"}');

-- Shared accounts -----------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
insert into public.llm_providers (id, name, preset) values ('00000000-0000-0000-0000-00000000aa01', 'OpenAI', 'openai');
insert into public.llm_providers (id, name, preset, allowed_roles)
  values ('00000000-0000-0000-0000-00000000aa02', 'OpenAI – Events', 'openai', '{manager}');
insert into public.llm_models (provider_id, model_id, label) values
  ('00000000-0000-0000-0000-00000000aa01', 'gpt-a', 'A'),
  ('00000000-0000-0000-0000-00000000aa02', 'gpt-e', 'E');
select throws_ok($$insert into public.llm_providers (name, preset, allowed_roles) values ('x', 'openai', '{owner}')$$,
  '23514', null, 'an account can only be limited to real roles');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.llm_providers), 1, 'an advisor sees only the account open to everyone');
select is((select count(*)::int from public.llm_models), 1, 'and only its models');
select is(pg_temp.rows_changed($$update public.llm_providers set allowed_roles = '{}'$$), 0,
  'an advisor cannot open a limited account to themselves');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select is((select count(*)::int from public.llm_providers), 2, 'a manager also sees the account limited to managers');

-- Personal keys --------------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$insert into public.llm_providers (name, preset, owner_id) values ('Mine', 'openai', '00000000-0000-0000-0000-0000000000b1')$$,
  '42501', null, 'someone on shared accounts cannot add their own key');
select throws_ok($$select public.admin_set_ai_key_mode('00000000-0000-0000-0000-0000000000b1', 'individual')$$,
  '42501', null, 'nobody moves themselves onto their own key');
select throws_ok($$update public.profiles set ai_key_mode = 'individual' where id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', null, 'nor by editing their profile');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select lives_ok($$select public.admin_set_ai_key_mode('00000000-0000-0000-0000-0000000000b1', 'individual')$$,
  'an admin moves the advisor onto their own key');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.llm_providers), 0, 'on their own key, they no longer see the shared accounts');
select lives_ok($$insert into public.llm_providers (id, name, preset, owner_id)
  values ('00000000-0000-0000-0000-00000000bb01', 'Mine', 'openai', '00000000-0000-0000-0000-0000000000b1')$$,
  'and add their own key');
select throws_ok($$insert into public.llm_providers (name, preset, owner_id) values ('Theirs', 'openai', '00000000-0000-0000-0000-0000000000c1')$$,
  '42501', null, 'nobody adds an account in someone else''s name');
select throws_ok($$insert into public.llm_providers (name, preset) values ('Shared', 'openai')$$,
  '42501', null, 'an advisor cannot add a shared account');
select throws_ok($$insert into public.llm_providers (name, preset, owner_id, key_env)
  values ('Server key', 'openai', '00000000-0000-0000-0000-0000000000b1', 'OPENAI_API_KEY')$$,
  '23514', null, 'a personal account never uses the server''s key');
select lives_ok($$insert into public.llm_models (id, provider_id, model_id, label)
  values ('00000000-0000-0000-0000-00000000bb11', '00000000-0000-0000-0000-00000000bb01', 'gpt-mine', 'Mine')$$,
  'they add a model to their own account');
select throws_ok($$update public.llm_models set is_default = true where id = '00000000-0000-0000-0000-00000000bb11'$$,
  'P0001', null, 'a personal model is never the hub''s default');
select ok(public.can_use_provider('00000000-0000-0000-0000-0000000000b1', '{}', '{}'), 'the owner may use their own account');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select is((select count(*)::int from public.llm_providers where owner_id is not null), 0, 'nobody else sees a personal account');
select throws_ok($$insert into public.llm_models (provider_id, model_id, label) values ('00000000-0000-0000-0000-00000000bb01', 'x', 'x')$$,
  '42501', null, 'nobody else adds models to it');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select is((select count(*)::int from public.llm_providers where owner_id is not null), 1, 'an admin sees that a personal account exists');
select is(pg_temp.rows_changed($$update public.llm_providers set name = 'Taken over' where owner_id is not null$$), 0,
  'an admin cannot change someone''s personal account');

-- Moved back to shared accounts: their own key stops working, but they can still remove it.
select lives_ok($$select public.admin_set_ai_key_mode('00000000-0000-0000-0000-0000000000b1', 'shared')$$,
  'an admin moves them back to shared accounts');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select ok(not public.can_use_provider('00000000-0000-0000-0000-0000000000b1', '{}', '{}'), 'their own key stops working');
select is(pg_temp.rows_changed($$delete from public.llm_providers where id = '00000000-0000-0000-0000-00000000bb01'$$), 1,
  'the owner can still remove their account');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select is(pg_temp.rows_changed($$delete from public.llm_providers where id = '00000000-0000-0000-0000-00000000aa02'$$), 1,
  'an admin removes a shared account');

select * from finish();
rollback;
