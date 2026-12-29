-- Who may see contacts, that opting out sticks, and that a newsletter goes to each person once.
-- Run with `supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(32);

insert into public.invitations (email, role, token_hash, sent_at) values
  ('m@test.dev', 'manager', encode(sha256(convert_to('m', 'UTF8')), 'hex'), now()),
  ('a@test.dev', 'advisor', encode(sha256(convert_to('a', 'UTF8')), 'hex'), now());
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'm@test.dev', '{"invite_token":"m"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'a@test.dev', '{"invite_token":"a"}');

-- A manager makes a list and adds people.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$ insert into public.mailing_lists (name) values ('News') $$, 'a manager makes a list');
select throws_like($$ insert into public.mailing_lists (name, provider, external_id) values ('X', 'mailchimp', 'x') $$, '%permission denied%', 'Mailchimp audiences come only from the server');
select results_eq(
  $$ select added, already, opted_out from public.add_contacts((select id from public.mailing_lists where name = 'News'),
     '[{"email":"One@x.org","first_name":"One"},{"email":"one@x.org"},{"email":"two@x.org"},{"email":"three@x.org"}]', 'Signed up') $$,
  $$ values (3, 0, 0) $$, 'each address is added once');
select throws_like($$ select token from public.contacts $$, '%permission denied%', 'unsubscribe links are not readable');
select is(public.set_contact_status((select id from public.contacts where email = 'two@x.org'), 'unsubscribed'), true, 'a manager can opt someone out');
select throws_like($$ select public.set_contact_status((select id from public.contacts where email = 'two@x.org'), 'subscribed') $$, '%Only an admin%', 'but not sign them back up');
select results_eq(
  $$ select added, already, opted_out from public.add_contacts((select id from public.mailing_lists where name = 'News'), '[{"email":"two@x.org"},{"email":"one@x.org"}]', 'Again') $$,
  $$ values (0, 1, 1) $$, 'importing again does not sign anyone back up');
delete from public.contacts where email = 'two@x.org';
select is((select count(*)::int from public.contacts where email = 'two@x.org'), 1, 'someone who opted out stays on record');

-- An advisor sees lists and numbers, never people.
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.mailing_lists), 1, 'an advisor sees the lists');
select is((select subscribed from public.mailing_list_counts()), 2::bigint, 'and how many people they reach');
select is((select count(*)::int from public.contacts), 0, 'but not who is on them');
select is((select count(*)::int from public.mailing_list_members), 0, 'nor the memberships');
select throws_like($$ select public.add_contacts((select id from public.mailing_lists), '[{"email":"z@x.org"}]', 'Because') $$, '%Only an approver%', 'and cannot add people');
select throws_like($$ select public.start_newsletter(gen_random_uuid()) $$, '%permission denied%', 'or start a newsletter');
select throws_like($$ select public.import_opt_outs(array['z@x.org'], 'unsubscribed') $$, '%permission denied%', 'or bring in opt-outs');
select throws_like($$ insert into public.content_items (channel, title, body, list_id) select 'linkedin', 'L', 'x', id from public.mailing_lists $$, '%content_items_list_channel_check%', 'only emails and newsletters have a list');
insert into public.content_items (id, channel, title, body, list_id, send_started_at)
  select '00000000-0000-0000-0000-0000000000e9', 'email', 'E', 'Hello', id, now() from public.mailing_lists;
select is((select send_started_at from public.content_items where id = '00000000-0000-0000-0000-0000000000e9'), null, 'nobody can pretend sending has started');

-- The server approves and sends it.
reset role;
select set_config('request.jwt.claims', '', true);
select is(public.start_newsletter('00000000-0000-0000-0000-0000000000e9'), false, 'an unapproved newsletter does not start');
update public.content_items set status = 'approved', scheduled_for = now() - interval '1 minute' where id = '00000000-0000-0000-0000-0000000000e9';
select is((select count(*)::int from public.claim_due_content(25, 5) where id = '00000000-0000-0000-0000-0000000000e9'), 0, 'the posting automation never gets it');
select is(public.start_newsletter('00000000-0000-0000-0000-0000000000e9'), true, 'an approved one starts');
select is(public.start_newsletter('00000000-0000-0000-0000-0000000000e9'), false, 'only once');
select is((select count(*)::int from public.newsletter_recipients), 2, 'subscribed people are the recipients');
select is((select count(*)::int from public.claim_newsletter_batch()), 1, 'its batch is claimed');
select is((select count(*)::int from public.claim_newsletter_batch()), 0, 'by one sender at a time');

select public.unsubscribe_contact((select token from public.contacts where email = 'one@x.org'),
  (select r.id from public.newsletter_recipients r join public.contacts c on c.id = r.contact_id where c.email = 'one@x.org'));
select is((select status from public.contacts where email = 'one@x.org'), 'unsubscribed', 'the link opts someone out');
select public.record_newsletter_event((select r.id from public.newsletter_recipients r join public.contacts c on c.id = r.contact_id where c.email = 'three@x.org'), 'bounced', now());
select is((select status from public.contacts where email = 'three@x.org'), 'bounced', 'an address that does not work is taken off');

update public.newsletter_recipients set state = 'sent';
update public.newsletter_batches set state = 'sent';
update public.content_items set status = 'posted' where id = '00000000-0000-0000-0000-0000000000e9';
select public.refresh_newsletter_metrics();
select results_eq($$ select delivered, unsubscribes from public.content_metrics where content_item_id = '00000000-0000-0000-0000-0000000000e9' $$, $$ values (1, 1) $$, 'results are added up');

insert into public.contacts (email, consent) values ('stay@x.org', 'Signed up');
select is(public.import_opt_outs(array['Stay@x.org', 'new@x.org', 'three@x.org', 'nonsense'], 'unsubscribed'), 2, 'opting out in Mailchimp counts here too');
select is((select status from public.contacts where email = 'stay@x.org'), 'unsubscribed', 'even for someone subscribed here');
select is((select status from public.contacts where email = 'three@x.org'), 'bounced', 'and changes nobody already off');

-- Words cannot change once it has started, and deleting the list still works.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;
select throws_like($$ update public.content_items set body = 'Changed' where id = '00000000-0000-0000-0000-0000000000e9' $$, '%started going out%', 'its words are fixed once it starts');
select lives_ok($$ delete from public.mailing_lists where name = 'News' $$, 'a used list can still be deleted');

select * from finish();
rollback;
