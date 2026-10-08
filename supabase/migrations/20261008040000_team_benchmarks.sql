-- Benchmarks change over time, so anyone on the team can keep them current.
-- Every change is recorded, with who made it, so nothing is lost by an edit.

drop policy "benchmarks: admin write" on public.benchmarks;
create policy "benchmarks: team write" on public.benchmarks
  for all to authenticated using (true) with check (true);

create table public.benchmark_history (
  id bigint generated always as identity primary key,
  channel_group text not null,
  metric text not null,
  value numeric(7, 3),          -- null when the benchmark was removed
  previous_value numeric(7, 3), -- null when it was first set
  source text,
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now()
);

alter table public.benchmark_history enable row level security;

create policy "benchmark history: read" on public.benchmark_history
  for select to authenticated using (true);

-- Stamps who changed a benchmark (so it cannot be claimed for someone else)
-- and writes the history row.
create function public.track_benchmark_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    insert into public.benchmark_history (channel_group, metric, value, previous_value, source, changed_by)
    values (old.channel_group, old.metric, null, old.value, old.source, auth.uid());
    return old;
  end if;

  new.updated_by := auth.uid();
  new.updated_at := now();
  if tg_op = 'INSERT' or new.value is distinct from old.value or new.source is distinct from old.source then
    insert into public.benchmark_history (channel_group, metric, value, previous_value, source, changed_by)
    values (new.channel_group, new.metric, new.value, case when tg_op = 'UPDATE' then old.value end, new.source, auth.uid());
  end if;
  return new;
end;
$$;

create trigger benchmarks_track
  before insert or update or delete on public.benchmarks
  for each row execute function public.track_benchmark_change();
