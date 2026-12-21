-- How far reading a document into the knowledge graph has got, saved after every part, so a
-- run that stops (for time, an error or a crash) carries on where it was rather than starting
-- again, and the Knowledge screen can show "4 of 9 parts read".
alter table public.kb_documents
  add column graph_parts integer not null default 0 check (graph_parts >= 0),
  add column graph_progress integer not null default 0 check (graph_progress >= 0);
