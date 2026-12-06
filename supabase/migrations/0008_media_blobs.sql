-- Images writers add (avatars, banners, moodboards, covers, group pictures), kept in the circle's own
-- database: a circle has no separate file storage. Each image's record (who added it, its size on
-- screen, when) stays in public.records under 'media' like any other record; this table holds the
-- picture itself under the same id, with who added it and how many bytes it is, so the Usage screen
-- can say how much room images take and whose they are (lib/server/usage-queries.ts).

create table if not exists public.media_blobs (
  id text primary key,
  owner_id text,
  mime text not null,
  bytes bytea not null,
  size integer not null,
  created_at timestamptz not null default now()
);

-- Pictures are compressed already, so Postgres keeps them aside without trying to compress them again.
alter table public.media_blobs alter column bytes set storage external;

-- Everything one writer has added, for their share of the circle's storage and when their account goes.
create index if not exists media_blobs_owner_idx on public.media_blobs (owner_id);

-- Row level security with no policies, as for public.records (0001): only the server reads and
-- writes it.
alter table public.media_blobs enable row level security;
revoke all on table public.media_blobs from anon, authenticated;
