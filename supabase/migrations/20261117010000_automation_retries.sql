-- Failed automation runs are tried again on the timer's next pass, up to three
-- tries in all (MAX_ATTEMPTS in src/lib/automations.ts). The unique
-- (automation_id, run_key) still means a finished occasion never runs twice.

alter table public.automation_runs
  add column attempts integer not null default 1 check (attempts >= 1);

-- Failures from before this change are left as they are rather than all
-- being retried at once.
update public.automation_runs set attempts = 3 where status = 'failed';

-- The timer looks up recent failed runs that have tries left.
create index automation_runs_retry_idx on public.automation_runs (status, at) where status = 'failed';
