-- Indexes for groups with threads (lib/community/forum.ts). Feeds, member lists and moderation
-- queues are read a page at a time with ->> filters and a sort key, so each index below leads with
-- what a page filters on and ends with what it sorts by. Partial indexes keep them to one collection.

-- Group link names are unique, like handles.
create unique index if not exists records_group_slug_idx
  on public.records ((data ->> 'slug'))
  where collection = 'groups';

-- The groups directory: biggest first.
create index if not exists records_groups_size_idx
  on public.records ((data ->> 'memberKey') desc)
  where collection = 'groups';

-- A group's threads by Hot, New and Top.
create index if not exists records_threads_group_hot_idx
  on public.records ((data ->> 'groupId'), (data ->> 'state'), (data ->> 'hotKey') desc)
  where collection = 'threads';
create index if not exists records_threads_group_new_idx
  on public.records ((data ->> 'groupId'), (data ->> 'state'), (data ->> 'newKey') desc)
  where collection = 'threads';
create index if not exists records_threads_group_top_idx
  on public.records ((data ->> 'groupId'), (data ->> 'state'), (data ->> 'topKey') desc)
  where collection = 'threads';

-- Popular: threads anyone may read, by Hot and New.
create index if not exists records_threads_listed_hot_idx
  on public.records ((data ->> 'listed'), (data ->> 'state'), (data ->> 'hotKey') desc)
  where collection = 'threads';
create index if not exists records_threads_listed_new_idx
  on public.records ((data ->> 'listed'), (data ->> 'state'), (data ->> 'newKey') desc)
  where collection = 'threads';

-- How many threads and replies a writer posted lately (posting limits), and their keepsake counts.
create index if not exists records_threads_author_idx
  on public.records ((data ->> 'authorId'), (data ->> 'createdAt'))
  where collection = 'threads';
create index if not exists records_comments_author_idx
  on public.records ((data ->> 'authorId'), (data ->> 'createdAt'))
  where collection = 'threadComments';

-- A thread's replies, oldest first.
create index if not exists records_comments_thread_idx
  on public.records ((data ->> 'threadId'), (data ->> 'createdAt'))
  where collection = 'threadComments';

-- Upvotes: counting a thread's or reply's, and finding the viewer's own.
create index if not exists records_votes_target_idx
  on public.records ((data ->> 'targetId'))
  where collection = 'votes';
create index if not exists records_votes_user_idx
  on public.records ((data ->> 'userId'), (data ->> 'threadId'))
  where collection = 'votes';

-- A group's members in the order they joined, and its requests to join.
create index if not exists records_memberships_group_idx
  on public.records ((data ->> 'groupId'), (data ->> 'status'), (data ->> 'joinKey'))
  where collection = 'memberships';

-- Moderation queues and logs, newest first.
create index if not exists records_reports_status_idx
  on public.records ((data ->> 'status'), (data ->> 'groupId'), (data ->> 'createdAt') desc)
  where collection = 'reports';
create index if not exists records_mod_actions_group_idx
  on public.records ((data ->> 'groupId'), id desc)
  where collection = 'modActions';
