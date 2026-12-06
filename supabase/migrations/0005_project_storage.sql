-- Projects kept in pieces (lib/cloud/project-storage.ts): the project's own record holds everything
-- but its pages, each page is a 'projectDocs' record, and each snapshot of a page is a 'snapshots'
-- record. A save then writes only the pages that changed, and a page's history never travels with it.

-- Changes one record and writes or removes others in one transaction, so a save's pages and the
-- project's revision always land together. p_patch sets top-level fields on the stored record (the
-- rest stay as stored), only while its revision is p_if_revision when that's given; p_create inserts
-- a whole new record only if there isn't one. p_writes is a list of {op: 'put', collection, id, data}
-- and {op: 'delete', collection, id}. Returns false, changing nothing, when the record isn't there
-- (or is, for p_create) or has moved past p_if_revision.
create or replace function public.commit_records(
  p_collection text,
  p_id text,
  p_patch jsonb,
  p_create jsonb,
  p_if_revision integer,
  p_writes jsonb
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_create is not null then
    insert into public.records (collection, id, data, updated_at)
    values (p_collection, p_id, p_create, now())
    on conflict (collection, id) do nothing;
  else
    update public.records
    set data = data || coalesce(p_patch, '{}'::jsonb), updated_at = now()
    where collection = p_collection
      and id = p_id
      and (p_if_revision is null or (data ->> 'revision')::integer = p_if_revision);
  end if;
  if not found then
    return false;
  end if;

  delete from public.records as r
  using jsonb_array_elements(coalesce(p_writes, '[]'::jsonb)) as w
  where w ->> 'op' = 'delete'
    and r.collection = w ->> 'collection'
    and r.id = w ->> 'id';

  insert into public.records (collection, id, data, updated_at)
  select w ->> 'collection', w ->> 'id', w -> 'data', now()
  from jsonb_array_elements(coalesce(p_writes, '[]'::jsonb)) as w
  where w ->> 'op' = 'put'
  on conflict (collection, id) do update set data = excluded.data, updated_at = excluded.updated_at;

  return true;
end;
$$;

revoke execute on function public.commit_records(text, text, jsonb, jsonb, integer, jsonb) from public, anon, authenticated;
grant execute on function public.commit_records(text, text, jsonb, jsonb, integer, jsonb) to service_role;

-- Listings (0004) keep each page's hash too, which a save checks unchanged pages against, and leave
-- out a snapshot's text. toListing in lib/cloud/local-db.ts does the same in the browser demo.
-- Existing rows keep the listing they were written with until they're next written; the projects
-- that predate this hold their pages inside and are rewritten when first opened.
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
            select jsonb_object_agg(
              key,
              jsonb_strip_nulls(jsonb_build_object('wordCount', document -> 'wordCount', 'research', document -> 'research', 'hash', document -> 'hash'))
            )
            from jsonb_each(p_data #> '{project,documents}') as entry(key, document)
          ),
          '{}'::jsonb
        )
      )
    when p_collection = 'snapshots' or p_collection like '%:snapshots' then
      p_data - 'content'
  end
$$;

revoke execute on function public.record_listing(text, jsonb) from public, anon, authenticated;
grant execute on function public.record_listing(text, jsonb) to service_role;

-- A project's pages, read together when it opens, a page at a time by id.
create index if not exists records_project_docs_idx
  on public.records ((data ->> 'projectId'), id)
  where collection = 'projectDocs';

-- A page's history, newest first, read as listings (without the text).
create index if not exists records_snapshots_page_idx
  on public.records ((coalesce(listing, data) ->> 'projectId'), (coalesce(listing, data) ->> 'documentId'), (coalesce(listing, data) ->> 'createdAt') desc)
  where collection = 'snapshots';

-- Every snapshot of a project, text and all, for a backup.
create index if not exists records_snapshots_project_idx
  on public.records ((data ->> 'projectId'), id)
  where collection = 'snapshots';

-- The index for "records whose data contains ..." (0001) covered every value in every record,
-- manuscripts included, so each save rewrote thousands of its entries. Nothing searches inside
-- projects, their pages or their snapshots that way (they're read by id, or with the ->> indexes
-- above and in 0004), so it leaves them out.
-- The condition is three separate <> on purpose: Postgres can tell that collection = 'shares' meets
-- them, so lookups elsewhere keep using the index, but not that it meets "not in (...)".
drop index if exists public.records_data_idx;
create index if not exists records_data_idx
  on public.records using gin (data jsonb_path_ops)
  where collection <> 'projects' and collection <> 'projectDocs' and collection <> 'snapshots';
