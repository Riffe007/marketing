-- Counts for the Knowledge screens, worked out by the database instead of by reading every
-- row into the app. security_invoker: each view applies the reader's own access rules.

-- Each entity with how many facts it takes part in and how many documents mention it.
create view public.kg_entity_stats with (security_invoker = true) as
select e.id, e.name, e.class_id, e.status, e.aliases,
  (select count(*) from public.kg_relations r
    where (r.subject_id = e.id or r.object_id = e.id) and r.status <> 'rejected')::int as facts,
  (select count(distinct c.document_id) from public.kg_mentions m
    join public.kb_chunks c on c.id = m.chunk_id where m.entity_id = e.id)::int as documents
from public.kg_entities e;

-- Facts drawn from each document (rejected ones no longer count).
create view public.kg_document_stats with (security_invoker = true) as
select document_id, count(*)::int as facts
from public.kg_relations
where document_id is not null and status <> 'rejected'
group by document_id;

-- How much each class and each property is used: entities per class; facts per link, and
-- values per attribute.
create view public.kg_class_stats with (security_invoker = true) as
select class_id, count(*)::int as entities from public.kg_entities group by class_id;

create view public.kg_property_stats with (security_invoker = true) as
select property_id, count(*)::int as uses from public.kg_relations where status <> 'rejected' group by property_id
union all
select key, count(*)::int from public.kg_entities, jsonb_object_keys(attributes) as key group by key;

revoke all on public.kg_entity_stats, public.kg_document_stats, public.kg_class_stats, public.kg_property_stats from anon;
grant select on public.kg_entity_stats, public.kg_document_stats, public.kg_class_stats, public.kg_property_stats to authenticated;
-- The relation subject is the leading column of the unique fact index; objects have their own.
