begin;
select plan(2);

-- No table in public can be emptied or wired up by the API roles, whatever its row rules.
select is(
  (select count(*)::int from pg_class t
   where t.relnamespace = 'public'::regnamespace and t.relkind in ('r', 'p')
     and (has_table_privilege('authenticated', t.oid, 'TRUNCATE')
       or has_table_privilege('anon', t.oid, 'TRUNCATE'))),
  0,
  'the API roles cannot truncate any table'
);
select is(
  (select count(*)::int from pg_class t
   where t.relnamespace = 'public'::regnamespace and t.relkind in ('r', 'p')
     and (has_table_privilege('authenticated', t.oid, 'TRIGGER')
       or has_table_privilege('authenticated', t.oid, 'REFERENCES'))),
  0,
  'the API roles cannot add triggers or references'
);

select * from finish();
rollback;
