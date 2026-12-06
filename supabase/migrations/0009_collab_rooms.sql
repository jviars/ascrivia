-- What the writing rooms keep (server/rooms/store.ts): for each project written in together, the
-- room's document as a snapshot plus the edits made since, so a restart or a redeploy loses nothing
-- that was typed. Only the server reads and writes these, in a schema of their own that nothing in
-- front of the database is given access to.

create schema if not exists ascrivia_private;
revoke all on schema ascrivia_private from public;

create table if not exists ascrivia_private.collab_rooms (
  project_id text primary key,
  -- Whether the room has been filled from the saved project, and the newest revision saved to the
  -- account (lib/collab/protocol.ts). Neither goes back.
  seeded boolean not null default false,
  saved_revision double precision not null default 0,
  -- The whole document as one Yjs update, written when the room folds its edits together, and a
  -- count of those foldings, so a server can tell another one wrote it (during a deploy, two may
  -- hold the same room for a moment).
  snapshot bytea,
  snapshot_version integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists ascrivia_private.collab_room_updates (
  id bigserial primary key,
  project_id text not null references ascrivia_private.collab_rooms (project_id) on delete cascade,
  data bytea not null
);

create index if not exists collab_room_updates_room_idx on ascrivia_private.collab_room_updates (project_id, id);

revoke all on all tables in schema ascrivia_private from public;
revoke all on all sequences in schema ascrivia_private from public;

-- Where the sign-in service's roles exist (they always do in a circle's database), they get nothing
-- here either.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema ascrivia_private from anon';
    execute 'revoke all on all tables in schema ascrivia_private from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on schema ascrivia_private from authenticated';
    execute 'revoke all on all tables in schema ascrivia_private from authenticated';
  end if;
end
$$;
