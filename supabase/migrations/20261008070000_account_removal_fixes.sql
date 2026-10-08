-- Two fixes so that removing a person's account works cleanly.

-- 1. A results reading is only kept when the numbers themselves change. Before,
--    clearing "updated by" while an account was being removed counted as a
--    change and tried to record a reading for a piece that was already gone,
--    which blocked the removal.
drop trigger content_metrics_snapshot on public.content_metrics;

create trigger content_metrics_snapshot_insert
  after insert on public.content_metrics
  for each row execute function public.snapshot_content_metrics();

create trigger content_metrics_snapshot_update
  after update on public.content_metrics
  for each row
  when (
    (new.delivered, new.impressions, new.opens, new.clicks, new.engagements, new.conversions, new.unsubscribes, new.spend)
    is distinct from
    (old.delivered, old.impressions, old.opens, old.clicks, old.engagements, old.conversions, old.unsubscribes, old.spend)
  )
  execute function public.snapshot_content_metrics();

-- 2. The approval guard stops anyone rewriting who approved a piece. It must
--    still let the database clear that name when the approver's own account is
--    removed; before, it put the name back and blocked the removal.
create or replace function public.guard_content_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  was_cleared boolean;
  is_cleared boolean;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'in_review') then
      new.status := 'draft';
    end if;
    new.approved_by := null;
    new.approved_at := null;
    return new;
  end if;

  was_cleared := old.status in ('approved', 'posted');
  is_cleared := new.status in ('approved', 'posted');

  if was_cleared and old.status = 'approved'
     and (new.title is distinct from old.title or new.body is distinct from old.body) then
    new.status := 'draft';
    new.approved_by := null;
    new.approved_at := null;
    new.review_note := 'Edited after approval, so it needs approving again.';
    return new;
  end if;

  if is_cleared and not was_cleared then
    -- auth.uid() is null only for the server's own service role.
    if auth.uid() is not null and not public.can_approve() then
      raise exception 'Only an approver can approve content.' using errcode = '42501';
    end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif not is_cleared then
    new.approved_by := null;
    new.approved_at := null;
  else
    -- Keep the recorded approver, unless that account no longer exists.
    if exists (select 1 from public.profiles where id = old.approved_by) then
      new.approved_by := old.approved_by;
    else
      new.approved_by := null;
    end if;
    new.approved_at := old.approved_at;
  end if;

  if new.status = 'in_review' and old.status <> 'in_review' then
    new.submitted_at := now();
  end if;
  return new;
end;
$$;
