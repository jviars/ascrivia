-- Indexes for things kept a while after they're deleted (lib/grace-periods.ts). Nothing needs them to
-- work; they keep the scheduled run (app/api/serials/tick) and the publish screen from reading every row.

-- Books taken out of the Library: by project (publishing again), by writer, and the oldest first.
create index if not exists records_unpublished_project_idx
  on public.records ((data ->> 'projectId'))
  where collection = 'unpublished';
create index if not exists records_unpublished_owner_idx
  on public.records ((data ->> 'ownerId'))
  where collection = 'unpublished';
create index if not exists records_unpublished_at_idx
  on public.records ((data ->> 'unpublishedAt'))
  where collection = 'unpublished';

-- Accounts their writers deleted, waiting to go for good.
create index if not exists records_users_deletion_idx
  on public.records ((data ->> 'deletionScheduledFor'))
  where collection = 'users' and (data ->> 'deletionScheduledFor') is not null;
