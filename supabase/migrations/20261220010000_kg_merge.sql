-- Merging two entities that are the same thing (for example "VA" and "Department of Veterans
-- Affairs"). The source's facts, mentions, names and attributes move to the target, then the
-- source is removed. Runs as the caller (security invoker), so row level security limits it to
-- admins exactly like editing the graph by hand.
create function public.kg_merge_entities(source uuid, target uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  s public.kg_entities;
  t public.kg_entities;
  r public.kg_relations;
  prop public.onto_properties;
  new_subject uuid;
  new_object uuid;
  subject_class text;
  object_class text;
  existing bigint;
  merged_aliases text[];
  no_document constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if source is null or target is null then
    raise exception 'Choose the two things to merge.' using errcode = '22023';
  end if;
  if source = target then
    raise exception 'A thing cannot be merged into itself.' using errcode = '22023';
  end if;

  select * into s from public.kg_entities where id = source for update;
  if not found then
    raise exception 'The thing to merge no longer exists.' using errcode = 'P0002';
  end if;
  select * into t from public.kg_entities where id = target for update;
  if not found then
    raise exception 'The thing to merge into no longer exists.' using errcode = 'P0002';
  end if;

  -- Facts: re-point each one at the target. A fact that would link the target to itself,
  -- repeat one the target already has, or no longer fit the ontology for the target's class
  -- is dropped instead, so the merge never fails on the relation trigger.
  for r in
    select * from public.kg_relations where subject_id = source or object_id = source order by id
  loop
    new_subject := case when r.subject_id = source then target else r.subject_id end;
    new_object := case when r.object_id = source then target else r.object_id end;

    if new_subject = new_object then
      delete from public.kg_relations where id = r.id;
      continue;
    end if;

    select * into prop from public.onto_properties where id = r.property_id;
    select class_id into subject_class from public.kg_entities where id = new_subject;
    select class_id into object_class from public.kg_entities where id = new_object;
    if prop.kind <> 'object'
      or not public.onto_is_a(subject_class, prop.domain_id)
      or not public.onto_is_a(object_class, prop.range_id) then
      delete from public.kg_relations where id = r.id;
      continue;
    end if;

    select x.id into existing from public.kg_relations x
    where x.subject_id = new_subject and x.property_id = r.property_id and x.object_id = new_object
      and coalesce(x.document_id, no_document) = coalesce(r.document_id, no_document)
      and x.id <> r.id;
    if found then
      -- Keep a person's confirmation when the copy being dropped had one.
      if r.status = 'confirmed' then
        update public.kg_relations
        set status = 'confirmed', reviewed_by = r.reviewed_by, reviewed_at = r.reviewed_at
        where id = existing and status = 'extracted';
      end if;
      delete from public.kg_relations where id = r.id;
      continue;
    end if;

    update public.kg_relations set subject_id = new_subject, object_id = new_object where id = r.id;
  end loop;

  -- Passages that mention the source now mention the target.
  insert into public.kg_mentions (chunk_id, entity_id)
  select m.chunk_id, target from public.kg_mentions m where m.entity_id = source
  on conflict do nothing;

  -- Names: the target's aliases, then the source's aliases and its name, without the target's
  -- own name, blanks or case-insensitive repeats, keeping the first 20.
  select coalesce(array_agg(a order by ord), '{}') into merged_aliases
  from (
    select distinct on (lower(btrim(a))) btrim(a) as a, ord
    from unnest(t.aliases || s.aliases || array[s.name]) with ordinality as u(a, ord)
    where btrim(a) <> '' and lower(btrim(a)) <> lower(btrim(t.name))
    order by lower(btrim(a)), ord
  ) names;
  merged_aliases := merged_aliases[1:20];

  update public.kg_entities set
    aliases = merged_aliases,
    description = case when coalesce(btrim(t.description), '') = '' then s.description else t.description end,
    -- The target's values win; the source's are only kept where the target's class allows them.
    attributes = coalesce((
      select jsonb_object_agg(e.key, e.value)
      from jsonb_each(s.attributes) e
      join public.onto_properties p on p.id = e.key and p.kind = 'data'
      where public.onto_is_a(t.class_id, p.domain_id)
    ), '{}'::jsonb) || t.attributes,
    status = case when s.status = 'confirmed' then 'confirmed' else t.status end
  where id = target;

  delete from public.kg_entities where id = source;
  -- Row level security hides rows instead of raising, so a caller who may not change the graph
  -- would otherwise "succeed" without anything happening. Undo everything instead.
  if not found then
    raise exception 'Only admins can merge things in the knowledge graph.' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function public.kg_merge_entities(uuid, uuid) from public, anon;
grant execute on function public.kg_merge_entities(uuid, uuid) to authenticated, service_role;
