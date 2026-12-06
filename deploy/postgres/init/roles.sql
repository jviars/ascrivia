-- From supabase/supabase docker/volumes/db (Apache-2.0), as Crewtavo has it, keeping only the roles a
-- circle signs in with: the sign-in service's own (supabase_auth_admin), and the two Supabase's setup
-- always has (authenticator, pgbouncer). Every role shares POSTGRES_PASSWORD, which the template
-- generates.
\set pgpass `echo "$POSTGRES_PASSWORD"`

ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER pgbouncer WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
