-- Advisors see only their own results, so saved analyses follow the same line: leaders read
-- every analysis; anyone else reads the ones they made and the ones about their own work.
drop policy "insights: read" on public.insight_reports;
create policy "insights: read" on public.insight_reports
  for select to authenticated using (
    public.can_approve()
    or created_by = auth.uid()
    or scope ->> 'person' = auth.uid()::text
  );
