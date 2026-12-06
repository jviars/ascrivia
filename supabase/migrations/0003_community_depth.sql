-- Indexes for what groups gained after threads (lib/community/forum*.ts): roles and filters, held
-- posts, paged replies, following and saving, invites, messages to moderators, notes, the critique
-- exchange, beta readers, group sprints and pages, and Ascrivia's team and settings. Like 0002, each
-- index leads with what a page filters on and ends with what it sorts by, and partial indexes keep
-- each to one collection. Ascrivia's team (siteRoles) and settings (siteSettings) are rows in
-- public.records like everything else, behind the same row level security: only the server reads
-- or writes them.

-- Searching inside a group, and the groups directory, by words anywhere in the text.
create extension if not exists pg_trgm with schema extensions;

create index if not exists records_threads_search_idx
  on public.records using gin ((data ->> 'searchText') extensions.gin_trgm_ops)
  where collection = 'threads';
create index if not exists records_groups_search_idx
  on public.records using gin ((data ->> 'searchText') extensions.gin_trgm_ops)
  where collection = 'groups';

/* ---------- threads ---------------------------------------------------- */

-- Popular, without mature groups for writers who haven't opted in, by Hot, New and Top.
create index if not exists records_threads_popular_hot_idx
  on public.records ((data ->> 'listed'), (data ->> 'state'), (data ->> 'mature'), (data ->> 'hotKey') desc)
  where collection = 'threads';
create index if not exists records_threads_popular_new_idx
  on public.records ((data ->> 'listed'), (data ->> 'state'), (data ->> 'mature'), (data ->> 'newKey') desc)
  where collection = 'threads';
create index if not exists records_threads_popular_top_idx
  on public.records ((data ->> 'listed'), (data ->> 'state'), (data ->> 'mature'), (data ->> 'topKey') desc)
  where collection = 'threads';

-- A group's threads wearing one label.
create index if not exists records_threads_group_flair_hot_idx
  on public.records ((data ->> 'groupId'), (data ->> 'flairId'), (data ->> 'state'), (data ->> 'hotKey') desc)
  where collection = 'threads';
create index if not exists records_threads_group_flair_new_idx
  on public.records ((data ->> 'groupId'), (data ->> 'flairId'), (data ->> 'state'), (data ->> 'newKey') desc)
  where collection = 'threads';

-- Held threads across every group, for Ascrivia's team (a group's own come from 0002's indexes).
create index if not exists records_threads_state_new_idx
  on public.records ((data ->> 'state'), (data ->> 'newKey') desc)
  where collection = 'threads';

-- The beta-reader board: open beta threads anyone can read, newest first.
create index if not exists records_threads_beta_idx
  on public.records ((data ->> 'betaOpen'), (data ->> 'state'), (data ->> 'listed'), (data ->> 'newKey') desc)
  where collection = 'threads' and (data ->> 'kind') = 'beta';

-- A group's weekly threads, to unpin last week's.
create index if not exists records_threads_recurring_idx
  on public.records ((data ->> 'groupId'), (data ->> 'recurringId'))
  where collection = 'threads' and (data ->> 'recurringId') is not null;

/* ---------- replies ---------------------------------------------------- */

-- A page of a thread's top-level replies by Top, and by New or Old.
create index if not exists records_comments_roots_top_idx
  on public.records ((data ->> 'threadId'), (data ->> 'topKey') desc)
  where collection = 'threadComments' and (data ->> 'parentId') is null;
create index if not exists records_comments_roots_new_idx
  on public.records ((data ->> 'threadId'), (data ->> 'newKey') desc)
  where collection = 'threadComments' and (data ->> 'parentId') is null;

-- Everything under some top-level replies, oldest first, and how many replies sit under one.
create index if not exists records_comments_branch_idx
  on public.records ((data ->> 'threadId'), (data ->> 'rootId'), (data ->> 'createdAt'))
  where collection = 'threadComments';
create index if not exists records_comments_root_idx
  on public.records ((data ->> 'rootId'))
  where collection = 'threadComments';

-- Held replies, in one group and across every group.
create index if not exists records_comments_group_state_idx
  on public.records ((data ->> 'groupId'), (data ->> 'state'), (data ->> 'newKey') desc)
  where collection = 'threadComments';
create index if not exists records_comments_state_new_idx
  on public.records ((data ->> 'state'), (data ->> 'newKey') desc)
  where collection = 'threadComments';

/* ---------- groups ------------------------------------------------------ */

-- The directory: Trending, biggest and newest, all of them or one kind, open groups only.
create index if not exists records_groups_trend_idx
  on public.records ((data ->> 'trendKey') desc)
  where collection = 'groups' and (data ->> 'removedAt') is null;
create index if not exists records_groups_category_trend_idx
  on public.records ((data ->> 'category'), (data ->> 'trendKey') desc)
  where collection = 'groups' and (data ->> 'removedAt') is null;
create index if not exists records_groups_category_size_idx
  on public.records ((data ->> 'category'), (data ->> 'memberKey') desc)
  where collection = 'groups' and (data ->> 'removedAt') is null;
create index if not exists records_groups_created_idx
  on public.records ((data ->> 'createdAt') desc)
  where collection = 'groups' and (data ->> 'removedAt') is null;

