-- The knowledge graph follows its ontology, only admins change it, and the searches work.
-- Run with `supabase test db`. Everything happens in one transaction that is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(24);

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
-- A vector pointing mostly along one axis, so similarity searches have a clear winner.
create function pg_temp.vec(axis int) returns extensions.vector language sql as $$
  select (array_agg(case when i = axis then 1.0 when i = axis + 1 then 0.2 else 0.0 end order by i))::extensions.vector(1536)
  from generate_series(1, 1536) i;
$$;

-- People: an admin and an advisor.
update public.profiles set active = false;
insert into public.invitations (email, role, bootstrap) values ('admin@test.dev', 'admin', true);
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000000a', 'admin@test.dev', '{}');
insert into public.invitations (email, role, token_hash, sent_at)
  values ('v1@test.dev', 'advisor', encode(sha256(convert_to('token-v1', 'UTF8')), 'hex'), now());
insert into auth.users (id, email, raw_user_meta_data)
  values ('00000000-0000-0000-0000-0000000000b1', 'v1@test.dev', '{"invite_token":"token-v1"}');

-- The ontology ---------------------------------------------------------------------------------
select ok(public.onto_is_a('Benefit', 'Offering') and public.onto_is_a('Benefit', 'Thing'), 'a benefit is an offering and a thing');
select ok(not public.onto_is_a('Audience', 'Organization'), 'an audience is not an organization');
select throws_ok(
  $$update public.onto_classes set parent_id = 'Benefit' where id = 'Offering'$$,
  '23514', null, 'a class cannot be placed under its own subclass'
);

-- A small graph, written by the server as extraction does.
insert into public.kb_documents (id, title) values ('d0000000-0000-0000-0000-0000000000d1', 'GI Bill guide');
insert into public.kb_chunks (id, document_id, content, embedding) overriding system value values
  (9001, 'd0000000-0000-0000-0000-0000000000d1', 'The Post-9/11 GI Bill is administered by the Department of Veterans Affairs and helps Veterans pay for college.', pg_temp.vec(1)),
  (9002, 'd0000000-0000-0000-0000-0000000000d1', 'SAVI runs a free resume workshop for transitioning service members.', pg_temp.vec(50));
insert into public.kg_entities (id, class_id, name, embedding) values
  ('e0000000-0000-0000-0000-000000000001', 'Benefit', 'Post-9/11 GI Bill', pg_temp.vec(1)),
  ('e0000000-0000-0000-0000-000000000002', 'GovernmentAgency', 'Department of Veterans Affairs', pg_temp.vec(10)),
  ('e0000000-0000-0000-0000-000000000003', 'Audience', 'Veterans', pg_temp.vec(20)),
  ('e0000000-0000-0000-0000-000000000004', 'Program', 'Resume workshop', pg_temp.vec(50));
insert into public.kg_mentions (chunk_id, entity_id) values (9001, 'e0000000-0000-0000-0000-000000000001'), (9002, 'e0000000-0000-0000-0000-000000000004');
insert into public.kg_relations (subject_id, property_id, object_id, document_id, evidence) values
  ('e0000000-0000-0000-0000-000000000001', 'administeredBy', 'e0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-0000000000d1', 'administered by the Department of Veterans Affairs'),
  ('e0000000-0000-0000-0000-000000000001', 'serves', 'e0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-0000000000d1', 'helps Veterans');

