-- SAVI Marketing Hub: initial schema
create extension if not exists vector with schema extensions;

-- Profiles -----------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  title text,
  bio text,
  signoff text,
  role text not null default 'advisor' check (role in ('advisor', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  );
$$;

-- The first person to sign up becomes the admin; everyone after is an advisor.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data ->> 'full_name',
    case when not exists (select 1 from public.profiles) then 'admin' else 'advisor' end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create policy "profiles: read own or admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Advisors may edit their details but never their own role.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (full_name, title, bio, signoff) on public.profiles to authenticated;

-- Content ------------------------------------------------------------------
create table public.content_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  channel text not null,
  title text not null,
  topic text,
  tone text,
  audience text,
  body text not null,
  status text not null default 'draft' check (status in ('draft', 'ready', 'scheduled', 'posted')),
  scheduled_for timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index content_items_user_idx on public.content_items (user_id, created_at desc);

alter table public.content_items enable row level security;

create policy "content: owner all" on public.content_items
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "content: admin read" on public.content_items
  for select to authenticated
  using (public.is_admin());

-- Knowledge base -----------------------------------------------------------
create table public.kb_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.kb_chunks (
  id bigint generated always as identity primary key,
  document_id uuid not null references public.kb_documents (id) on delete cascade,
  content text not null,
  embedding extensions.vector(1536) not null
);

create index kb_chunks_document_idx on public.kb_chunks (document_id);
create index kb_chunks_embedding_idx on public.kb_chunks
  using hnsw (embedding extensions.vector_cosine_ops);

alter table public.kb_documents enable row level security;
alter table public.kb_chunks enable row level security;

create policy "kb docs: read" on public.kb_documents
  for select to authenticated using (true);
create policy "kb docs: admin write" on public.kb_documents
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "kb chunks: read" on public.kb_chunks
  for select to authenticated using (true);
create policy "kb chunks: admin write" on public.kb_chunks
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create function public.match_kb_chunks(
  query_embedding extensions.vector(1536),
  match_count int default 6
)
returns table (id bigint, title text, content text, similarity float)
language sql
stable
set search_path = public, extensions
as $$
  select c.id, d.title, c.content, 1 - (c.embedding <=> query_embedding) as similarity
  from public.kb_chunks c
  join public.kb_documents d on d.id = c.document_id
  order by c.embedding <=> query_embedding
  limit match_count;
$$;
