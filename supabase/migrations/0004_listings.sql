-- Listings kept beside each record: a published book without its chapter text, and a project with
-- only each document's word count and whether it's research (toListing in lib/cloud/local-db.ts does
-- the same in the browser demo). Library pages, stats and the check before every save read these,
-- so none of them decompress a whole book or manuscript, or send one out of the database. Other
-- collections have no listing; the view falls back to the record itself.

create or replace function public.record_listing(p_collection text, p_data jsonb)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    -- Tests store collections under a prefix such as 'test_1a2b:published'.
    when (p_collection = 'published' or p_collection like '%:published') and jsonb_typeof(p_data -> 'chapters') = 'array' then
      jsonb_set(
        p_data,
        '{chapters}',
        coalesce(
          (
            select jsonb_agg(case when jsonb_typeof(chapter) = 'object' then chapter - 'html' else chapter end order by position)
            from jsonb_array_elements(p_data -> 'chapters') with ordinality as entry(chapter, position)
          ),
          '[]'::jsonb
        )
      )
    when (p_collection = 'projects' or p_collection like '%:projects') and jsonb_typeof(p_data #> '{project,documents}') = 'object' then
      jsonb_set(
        p_data,
        '{project,documents}',
        coalesce(
          (
            select jsonb_object_agg(key, jsonb_strip_nulls(jsonb_build_object('wordCount', document -> 'wordCount', 'research', document -> 'research')))
            from jsonb_each(p_data #> '{project,documents}') as entry(key, document)
          ),
          '{}'::jsonb
        )
      )
  end
$$;

-- The server writes as service_role, which works out each listing as it saves.
revoke execute on function public.record_listing(text, jsonb) from public, anon, authenticated;
grant execute on function public.record_listing(text, jsonb) to service_role;

-- Worked out once per write, so reading a listing never touches the record's text.
alter table public.records
  add column if not exists listing jsonb generated always as (public.record_listing(collection, data)) stored;

create or replace view public.record_listings
with (security_invoker = true) as
select collection, id, coalesce(listing, data) as data
from public.records;

revoke all on table public.record_listings from anon, authenticated;

-- A writer's projects and books, and the book published from a project, read as listings.
create index if not exists records_listing_owner_idx
  on public.records ((coalesce(listing, data) ->> 'ownerId'))
  where collection in ('projects', 'published');
create index if not exists records_listing_project_idx
  on public.records ((coalesce(listing, data) ->> 'projectId'))
  where collection = 'published';

-- What a writer and their friends have been up to, newest first.
create index if not exists records_activity_actor_idx
  on public.records ((data ->> 'actorId'), (data ->> 'createdAt') desc)
  where collection = 'activity';