-- Facts follow the ontology ------------------------------------------------------------------
select throws_ok(
  $$insert into public.kg_relations (subject_id, property_id, object_id) values
    ('e0000000-0000-0000-0000-000000000003', 'administeredBy', 'e0000000-0000-0000-0000-000000000002')$$,
  '23514', null, 'a fact whose subject is the wrong kind of thing is refused'
);
select throws_ok(
  $$insert into public.kg_relations (subject_id, property_id, object_id) values
    ('e0000000-0000-0000-0000-000000000001', 'url', 'e0000000-0000-0000-0000-000000000002')$$,
  '23514', null, 'an attribute cannot be used as a link'
);
select lives_ok(
  $$insert into public.kg_relations (subject_id, property_id, object_id) values
    ('e0000000-0000-0000-0000-000000000004', 'offeredBy', 'e0000000-0000-0000-0000-000000000002')$$,
  'a program (a kind of offering) can be offered by an agency (a kind of organization)'
);
select throws_ok(
  $$update public.kg_entities set attributes = '{"startDate": "2027-01-01"}' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'an attribute the class does not have is refused'
);
select throws_ok(
  $$update public.kg_entities set attributes = '{"nickname": "GI Bill"}' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'an attribute the ontology does not define is refused'
);
select throws_ok(
  $$insert into public.kg_entities (class_id, name) values ('Benefit', 'post-9/11 gi bill')$$,
  '23505', null, 'the same name cannot be added twice to a class, whatever its case'
);
select throws_ok(
  $$delete from public.onto_classes where id = 'Benefit'$$,
  '23503', null, 'a class that is in use cannot be deleted'
);

-- Searches -----------------------------------------------------------------------------------
select is(
  (select name from public.match_kg_entities(pg_temp.vec(1), 1, null, 0.1)),
  'Post-9/11 GI Bill', 'entities are found by meaning'
);
select is(
  (select count(*)::int from public.match_kg_entities(pg_temp.vec(1), 10, array['Organization'], 0.0)),
  1, 'a class filter includes subclasses (the agency is an organization) and nothing else'
);
select is(
  (select id from public.search_kb_hybrid(pg_temp.vec(1), 'resume workshop', 1)),
  9002::bigint, 'an exact keyword match can outrank the closest meaning'
);
select is(
  (select count(*)::int from public.kg_neighbourhood('e0000000-0000-0000-0000-000000000003', 1)),
  1, 'one hop from the audience reaches the benefit that serves it'
);
select is(
  (select count(*)::int from public.kg_neighbourhood('e0000000-0000-0000-0000-000000000003', 2)),
  2, 'two hops also reach what that benefit links to, and no further'
);
update public.kg_relations set status = 'rejected' where property_id = 'serves';
select is(
  (select count(*)::int from public.kg_neighbourhood('e0000000-0000-0000-0000-000000000003', 2)),
  0, 'rejected facts are never followed'
);

-- Who can change it ------------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.kg_entities where id::text like 'e0000000%'), 4, 'an advisor can read the graph');
select is(
  (select facts from public.kg_entity_stats where id = 'e0000000-0000-0000-0000-000000000002'),
  2, 'the counts view sees facts through the reader''s own access (the agency takes part in two)'
);
select is(
  (select documents from public.kg_entity_stats where id = 'e0000000-0000-0000-0000-000000000001'),
  1, 'the counts view counts the documents that mention a thing'
);
select is(
  (select coalesce(sum(uses), 0)::int from public.kg_property_stats where property_id = 'serves'),
  0, 'rejected facts do not count towards how much a link is used'
);
select is(
  pg_temp.rows_changed($$update public.kg_relations set status = 'confirmed' where property_id = 'administeredBy'$$),
  0, 'an advisor cannot confirm facts'
);
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select is(
  pg_temp.rows_changed($$update public.kg_relations set status = 'confirmed' where property_id = 'administeredBy'$$),
  1, 'an admin can confirm facts'
);
select pg_temp.act_as_server();

-- Clean-up after a document goes ------------------------------------------------------------------
delete from public.kb_documents where id = 'd0000000-0000-0000-0000-0000000000d1';
select ok(public.kg_prune_orphans() >= 1, 'pruning reports what it removed');
select is(
  (select count(*)::int from public.kg_entities where id::text like 'e0000000%'),
  2, 'removing a document removes its facts, and entities left with nothing are pruned'
);

select * from finish();
rollback;
