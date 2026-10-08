-- Chat, image and video apps

-- What each registered model is used for.
alter table public.llm_models
  add column kind text not null default 'chat' check (kind in ('chat', 'image', 'video'));

insert into public.llm_models (label, model_id, provider_id, kind)
select 'GPT Image 2 (OpenAI)', 'gpt-image-2', id, 'image' from public.llm_providers where preset = 'openai' limit 1;
insert into public.llm_models (label, model_id, provider_id, kind)
select 'Sora 2 (OpenAI)', 'sora-2', id, 'video' from public.llm_providers where preset = 'openai' limit 1;

-- Generated images and videos. Files live in the private "media" storage
-- bucket under a folder named after the owner's user id.
create table public.media_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  prompt text not null,
  model_label text,
  model_ref uuid references public.llm_models (id) on delete set null,
  status text not null default 'ready' check (status in ('processing', 'ready', 'failed')),
  storage_path text,
  job_id text,
  error text,
  created_at timestamptz not null default now()
);

create index media_items_user_idx on public.media_items (user_id, kind, created_at desc);

alter table public.media_items enable row level security;

create policy "media: owner all" on public.media_items
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "media: admin read" on public.media_items
  for select to authenticated
  using (public.is_admin());

insert into storage.buckets (id, name, public)
values ('media', 'media', false)
on conflict (id) do nothing;

create policy "media files: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "media files: add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "media files: remove own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
