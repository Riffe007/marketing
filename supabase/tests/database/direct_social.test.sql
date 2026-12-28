-- Claiming by channel, and who may write where posts went. Run with `supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(5);

insert into public.invitations (email, role, token_hash, sent_at)
values ('m@test.dev', 'manager', encode(sha256(convert_to('t', 'UTF8')), 'hex'), now());
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000f1', 'm@test.dev', '{"invite_token":"t"}');
insert into public.content_items (id, user_id, channel, title, body) values
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f1', 'linkedin', 'L', 'Hello'),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f1', 'email', 'E', 'Hello');
update public.content_items set status = 'approved', approved_at = now(), scheduled_for = now() - interval '1 minute' where user_id = '00000000-0000-0000-0000-0000000000f1';

select is((select string_agg(channel, ',') from public.claim_due_content(25, 5, array['linkedin'])), 'linkedin', 'only connected channels are claimed');
select is((select publish_attempts from public.content_items where channel = 'email' and title = 'E'), 0, 'the others lose no attempts');
select is((select string_agg(channel, ',') from public.claim_due_content(25, 5)), 'email', 'without a limit every channel is claimed');

insert into public.social_posts (content_item_id, platform, external_id) values ('00000000-0000-0000-0000-0000000000f2', 'linkedin', 'urn:li:share:1');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.social_posts), 1, 'people can see where a piece was posted');
select throws_like($$ update public.social_posts set external_id = 'x' $$, '%permission denied%', 'but cannot change it');

select * from finish();
rollback;
