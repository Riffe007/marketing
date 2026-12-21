-- Who can see scheduler runs and saved analyses, and the limits on campaign targets.
-- Run with `supabase test db`. Everything happens in one transaction that is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(31);

-- Act as a signed-in person, or as the server again.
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
create function pg_temp.sign_up(uid uuid, address text, token text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (uid, address, case when token is null then '{}'::jsonb else jsonb_build_object('invite_token', token) end);
$$;
create function pg_temp.invite(address text, role text, token text) returns void language sql as $$
  insert into public.invitations (email, role, token_hash, sent_at)
  values (address, role, encode(sha256(convert_to(token, 'UTF8')), 'hex'), now());
$$;
-- How many rows a statement changed, as whoever is acting (row-level security applies).
create function pg_temp.rows_changed(statement text) returns integer language plpgsql as $$
declare n integer;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;

-- People: an admin, a manager, two advisors and one advisor who will be deactivated.
update public.profiles set active = false;
insert into public.invitations (email, role, bootstrap) values ('admin@test.dev', 'admin', true);
select pg_temp.sign_up('00000000-0000-0000-0000-00000000000a', 'admin@test.dev', null);
select pg_temp.invite('manager@test.dev', 'manager', 'token-m');
select pg_temp.sign_up('00000000-0000-0000-0000-0000000000a1', 'manager@test.dev', 'token-m');
select pg_temp.invite('v1@test.dev', 'advisor', 'token-v1');
select pg_temp.sign_up('00000000-0000-0000-0000-0000000000b1', 'v1@test.dev', 'token-v1');
select pg_temp.invite('v2@test.dev', 'advisor', 'token-v2');
select pg_temp.sign_up('00000000-0000-0000-0000-0000000000b2', 'v2@test.dev', 'token-v2');
select pg_temp.invite('gone@test.dev', 'advisor', 'token-gone');
select pg_temp.sign_up('00000000-0000-0000-0000-0000000000b9', 'gone@test.dev', 'token-gone');
update public.profiles set active = false where id = '00000000-0000-0000-0000-0000000000b9';

-- Scheduler runs -----------------------------------------------------------------------------
-- The server records runs.
insert into public.scheduler_runs (due, sent, blocked_reason) values (3, 3, 'pgtap'), (1, 0, 'pgtap');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from public.scheduler_runs where blocked_reason = 'pgtap'), 2,
  'a manager can see scheduler runs');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select is((select count(*)::int from public.scheduler_runs where blocked_reason = 'pgtap'), 2,
  'an admin can see scheduler runs');
select throws_ok($$ insert into public.scheduler_runs (due) values (1) $$, '42501', null,
  'not even an admin can record a scheduler run');
select is(pg_temp.rows_changed($$ update public.scheduler_runs set ok = false where blocked_reason = 'pgtap' $$), 0,
  'an admin cannot change a scheduler run');
select is(pg_temp.rows_changed($$ delete from public.scheduler_runs where blocked_reason = 'pgtap' $$), 0,
  'an admin cannot delete a scheduler run');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$ insert into public.scheduler_runs (due) values (1) $$, '42501', null,
  'a manager cannot record a scheduler run');
select is(pg_temp.rows_changed($$ update public.scheduler_runs set ok = false where blocked_reason = 'pgtap' $$), 0,
  'a manager cannot change a scheduler run');
select is(pg_temp.rows_changed($$ delete from public.scheduler_runs where blocked_reason = 'pgtap' $$), 0,
  'a manager cannot delete a scheduler run');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.scheduler_runs), 0, 'an advisor sees no scheduler runs');
select throws_ok($$ insert into public.scheduler_runs (due) values (1) $$, '42501', null,
  'an advisor cannot record a scheduler run');

select pg_temp.act_as_server();
select is((select count(*)::int from public.scheduler_runs where blocked_reason = 'pgtap' and ok), 2,
  'the scheduler runs are still there and unchanged');

-- Saved analyses -----------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select lives_ok($$ insert into public.insight_reports (id, title, body)
  values ('00000000-0000-0000-0000-0000000000e1', 'March results', 'Email did best.') $$,
  'a person can save an analysis');
select is((select created_by from public.insight_reports where id = '00000000-0000-0000-0000-0000000000e1'),
  '00000000-0000-0000-0000-0000000000b1'::uuid, 'it is saved under their name');
