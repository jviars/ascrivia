-- Indexes for following and serials (lib/community/forum-serials.ts). Nothing needs them to work, but
-- without them every book page would read all follows to count a book's followers, and the scheduled run
-- would read every serial to find the ones due. Like the others, each covers one collection.

-- Who follows a book, a writer or a pen name (counts on book and profile pages, and telling followers).
create index if not exists records_follows_target_idx
  on public.records ((data ->> 'kind'), (data ->> 'targetId'))
  where collection = 'follows';
-- What a reader follows (their Following shelf, and deleting their account).
create index if not exists records_follows_user_idx
  on public.records ((data ->> 'userId'))
  where collection = 'follows';

-- Serials whose next chapter is due, for the scheduled run; and a writer's serials.
create index if not exists records_serials_due_idx
  on public.records ((data ->> 'nextReleaseAt'))
  where collection = 'serials';
create index if not exists records_serials_owner_idx
  on public.records ((data ->> 'ownerId'))
  where collection = 'serials';

-- A serial's waiting chapters, by book and by writer.
create index if not exists records_serial_chapters_work_idx
  on public.records ((data ->> 'workId'))
  where collection = 'serialChapters';
create index if not exists records_serial_chapters_owner_idx
  on public.records ((data ->> 'ownerId'))
  where collection = 'serialChapters';

-- Chapter emails still to send, oldest first.
create index if not exists records_serial_mail_pending_idx
  on public.records ((data ->> 'done'), (data ->> 'createdAt'))
  where collection = 'serialMail';

-- How far readers got in a book (its writer's counts), and a reader's own (deleting their account).
create index if not exists records_book_reads_work_idx
  on public.records ((data ->> 'workId'))
  where collection = 'bookReads';
create index if not exists records_book_reads_user_idx
  on public.records ((data ->> 'userId'))
  where collection = 'bookReads';

-- Books under a pen name, read as listings (the Following shelf for readers who follow a pen name).
create index if not exists records_listing_pen_idx
  on public.records ((coalesce(listing, data) ->> 'penNameId'))
  where collection = 'published';
