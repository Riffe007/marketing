-- Database rules that keep the approval gate and sign-up safe. Run with `supabase test db`.
-- Everything happens in one transaction that is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(17);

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

-- Start from a hub with no active admin, as on a fresh install.
update public.profiles set active = false;

-- Invitations ---------------------------------------------------------------------------------
insert into public.invitations (email, role, bootstrap) values ('first@test.dev', 'admin', true);
select lives_ok($$ select pg_temp.sign_up('00000000-0000-0000-0000-00000000000a', 'first@test.dev', null) $$,
  'the first admin can sign up with a bootstrap invitation');

insert into public.invitations (email, role, bootstrap) values ('second@test.dev', 'admin', true);
select throws_like($$ select pg_temp.sign_up(gen_random_uuid(), 'second@test.dev', null) $$, '%not valid%',
  'a bootstrap invitation does nothing once the hub has an admin');

insert into public.invitations (email, role) values ('nolink@test.dev', 'advisor');
select throws_like($$ select pg_temp.sign_up(gen_random_uuid(), 'nolink@test.dev', null) $$, '%not valid or has expired%',
  'an invitation without a link cannot be used');

select pg_temp.invite('m1@test.dev', 'manager', 'token-m1');
select pg_temp.invite('m2@test.dev', 'manager', 'token-m2');
select pg_temp.invite('v@test.dev', 'advisor', 'token-v');
select throws_like($$ select pg_temp.sign_up(gen_random_uuid(), 'm1@test.dev', 'wrong') $$, '%not valid or has expired%',
  'a wrong link is refused');
select lives_ok($$ select pg_temp.sign_up('00000000-0000-0000-0000-0000000000a1', 'm1@test.dev', 'token-m1') $$,
  'the right link creates the account');
select pg_temp.sign_up('00000000-0000-0000-0000-0000000000a2', 'm2@test.dev', 'token-m2');
select pg_temp.sign_up('00000000-0000-0000-0000-0000000000b1', 'v@test.dev', 'token-v');

delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1';
select throws_like($$ select pg_temp.sign_up(gen_random_uuid(), 'm1@test.dev', 'token-m1') $$, '%already been used%',
  'an invitation cannot be used again after the account is removed');

-- Content approval --------------------------------------------------------------------------
select pg_temp.invite('m3@test.dev', 'manager', 'token-m3');
select pg_temp.sign_up('00000000-0000-0000-0000-0000000000a3', 'm3@test.dev', 'token-m3');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
insert into public.content_items (id, channel, title, body, status, scheduled_for)
values ('00000000-0000-0000-0000-0000000000c1', 'email', 'Event', 'Join us', 'in_review', now() - interval '1 minute');

select throws_like($$ update public.content_items set status = 'approved' where id = '00000000-0000-0000-0000-0000000000c1' $$,
  '%Only an approver%', 'an advisor cannot approve');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select throws_like($$ update public.content_items set user_id = '00000000-0000-0000-0000-0000000000a3' where id = '00000000-0000-0000-0000-0000000000c1' $$,
  '%cannot be changed%', 'nobody can hand a piece to someone else');

update public.content_items set body = 'Join us on Friday' where id = '00000000-0000-0000-0000-0000000000c1';
select is((select revision from public.content_items where id = '00000000-0000-0000-0000-0000000000c1'), 2,
  'changing the words makes a new revision');
select throws_like($$ update public.content_items set status = 'approved' where id = '00000000-0000-0000-0000-0000000000c1' $$,
  '%You changed this piece%', 'an approver cannot approve a piece they changed');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');
select lives_ok($$ update public.content_items set status = 'approved' where id = '00000000-0000-0000-0000-0000000000c1' $$,
  'another approver can approve it');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
update public.content_items set channel = 'facebook' where id = '00000000-0000-0000-0000-0000000000c1';
select is((select status from public.content_items where id = '00000000-0000-0000-0000-0000000000c1'), 'draft',
  'moving approved content to another channel needs approval again');

-- Server-only parts --------------------------------------------------------------------------
select throws_like($$ select * from public.claim_due_content() $$, '%permission denied%',
  'people cannot claim content for sending');
select throws_like($$ insert into public.audit_log (actor_id, type) values ('00000000-0000-0000-0000-0000000000b1', 'fake') $$,
  '%permission denied%', 'people cannot write the activity log');

select pg_temp.act_as_server();
update public.content_items set status = 'approved', approved_at = now() where id = '00000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from public.claim_due_content()), 1, 'the scheduler claims a due piece');
select is((select count(*)::int from public.claim_due_content()), 0, 'and a second run does not claim it again');

-- Custom API actions -------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
insert into public.custom_apis (id, name, base_url, requested_by, status)
values ('00000000-0000-0000-0000-0000000000d1', 'Test API', 'https://api.example.com', '00000000-0000-0000-0000-0000000000b1', 'pending');
insert into public.custom_api_actions (api_id, tool_name, name, description, method, side_effect)
values ('00000000-0000-0000-0000-0000000000d1', 'test_post', 'Post', 'Posts', 'POST', false);
select is((select side_effect from public.custom_api_actions where tool_name = 'test_post'), true,
  'only an admin can let an action that changes data run without asking');

select * from finish();
rollback;
