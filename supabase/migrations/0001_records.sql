-- Ascrivia's server data. Each row is one record from a collection the app already knows
-- (users, projects, posts, shares, ...), the same shape the browser demo keeps in IndexedDB,
-- so the permission rules in lib/community/local-api.ts and lib/cloud/projects.ts run unchanged
-- on the server. Browsers never touch this table: only the app's server reads and writes it,
-- with the secret key, after checking who is asking.

create table if not exists public.records (
  collection text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

-- Lets "records in this collection whose data has ownerId = X" use an index.
create index if not exists records_data_idx on public.records using gin (data jsonb_path_ops);

-- Handles are unique across accounts.
create unique index if not exists records_user_handle_idx
  on public.records ((data ->> 'handle'))
  where collection = 'users';

-- Row level security with no policies: the publishable key in the browser can't read or write
-- anything here. The server's secret key bypasses it.
alter table public.records enable row level security;
revoke all on table public.records from anon, authenticated;

-- Published books without their chapter text, for listings that only need titles and counts.
create or replace view public.record_listings
with (security_invoker = true) as
select
  collection,
  id,
  case
    -- Tests store collections under a prefix such as 'test_1a2b:published'.
    when (collection = 'published' or collection like '%:published') and jsonb_typeof(data -> 'chapters') = 'array' then
      jsonb_set(
        data,
        '{chapters}',
        coalesce((select jsonb_agg(chapter - 'html') from jsonb_array_elements(data -> 'chapters') as chapter), '[]'::jsonb)
      )
    else data
  end as data
from public.records;

revoke all on table public.record_listings from anon, authenticated;

-- Saves a record only if nobody saved a newer revision in the meantime, in one step, so two
-- tabs saving at once can't silently overwrite each other.
create or replace function public.put_record_if_revision(
  p_collection text,
  p_id text,
  p_data jsonb,
  p_expected_revision integer
) returns boolean
language sql
security invoker
set search_path = ''
as $$
  with updated as (
    update public.records
    set data = p_data, updated_at = now()
    where collection = p_collection
      and id = p_id
      and (data ->> 'revision')::integer = p_expected_revision
    returning 1
  )
  select exists (select 1 from updated);
$$;

revoke execute on function public.put_record_if_revision(text, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.put_record_if_revision(text, text, jsonb, integer) to service_role;

-- Avatars, banners, moodboards and covers. Private: the server hands them out. Only where Supabase
-- Storage runs: a database without it has no storage schema, and skips this.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('media', 'media', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end
$$;