-- A group's moderators.
create index if not exists records_memberships_role_idx
  on public.records ((data ->> 'groupId'), (data ->> 'role'), (data ->> 'status'))
  where collection = 'memberships';

-- Invites: a group's, newest first, and how many a moderator made lately.
create index if not exists records_invites_group_idx
  on public.records ((data ->> 'groupId'), (data ->> 'createdAt') desc)
  where collection = 'groupInvites';
create index if not exists records_invites_creator_idx
  on public.records ((data ->> 'createdBy'), (data ->> 'createdAt'))
  where collection = 'groupInvites';

/* ---------- following, saving, notifications ----------------------------- */

create index if not exists records_marks_followers_idx
  on public.records ((data ->> 'threadId'), (data ->> 'following'))
  where collection = 'threadMarks';
create index if not exists records_marks_user_idx
  on public.records ((data ->> 'userId'), (data ->> 'following'), (data ->> 'updatedAt') desc)
  where collection = 'threadMarks';
create index if not exists records_saved_user_idx
  on public.records ((data ->> 'userId'), (data ->> 'savedKey') desc)
  where collection = 'savedItems';
create index if not exists records_notifications_user_idx
  on public.records ((data ->> 'userId'), (data ->> 'createdAt') desc)
  where collection = 'notifications';
create index if not exists records_notifications_unread_idx
  on public.records ((data ->> 'userId'), (data ->> 'read'))
  where collection = 'notifications';

/* ---------- reports, holds, and the moderation log --------------------------- */

-- Open reports about one thread or reply, for holding what enough readers flagged.
create index if not exists records_reports_target_idx
  on public.records ((data ->> 'targetId'), (data ->> 'status'))
  where collection = 'reports';
-- What moderators did about one writer, in a group and across every group.
create index if not exists records_mod_actions_target_idx
  on public.records ((data ->> 'groupId'), (data ->> 'targetUserId'), id desc)
  where collection = 'modActions';
create index if not exists records_mod_actions_user_idx
  on public.records ((data ->> 'targetUserId'), id desc)
  where collection = 'modActions';

/* ---------- messages to moderators, and notes ----------------------------- */

create index if not exists records_modmail_team_idx
  on public.records ((data ->> 'groupId'), (data ->> 'status'), (data ->> 'lastKey') desc)
  where collection = 'modmail';
create index if not exists records_modmail_unread_idx
  on public.records ((data ->> 'groupId'), (data ->> 'status'), (data ->> 'unreadByTeam'))
  where collection = 'modmail';
create index if not exists records_modmail_writer_idx
  on public.records ((data ->> 'userId'), (data ->> 'lastKey') desc)
  where collection = 'modmail';
create index if not exists records_modmail_messages_idx
  on public.records ((data ->> 'conversationId'), (data ->> 'createdAt'))
  where collection = 'modmailMessages';
create index if not exists records_modmail_author_idx
  on public.records ((data ->> 'authorId'), (data ->> 'createdAt'))
  where collection = 'modmailMessages';
create index if not exists records_mod_notes_idx
  on public.records ((data ->> 'groupId'), (data ->> 'userId'), (data ->> 'createdAt') desc)
  where collection = 'modNotes';

/* ---------- the critique exchange and beta readers -------------------------- */

create index if not exists records_critique_entries_idx
  on public.records ((data ->> 'userId'), (data ->> 'createdAt') desc)
  where collection = 'critiqueEntries';
create index if not exists records_critique_earned_idx
  on public.records ((data ->> 'userId'), (data ->> 'reason'), (data ->> 'createdAt'))
  where collection = 'critiqueEntries';
create index if not exists records_beta_offers_thread_idx
  on public.records ((data ->> 'threadId'), (data ->> 'status'), (data ->> 'createdAt'))
  where collection = 'betaOffers';
create index if not exists records_beta_offers_reader_idx
  on public.records ((data ->> 'readerId'), (data ->> 'createdAt'))
  where collection = 'betaOffers';

/* ---------- group sprints and pages ------------------------------------------ */

create index if not exists records_events_group_idx
  on public.records ((data ->> 'groupId'), (data ->> 'startsAt'))
  where collection = 'groupEvents';
create index if not exists records_events_host_idx
  on public.records ((data ->> 'hostId'), (data ->> 'createdAt'))
  where collection = 'groupEvents';
create index if not exists records_rsvps_event_idx
  on public.records ((data ->> 'eventId'), (data ->> 'createdAt'))
  where collection = 'eventRsvps';
create index if not exists records_rsvps_user_idx
  on public.records ((data ->> 'userId'), (data ->> 'createdAt') desc)
  where collection = 'eventRsvps';
create index if not exists records_rsvps_remind_idx
  on public.records ((data ->> 'userId'))
  where collection = 'eventRsvps' and (data ->> 'remindedAt') is null;
create index if not exists records_pages_group_idx
  on public.records ((data ->> 'groupId'), (data ->> 'createdAt'))
  where collection = 'groupPages';

/* ---------- Ascrivia's team ---------------------------------------------------- */

create index if not exists records_site_roles_idx
  on public.records ((data ->> 'role'))
  where collection = 'siteRoles';
