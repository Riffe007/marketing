-- Knowledge graph: an ontology (the kinds of things SAVI's knowledge is about and how they
-- may relate), the facts drawn from the knowledge base that follow it, and the searches
-- agents use: hybrid text search over passages, similarity search over entities, and graph
-- traversal around an entity.
--
-- Postgres is the graph store: entities are nodes, kg_relations are typed edges (subject,
-- property, object), and the ontology's domain and range rules are enforced by a trigger, so
-- the graph can never hold a fact the ontology does not allow. Every class and property can
-- carry an equivalent IRI (schema.org, SKOS), so the graph exports cleanly as RDF.

-- Ontology: classes -----------------------------------------------------------------------------
create table public.onto_classes (
  id text primary key check (id ~ '^[A-Z][A-Za-z0-9]{1,60}$'),
  label text not null check (length(label) between 1 and 80),
  definition text not null check (length(definition) between 1 and 1000),
  parent_id text references public.onto_classes (id) on update cascade on delete restrict,
  equivalent_iri text check (equivalent_iri is null or equivalent_iri ~ '^https?://'),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null,
  check (parent_id is distinct from id)
);
create index onto_classes_parent_idx on public.onto_classes (parent_id);

-- Ontology: properties. Object properties link two entities; data properties hold a value
-- (a date, a web address, text) on one entity.
create table public.onto_properties (
  id text primary key check (id ~ '^[a-z][A-Za-z0-9]{1,60}$'),
  kind text not null check (kind in ('object', 'data')),
  label text not null check (length(label) between 1 and 80),
  -- How the link reads from the object's side, e.g. "offers" for "offered by".
  inverse_label text check (inverse_label is null or length(inverse_label) between 1 and 80),
  definition text not null check (length(definition) between 1 and 1000),
  domain_id text not null references public.onto_classes (id) on update cascade on delete restrict,
  range_id text references public.onto_classes (id) on update cascade on delete restrict,
  datatype text check (datatype in ('text', 'date', 'url', 'number')),
  is_symmetric boolean not null default false,
  equivalent_iri text check (equivalent_iri is null or equivalent_iri ~ '^https?://'),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null,
  check ((kind = 'object' and range_id is not null and datatype is null) or (kind = 'data' and range_id is null and datatype is not null)),
  check (not is_symmetric or kind = 'object')
);

-- True when `child` is `ancestor` or one of its subclasses.
create function public.onto_is_a(child text, ancestor text)
returns boolean
language sql
stable
set search_path = public
as $$
  with recursive up(id, depth) as (
    select child, 0
    union all
    select c.parent_id, up.depth + 1 from public.onto_classes c join up on c.id = up.id
    where c.parent_id is not null and up.depth < 32
  )
  select exists (select 1 from up where id = ancestor);
$$;

-- A class may not become its own ancestor.
create function public.guard_onto_class()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.parent_id is not null and public.onto_is_a(new.parent_id, new.id) then
    raise exception 'A class cannot be placed under one of its own subclasses.' using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger onto_classes_guard before insert or update on public.onto_classes
  for each row execute function public.guard_onto_class();

-- Knowledge base: graph status per document, and keyword search over passages -----------------
alter table public.kb_documents
  add column graph_status text not null default 'pending' check (graph_status in ('pending', 'running', 'done', 'failed')),
  add column graph_error text,
  add column graph_attempts integer not null default 0,
  add column graph_claimed_at timestamptz,
  add column graph_updated_at timestamptz;
create index kb_documents_graph_pending_idx on public.kb_documents (created_at) where graph_status in ('pending', 'running');

alter table public.kb_chunks
  add column fts tsvector generated always as (to_tsvector('english', content)) stored;
create index kb_chunks_fts_idx on public.kb_chunks using gin (fts);

