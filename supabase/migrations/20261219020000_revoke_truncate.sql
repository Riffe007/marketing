-- Row-level security does not apply to TRUNCATE, REFERENCES or TRIGGER, and Supabase's
-- default grants give them to the API roles on every table. The API never sends them, but
-- anyone who could run SQL as those roles could empty a table (the audit trail included).
-- Take them away, now and for tables created later.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke truncate, references, trigger on tables from anon, authenticated;
