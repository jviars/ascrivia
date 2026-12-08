-- A circle with a bucket (lib/server/files.ts: Railway's Storage Buckets, or any S3-compatible storage)
-- keeps files' bytes there instead: images, and the books writers upload to read. Their rows stay here
-- with who added them, the type and the size, so the Usage screen still counts them, and `bytes` is
-- empty. A row with bytes is a file still in the database, which the housekeeping moves to the bucket
-- a few at a time once there is one.

alter table public.media_blobs alter column bytes drop not null;

-- What's still to move.
create index if not exists media_blobs_in_database_idx on public.media_blobs (id) where bytes is not null;
