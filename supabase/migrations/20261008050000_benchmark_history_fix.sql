-- Record benchmark history after the change has actually happened. Recording
-- it beforehand logged a phantom "first set" entry every time an existing
-- benchmark was updated, because an update arrives as insert-or-update.

drop trigger benchmarks_track on public.benchmarks;
drop function public.track_benchmark_change();

create function public.stamp_benchmark()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;

create function public.record_benchmark_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    insert into public.benchmark_history (channel_group, metric, value, previous_value, source, changed_by)
    values (old.channel_group, old.metric, null, old.value, old.source, auth.uid());
  elsif tg_op = 'INSERT' then
    insert into public.benchmark_history (channel_group, metric, value, previous_value, source, changed_by)
    values (new.channel_group, new.metric, new.value, null, new.source, auth.uid());
  elsif new.value is distinct from old.value or new.source is distinct from old.source then
    insert into public.benchmark_history (channel_group, metric, value, previous_value, source, changed_by)
    values (new.channel_group, new.metric, new.value, old.value, new.source, auth.uid());
  end if;
  return null;
end;
$$;

create trigger benchmarks_stamp
  before insert or update on public.benchmarks
  for each row execute function public.stamp_benchmark();

create trigger benchmarks_record
  after insert or update or delete on public.benchmarks
  for each row execute function public.record_benchmark_change();