-- Graph: entities ---------------------------------------------------------------------------
create table public.kg_entities (
  id uuid primary key default gen_random_uuid(),
  class_id text not null references public.onto_classes (id) on update cascade on delete restrict,
  name text not null check (length(name) between 1 and 200),
  aliases text[] not null default '{}' check (cardinality(aliases) <= 20),
  description text check (description is null or length(description) <= 2000),
  -- Data property values, keyed by property id; checked against the ontology by the trigger.
  attributes jsonb not null default '{}' check (jsonb_typeof(attributes) = 'object'),
  embedding extensions.vector(1536),
  -- Extracted by the AI until an admin confirms it.
  status text not null default 'extracted' check (status in ('extracted', 'confirmed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null
);
-- One entity per name within a class (case does not matter).
create unique index kg_entities_class_name_idx on public.kg_entities (class_id, lower(name));
create index kg_entities_embedding_idx on public.kg_entities using hnsw (embedding extensions.vector_cosine_ops);
create index kg_entities_name_fts_idx on public.kg_entities using gin (to_tsvector('simple', name));
-- Exact alias lookups when matching a newly extracted name to an existing entity.
create index kg_entities_aliases_idx on public.kg_entities using gin (aliases);

create function public.guard_kg_entity()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  key text;
  prop record;
begin
  for key in select jsonb_object_keys(new.attributes) loop
    select * into prop from public.onto_properties where id = key;
    if not found or prop.kind <> 'data' then
      raise exception 'The ontology has no attribute "%".', key using errcode = '23514';
    end if;
    if not public.onto_is_a(new.class_id, prop.domain_id) then
      raise exception 'A % cannot have "%".', new.class_id, prop.label using errcode = '23514';
    end if;
  end loop;
  new.updated_at := now();
  return new;
end;
$$;
create trigger kg_entities_guard before insert or update on public.kg_entities
  for each row execute function public.guard_kg_entity();

-- Graph: facts (edges) ------------------------------------------------------------------------
create table public.kg_relations (
  id bigint generated always as identity primary key,
  subject_id uuid not null references public.kg_entities (id) on delete cascade,
  property_id text not null references public.onto_properties (id) on update cascade on delete restrict,
  object_id uuid not null references public.kg_entities (id) on delete cascade,
  status text not null default 'extracted' check (status in ('extracted', 'confirmed', 'rejected')),
  confidence real check (confidence is null or confidence between 0 and 1),
  -- The words in the source that state the fact.
  evidence text check (evidence is null or length(evidence) <= 1000),
  -- Where it came from; null for facts an admin entered by hand.
  document_id uuid references public.kb_documents (id) on delete cascade,
  chunk_id bigint references public.kb_chunks (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  check (subject_id <> object_id)
);
-- The same fact from the same source is kept once (a rejected one stays rejected on re-extraction).
create unique index kg_relations_fact_idx on public.kg_relations
  (subject_id, property_id, object_id, coalesce(document_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index kg_relations_object_idx on public.kg_relations (object_id);
create index kg_relations_document_idx on public.kg_relations (document_id);
create index kg_relations_review_idx on public.kg_relations (created_at desc) where status = 'extracted';

-- Facts must follow the ontology: the subject must be of the property's domain and the object
-- of its range (or a subclass of either).
create function public.guard_kg_relation()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  prop record;
  subject_class text;
  object_class text;
begin
  select * into prop from public.onto_properties where id = new.property_id;
  if prop.kind <> 'object' then
    raise exception '"%" holds a value, not a link between two things.', prop.label using errcode = '23514';
  end if;
  select class_id into subject_class from public.kg_entities where id = new.subject_id;
  select class_id into object_class from public.kg_entities where id = new.object_id;
  if not public.onto_is_a(subject_class, prop.domain_id) or not public.onto_is_a(object_class, prop.range_id) then
    raise exception '"%" links % to %; this fact links % to %.', prop.label, prop.domain_id, prop.range_id, subject_class, object_class
      using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger kg_relations_guard before insert or update of subject_id, property_id, object_id on public.kg_relations
  for each row execute function public.guard_kg_relation();

-- Which passages mention which entities: grounds every entity in the source text.
create table public.kg_mentions (
  chunk_id bigint not null references public.kb_chunks (id) on delete cascade,
  entity_id uuid not null references public.kg_entities (id) on delete cascade,
  primary key (chunk_id, entity_id)
);
create index kg_mentions_entity_idx on public.kg_mentions (entity_id);

-- Access: everyone active reads; admins change the ontology and the graph. Extraction runs on
-- the server with the service role.
alter table public.onto_classes enable row level security;
alter table public.onto_properties enable row level security;
alter table public.kg_entities enable row level security;
alter table public.kg_relations enable row level security;
alter table public.kg_mentions enable row level security;

create policy "ontology classes: read" on public.onto_classes for select to authenticated using (true);
create policy "ontology classes: admin write" on public.onto_classes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "ontology properties: read" on public.onto_properties for select to authenticated using (true);
create policy "ontology properties: admin write" on public.onto_properties for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "entities: read" on public.kg_entities for select to authenticated using (true);
create policy "entities: admin write" on public.kg_entities for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "facts: read" on public.kg_relations for select to authenticated using (true);
create policy "facts: admin write" on public.kg_relations for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "mentions: read" on public.kg_mentions for select to authenticated using (true);
create policy "mentions: admin write" on public.kg_mentions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "active accounts only" on public.onto_classes
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
create policy "active accounts only" on public.onto_properties
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
create policy "active accounts only" on public.kg_entities
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
create policy "active accounts only" on public.kg_relations
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());
create policy "active accounts only" on public.kg_mentions
  as restrictive for all to authenticated using (public.is_active()) with check (public.is_active());

revoke truncate, references, trigger on public.onto_classes, public.onto_properties, public.kg_entities,
  public.kg_relations, public.kg_mentions from anon, authenticated;

-- Searches -----------------------------------------------------------------------------------

-- Passages by meaning and by keywords together, merged by reciprocal rank fusion, so an exact
-- name ("GI Bill", "DD-214") is found even when the embedding misses it. With `entity_ids`,
-- passages that mention those entities rank higher.
create function public.search_kb_hybrid(
  query_embedding extensions.vector(1536),
  query_text text,
  match_count int default 8,
  entity_ids uuid[] default null
)
returns table (id bigint, document_id uuid, title text, content text, similarity float, score float)
language sql
stable
set search_path = public, extensions
as $$
  with semantic as (
    select c.id, row_number() over (order by c.embedding <=> query_embedding) as rank
    from public.kb_chunks c
    order by c.embedding <=> query_embedding
    limit greatest(match_count, 1) * 5
  ),
  keyword as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q) desc) as rank
    from public.kb_chunks c, websearch_to_tsquery('english', coalesce(query_text, '')) q
    where c.fts @@ q
    order by ts_rank_cd(c.fts, q) desc
    limit greatest(match_count, 1) * 5
  ),
  linked as (
    select distinct m.chunk_id as id from public.kg_mentions m
    where entity_ids is not null and m.entity_id = any (entity_ids)
  ),
  fused as (
    select coalesce(s.id, k.id) as id,
      coalesce(1.0 / (60 + s.rank), 0) + coalesce(1.0 / (60 + k.rank), 0) as rrf
    from semantic s full outer join keyword k on k.id = s.id
  )
  select c.id, c.document_id, d.title, c.content,
    1 - (c.embedding <=> query_embedding) as similarity,
    f.rrf + case when l.id is not null then 1.0 / 60 else 0 end as score
  from fused f
  join public.kb_chunks c on c.id = f.id
  join public.kb_documents d on d.id = c.document_id
  left join linked l on l.id = c.id
  order by score desc
  limit match_count;
$$;

-- Entities by meaning, optionally only of some classes (subclasses included).
create function public.match_kg_entities(
  query_embedding extensions.vector(1536),
  match_count int default 8,
  class_ids text[] default null,
  min_similarity float default 0.3
)
returns table (id uuid, class_id text, name text, aliases text[], description text, status text, similarity float)
language sql
stable
set search_path = public, extensions
as $$
  select e.id, e.class_id, e.name, e.aliases, e.description, e.status, 1 - (e.embedding <=> query_embedding) as similarity
  from public.kg_entities e
  where e.embedding is not null
    and (class_ids is null or exists (select 1 from unnest(class_ids) c where public.onto_is_a(e.class_id, c)))
    and 1 - (e.embedding <=> query_embedding) >= min_similarity
  order by e.embedding <=> query_embedding
  limit match_count;
$$;

-- The facts around an entity, out to `depth` links in either direction, nearest first.
-- Rejected facts are never followed.
create function public.kg_neighbourhood(entity uuid, depth int default 1, max_facts int default 60)
returns table (
  relation_id bigint, hop int,
  subject_id uuid, subject_name text, subject_class text,
  property_id text, property_label text,
  object_id uuid, object_name text, object_class text,
  status text, confidence real, evidence text, document_id uuid, document_title text
)
language sql
stable
set search_path = public
as $$
  with recursive walk(entity_id, hop, path) as (
    select entity, 0, array[entity]
    union all
    select case when r.subject_id = w.entity_id then r.object_id else r.subject_id end, w.hop + 1,
      w.path || case when r.subject_id = w.entity_id then r.object_id else r.subject_id end
    from walk w
    join public.kg_relations r on (r.subject_id = w.entity_id or r.object_id = w.entity_id) and r.status <> 'rejected'
    where w.hop < least(greatest(depth, 1), 3)
      and not (case when r.subject_id = w.entity_id then r.object_id else r.subject_id end) = any (w.path)
  ),
  reached as (
    select entity_id, min(hop) as hop from walk group by entity_id
  ),
  facts as (
    select distinct on (r.id) r.*, least(rs.hop, ro.hop) + 1 as hop
    from public.kg_relations r
    join reached rs on rs.entity_id = r.subject_id
    join reached ro on ro.entity_id = r.object_id
    where r.status <> 'rejected' and least(rs.hop, ro.hop) < least(greatest(depth, 1), 3)
    order by r.id
  )
  select f.id, f.hop,
    s.id, s.name, s.class_id,
    p.id, p.label,
    o.id, o.name, o.class_id,
    f.status, f.confidence, f.evidence, f.document_id, d.title
  from facts f
  join public.kg_entities s on s.id = f.subject_id
  join public.kg_entities o on o.id = f.object_id
  join public.onto_properties p on p.id = f.property_id
  left join public.kb_documents d on d.id = f.document_id
  order by f.hop, f.status = 'confirmed' desc, f.confidence desc nulls last
  limit least(greatest(max_facts, 1), 300);
$$;

-- Documents waiting for their facts to be drawn out, for the scheduler. A claim older than
-- 15 minutes counts as abandoned. Server only.
create function public.claim_graph_documents(max_items int default 2, max_attempts int default 3)
returns setof public.kb_documents
language sql
security definer
set search_path = public
as $$
  update public.kb_documents d
  set graph_status = 'running', graph_claimed_at = now(), graph_attempts = d.graph_attempts + 1
  where d.id in (
    select id from public.kb_documents
    where graph_attempts < max_attempts
      and (graph_status = 'pending' or (graph_status = 'running' and graph_claimed_at < now() - interval '15 minutes'))
    order by created_at
    limit max_items
    for update skip locked
  )
  returning d.*;
$$;
revoke execute on function public.claim_graph_documents(int, int) from public, anon, authenticated;
grant execute on function public.claim_graph_documents(int, int) to service_role;

-- Extracted entities left with no facts and no mentions (their document was removed or
-- re-read) are removed; confirmed ones stay. Server only.
create function public.kg_prune_orphans()
returns integer
language sql
security definer
set search_path = public
as $$
  with gone as (
    delete from public.kg_entities e
    where e.status = 'extracted'
      and not exists (select 1 from public.kg_relations r where r.subject_id = e.id or r.object_id = e.id)
      and not exists (select 1 from public.kg_mentions m where m.entity_id = e.id)
    returning 1
  )
  select count(*)::int from gone;
$$;
revoke execute on function public.kg_prune_orphans() from public, anon, authenticated;
grant execute on function public.kg_prune_orphans() to service_role;

-- SAVI's starting ontology ---------------------------------------------------------------------
-- What SAVI's knowledge is about: the offerings (SAVI's programs and the benefits it helps
-- people reach), who they are for and what they require, who provides them, and the events,
-- topics and resources around them. Admins can extend it under Knowledge.
insert into public.onto_classes (id, label, definition, parent_id, equivalent_iri, updated_by) values
  ('Thing', 'Thing', 'Anything the knowledge base is about. Every other class sits under this one.', null, 'http://www.w3.org/2002/07/owl#Thing', null),
  ('Organization', 'Organization', 'A group with a name: a nonprofit, company, agency, school or unit.', 'Thing', 'https://schema.org/Organization', null),
  ('GovernmentAgency', 'Government agency', 'A public body that runs or decides on benefits and services, such as the VA or the Department of Labor.', 'Organization', 'https://schema.org/GovernmentOrganization', null),
  ('MilitaryBranch', 'Military branch', 'A branch of the armed forces, such as the Army, Navy, Air Force, Marine Corps, Coast Guard, Space Force or National Guard.', 'Organization', null, null),
  ('Employer', 'Employer', 'An organization that hires, for example one that recruits Veterans.', 'Organization', null, null),
  ('EducationProvider', 'Education provider', 'A school, college, training provider or apprenticeship program.', 'Organization', 'https://schema.org/EducationalOrganization', null),
  ('Person', 'Person', 'A named person in a public role, such as SAVI staff, board members or speakers. Never a client or a private individual.', 'Thing', 'https://schema.org/Person', null),
  ('Offering', 'Offering', 'Something people can use or apply for: a program or a benefit.', 'Thing', 'https://schema.org/Service', null),
  ('Program', 'Program', 'A program, service or workshop that SAVI or a partner runs.', 'Offering', 'https://schema.org/Service', null),
  ('Benefit', 'Benefit', 'A government or other benefit people may be entitled to, such as the GI Bill, disability compensation or VA health care.', 'Offering', 'https://schema.org/GovernmentService', null),
  ('EligibilityCriterion', 'Eligibility criterion', 'A condition someone must meet to use an offering, such as length of service, discharge status or a disability rating.', 'Thing', null, null),
  ('Audience', 'Audience', 'A group of people an offering or message is for, such as transitioning service members, Veterans, spouses or caregivers.', 'Thing', 'https://schema.org/Audience', null),
  ('Event', 'Event', 'Something happening at a time: a workshop session, webinar, fair or fundraiser.', 'Thing', 'https://schema.org/Event', null),
  ('Observance', 'Observance', 'A day or month of recognition, such as Veterans Day or Military Appreciation Month.', 'Thing', null, null),
  ('Place', 'Place', 'A location: a city, base, region or venue.', 'Thing', 'https://schema.org/Place', null),
  ('Topic', 'Topic', 'A subject area, such as resume writing, mental health or financial readiness.', 'Thing', 'http://www.w3.org/2004/02/skos/core#Concept', null),
  ('Resource', 'Resource', 'A document, guide, form or website people can use.', 'Thing', 'https://schema.org/CreativeWork', null),
  ('Step', 'Step', 'One step in applying for or using an offering, such as gathering a DD-214 or filing a claim.', 'Thing', 'https://schema.org/HowToStep', null);

