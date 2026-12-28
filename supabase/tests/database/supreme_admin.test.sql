-- The supreme admin cannot be changed by other admins. Run with `supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(6);

create function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.make_admin(uid uuid, address text) returns void language plpgsql as $$
begin
  insert into public.invitations (email, role, token_hash, sent_at)
  values (address, 'admin', encode(sha256(convert_to('t', 'UTF8')), 'hex'), now());
  insert into auth.users (id, email, raw_user_meta_data) values (uid, address, '{"invite_token":"t"}');
end $$;

select pg_temp.make_admin('00000000-0000-0000-0000-0000000000e1', 'top@test.dev');
select pg_temp.make_admin('00000000-0000-0000-0000-0000000000e2', 'other@test.dev');
update public.profiles set supreme = true where email = 'top@test.dev';

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select throws_like($$ select public.admin_update_user('00000000-0000-0000-0000-0000000000e1', 'advisor', true) $$,
  '%Only the supreme admin%', 'another admin cannot demote the supreme admin');
select throws_like($$ select public.admin_update_user('00000000-0000-0000-0000-0000000000e1', 'admin', false) $$,
  '%Only the supreme admin%', 'or switch their account off');
select throws_like($$ update public.profiles set supreme = true where id = '00000000-0000-0000-0000-0000000000e2' $$,
  '%permission denied%', 'or make themselves supreme');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select lives_ok($$ select public.admin_update_user('00000000-0000-0000-0000-0000000000e2', 'board', true) $$,
  'the supreme admin can change other admins');
select public.admin_update_user('00000000-0000-0000-0000-0000000000e2', 'admin', true);
select lives_ok($$ select public.admin_update_user('00000000-0000-0000-0000-0000000000e1', 'board', true) $$,
  'and can step down');
select is((select supreme from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'), false,
  'which ends the protection');

select * from finish();
rollback;
