-- Agents that could search the knowledge base can now also find things in the knowledge
-- graph, explore how they connect, and read the ontology. Appended once; agents that already
-- have a tool keep a single copy.
update public.agents a
set tools = a.tools || array(
  select t from unnest(array['find_entities', 'explore_entity', 'describe_ontology']::text[]) with ordinality as n(t, i)
  where not (t = any (a.tools))
  order by i
)
where 'search_knowledge_base' = any (a.tools)
  and not (array['find_entities', 'explore_entity', 'describe_ontology']::text[] <@ a.tools);
