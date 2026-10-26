-- MCP apps that sign in through the app's own page (OAuth), such as Canva and Google Drive,
-- as well as those that take a key. The sign-in itself is kept in encrypted storage.
alter table public.mcp_servers
  add column auth_type text not null default 'key' check (auth_type in ('key', 'oauth')),
  add column oauth_scope text;