insert into public.onto_properties (id, kind, label, inverse_label, definition, domain_id, range_id, datatype, is_symmetric, equivalent_iri, updated_by) values
  ('offeredBy', 'object', 'offered by', 'offers', 'The organization that runs or provides the offering.', 'Offering', 'Organization', null, false, 'https://schema.org/provider', null),
  ('administeredBy', 'object', 'administered by', 'administers', 'The government agency that decides on or pays the benefit.', 'Benefit', 'GovernmentAgency', null, false, null, null),
  ('serves', 'object', 'serves', 'served by', 'An audience the offering is meant for.', 'Offering', 'Audience', null, false, 'https://schema.org/audience', null),
  ('requires', 'object', 'requires', 'required by', 'A condition someone must meet to use the offering.', 'Offering', 'EligibilityCriterion', null, false, null, null),
  ('hasStep', 'object', 'has step', 'step of', 'A step in applying for or using the offering.', 'Offering', 'Step', null, false, 'https://schema.org/step', null),
  ('needsResource', 'object', 'needs', 'needed for', 'A document or form a step or offering needs, such as a DD-214.', 'Thing', 'Resource', null, false, null, null),
  ('helpsWith', 'object', 'helps with', 'helped by', 'A topic the offering helps people with.', 'Offering', 'Topic', null, false, null, null),
  ('preparesFor', 'object', 'prepares for', 'prepared for by', 'An offering that leads on to another, such as a workshop that prepares people to use a benefit.', 'Offering', 'Offering', null, false, null, null),
  ('partOf', 'object', 'part of', 'includes', 'The program an event or a smaller offering belongs to.', 'Thing', 'Program', null, false, 'https://schema.org/isPartOf', null),
  ('organizedBy', 'object', 'organized by', 'organizes', 'Who runs the event.', 'Event', 'Organization', null, false, 'https://schema.org/organizer', null),
  ('locatedIn', 'object', 'located in', 'location of', 'Where something is or takes place.', 'Thing', 'Place', null, false, 'https://schema.org/location', null),
  ('partnersWith', 'object', 'partners with', 'partners with', 'Two organizations that work together.', 'Organization', 'Organization', null, true, null, null),
  ('worksFor', 'object', 'works for', 'employs', 'The organization a person works or volunteers for.', 'Person', 'Organization', null, false, 'https://schema.org/worksFor', null),
  ('hasTopic', 'object', 'is about', 'covered by', 'A topic something is about.', 'Thing', 'Topic', null, false, 'https://schema.org/about', null),
  ('narrowerThan', 'object', 'narrower than', 'broader than', 'A topic that sits inside a broader one.', 'Topic', 'Topic', null, false, 'http://www.w3.org/2004/02/skos/core#broader', null),
  ('honors', 'object', 'honors', 'honored by', 'The audience an observance recognises.', 'Observance', 'Audience', null, false, null, null),
  ('publishedBy', 'object', 'published by', 'publishes', 'Who publishes the resource.', 'Resource', 'Organization', null, false, 'https://schema.org/publisher', null),
  ('describes', 'object', 'describes', 'described in', 'What the resource explains.', 'Resource', 'Thing', null, false, 'https://schema.org/about', null),
  ('relatedTo', 'object', 'related to', 'related to', 'A connection that no more specific link describes.', 'Thing', 'Thing', null, true, 'http://www.w3.org/2004/02/skos/core#related', null),
  ('url', 'data', 'web address', null, 'Its official web page.', 'Thing', null, 'url', false, 'https://schema.org/url', null),
  ('startDate', 'data', 'starts', null, 'When the event begins.', 'Event', null, 'date', false, 'https://schema.org/startDate', null),
  ('endDate', 'data', 'ends', null, 'When the event ends.', 'Event', null, 'date', false, 'https://schema.org/endDate', null),
  ('observedOn', 'data', 'observed on', null, 'When the observance falls, as words (for example "November 11" or "the last Monday in May").', 'Observance', null, 'text', false, null, null),
  ('cost', 'data', 'cost', null, 'What it costs to take part, in words (for example "Free").', 'Offering', null, 'text', false, null, null);