select throws_ok($$ insert into public.insight_reports (title, body, created_by)
  values ('Fake', 'Not mine', '00000000-0000-0000-0000-0000000000b2') $$, '42501', null,
  'nobody can save an analysis under someone else''s name');
select throws_ok($$ insert into public.insight_reports (title, body, created_by)
  values ('Nameless', 'No one', null) $$, '42501', null,
  'nobody can save an analysis without a name on it');
insert into public.insight_reports (id, title, body)
values ('00000000-0000-0000-0000-0000000000e2', 'April results', 'Facebook did best.');

-- A manager saves an analysis of the team, and one of the second advisor's work.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.insight_reports (id, title, body, scope) values
  ('00000000-0000-0000-0000-00000000e0a3', 'Team', 'Team-wide.', '{}'),
  ('00000000-0000-0000-0000-00000000e0a4', 'Their work', 'One person.', '{"person": "00000000-0000-0000-0000-0000000000b2"}');
select is((select count(*)::int from public.insight_reports where id::text ~ '^00000000-0000-0000-0000-0000000000e[0-9]$|e0a'), 4,
  'a manager reads every analysis');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select is((select count(*)::int from public.insight_reports
  where id in ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000e0a3')), 0,
  'another advisor cannot read someone else''s analyses or the team''s');
select is((select array_agg(id::text) from public.insight_reports where id::text ~ '^00000000-0000-0000-0000-0000000000e[0-9]$|e0a'),
  array['00000000-0000-0000-0000-00000000e0a4'], 'an advisor reads analyses of their own work');
select is(pg_temp.rows_changed($$ delete from public.insight_reports where id = '00000000-0000-0000-0000-0000000000e1' $$), 0,
  'another advisor cannot delete them');
select is(pg_temp.rows_changed($$ update public.insight_reports set title = 'Changed' where id = '00000000-0000-0000-0000-0000000000e1' $$), 0,
  'another advisor cannot change them');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is(pg_temp.rows_changed($$ update public.insight_reports set title = 'Changed' where id = '00000000-0000-0000-0000-0000000000e1' $$), 0,
  'a saved analysis cannot be changed, even by the person who saved it');
select is(pg_temp.rows_changed($$ delete from public.insight_reports where id = '00000000-0000-0000-0000-0000000000e1' $$), 1,
  'the person who saved it can delete it');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select is(pg_temp.rows_changed($$ delete from public.insight_reports where id = '00000000-0000-0000-0000-0000000000e2' $$), 1,
  'an admin can delete anyone''s analysis');

-- Deactivated accounts -----------------------------------------------------------------------
select pg_temp.act_as_server();
insert into public.insight_reports (id, title, body, created_by)
values ('00000000-0000-0000-0000-0000000000e3', 'May results', 'Clicks were up.', '00000000-0000-0000-0000-0000000000b9');
update public.profiles set role = 'manager' where id = '00000000-0000-0000-0000-0000000000b9';

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b9');
select is((select count(*)::int from public.insight_reports), 0, 'a deactivated person reads no analyses');
select is((select count(*)::int from public.scheduler_runs), 0,
  'a deactivated person reads no scheduler runs, even with an approver role');
select throws_ok($$ insert into public.insight_reports (title, body) values ('Late', 'Still here') $$, '42501', null,
  'a deactivated person cannot save an analysis');
select is(pg_temp.rows_changed($$ delete from public.insight_reports where id = '00000000-0000-0000-0000-0000000000e3' $$), 0,
  'a deactivated person cannot delete their own analysis');

-- Campaign targets ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select lives_ok($$ insert into public.campaigns (name, target_metric, target_value, budget)
  values ('Spring', 'clicks', 500, 0) $$, 'a campaign can have a target and a budget of zero');
select throws_ok($$ insert into public.campaigns (name, target_metric) values ('Odd', 'likes') $$, '23514', null,
  'an unknown target measure is refused');
select throws_ok($$ insert into public.campaigns (name, target_metric, target_value) values ('Zero', 'reach', 0) $$, '23514', null,
  'a target must be above zero');
select throws_ok($$ insert into public.campaigns (name, budget) values ('Refund', -1) $$, '23514', null,
  'a budget cannot be negative');

select * from finish();
rollback;
