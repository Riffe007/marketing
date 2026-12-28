-- Who sees Salesforce totals, what they may change, and the refresh lock. Run with `supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(8);

insert into public.invitations (email, role, token_hash, sent_at) values
  ('b@test.dev', 'board', encode(sha256(convert_to('t1', 'UTF8')), 'hex'), now()),
  ('a@test.dev', 'advisor', encode(sha256(convert_to('t2', 'UTF8')), 'hex'), now());
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'b@test.dev', '{"invite_token":"t1"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'a@test.dev', '{"invite_token":"t2"}');
insert into public.salesforce_campaigns (id, name, amount_won) values ('701', 'Spring', 500);

select ok(public.take_hub_lock('x', 60), 'a free lock is taken');
select ok(not public.take_hub_lock('x', 60), 'a held lock is not');
update public.hub_locks set until = now() - interval '1 second';
select ok(public.take_hub_lock('x', 60), 'an abandoned lock is taken over');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.salesforce_campaigns), 1, 'the board sees the totals');
select lives_ok($$ update public.salesforce_campaigns set link_manual = true where id = '701' $$, 'and may link a campaign');
select throws_like($$ update public.salesforce_campaigns set amount_won = 9 $$, '%permission denied%', 'but not change a total');
select throws_like($$ select public.take_hub_lock('x', 60) $$, '%permission denied%', 'or take a lock');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
select is((select count(*)::int from public.salesforce_campaigns), 0, 'advisors do not see fundraising totals');

select * from finish();
rollback;
