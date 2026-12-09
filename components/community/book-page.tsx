"use client"

// A published book's page, as whoever is reading sees it, chapters and all. ?read=1 opens the reader.

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { BookOpen, Heart, PenLine, Trash2 } from "lucide-react"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { BookClubsPanel } from "@/components/community/book-clubs"
import { BookReadersPanel } from "@/components/community/book-readers"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { BookFollowButton, FollowerCount } from "@/components/community/follow-button"
import { ReasonDialog } from "@/components/community/threads"
import { UserAvatar } from "@/components/community/user-avatar"
import { UserText } from "@/components/community/user-text"
import { WorkCover } from "@/components/community/work-cover"
import { EReader } from "@/components/e-reader"
import { openOnArrival, useLibraryPlace } from "@/components/library/use-library-place"
import { WritingRecordPanel } from "@/components/writing-record-panel"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { COMMENT_MAX_LENGTH, formatRelativeTime } from "@/lib/community/text"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"
import { hasWritingRecord } from "@/lib/writing-record"

// Chapters out this recently are marked New (the same window as the Following shelf,
// NEW_CHAPTER_DAYS in lib/community/forum-follows.ts).
const NEW_CHAPTER_DAYS = 14

// Why the circle's owner might take a book off the shelf, one tap away.
const REMOVAL_REASONS = ["It isn’t a book", "It copies someone else’s work", "It isn’t something this circle wants on its shelf"]

const isNew = (iso: string | undefined) => Boolean(iso) && Date.now() - Date.parse(iso as string) < NEW_CHAPTER_DAYS * 24 * 60 * 60 * 1000

export function BookPage({ id }: { id: string }) {
  const celebrate = useBadgeCelebration()
  const [reading, setReading] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)
  const { data: work, loading } = useCloudQuery(() => getCommunity().getWork(id), [id], {
    collections: ["published", "workNotes", "users", "blocks", "follows", "siteRoles"],
  })
  // How far this reader has got, chapter by chapter, sent once per step (opened, finished). The writer
  // only ever sees counts (lib/community/forum-follows.ts).
  const reported = useRef(new Map<string, number>())
  const library = useLibraryPlace(`work:${id}`)
  const hasWork = Boolean(work)
  useEffect(() => {
    if (hasWork && openOnArrival()) setReading(true)
  }, [hasWork])
  const reportReading = (input: { chapterId: string; fraction: number }) => {
    if (!work) return
    const step = input.fraction >= 0.9 ? 1 : 0.5
    if ((reported.current.get(input.chapterId) ?? 0) >= step) return
    reported.current.set(input.chapterId, step)
    void getCommunity()
      .recordBookReading(work.id, input)
      .catch(() => reported.current.delete(input.chapterId))
  }

  if (!work) {
    return loading ? null : (
      <EmptyNote title="This book isn’t here">
        It may have been unpublished or taken off the shelf.{" "}
        <Link href="/library" className="underline-offset-2 hover:underline">
          Browse the shelf
        </Link>
        .
      </EmptyNote>
    )
  }

  const addNote = async () => {
    setBusy(true)
    try {
      await getCommunity().addWorkNote(work.id, note)
      setNote("")
      celebrate()
    } catch (caught) {
      notifyFailure(caught, "Couldn’t leave that note. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="space-y-12">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 pt-4 md:grid-cols-[18rem_minmax(0,1fr)] lg:gap-14">
          <div className="mx-auto w-52 md:w-full">
            <WorkCover title={work.title} authorName={work.author.displayName} coverColor={work.coverColor} coverMediaId={work.coverMediaId} />
          </div>
          <div className="space-y-5">
            <div>
              {work.mode !== "full" ? (
                <span className="mb-3 inline-block rounded-full bg-overlay/[0.07] px-3 py-1 text-xs font-semibold">
                  {work.mode === "excerpt" ? `Excerpt · first ${work.chapterCount} ${work.chapterCount === 1 ? "chapter" : "chapters"}` : "Unlisted"}
                </span>
              ) : null}
              <h1 className="font-serif text-[2.75rem] font-medium leading-[1.02] tracking-[-0.02em] sm:text-[4rem]">{work.title}</h1>
              <Link href={`/u/${work.author.handle}`} className="mt-3 inline-flex min-h-11 items-center gap-2.5 text-base hover:underline">
                <UserAvatar user={work.author} size="sm" />
                by <span className="font-semibold">{work.author.displayName}</span>
              </Link>
            </div>
            {work.blurb ? <UserText text={work.blurb} className="max-w-2xl font-serif text-[21px] leading-relaxed text-foreground/85" /> : null}
            <div className="flex flex-wrap gap-1.5">
              {work.genres.map((genre) => (
                <span key={genre} className="rounded-full bg-overlay/[0.07] px-3 py-1 text-[13px] font-semibold">
                  {genre}
                </span>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {work.chapterCount} {work.chapterCount === 1 ? "chapter" : "chapters"} · {work.wordCount.toLocaleString()} words · published{" "}
              {formatRelativeTime(work.publishedAt)}
              {work.updatedAt !== work.publishedAt ? ` · updated ${formatRelativeTime(work.updatedAt)}` : ""}
            </p>
            {work.contentNotes ? <p className="text-sm"><span className="font-semibold">Content notes:</span> {work.contentNotes}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="lg" onClick={() => setReading(true)}>
                <BookOpen />
                {library.entry?.fraction ? "Continue reading" : "Start reading"}
              </Button>
              <Button
                size="lg"
                variant="outline"
                aria-pressed={work.hearted}
                className={cn(work.hearted && "bg-brand-soft text-primary dark:bg-primary/20")}
                onClick={() => void getCommunity().toggleWorkHeart(work.id).catch((caught: unknown) => notifyFailure(caught))}
              >
                <Heart className={cn("mr-2 h-4 w-4", work.hearted && "fill-current")} />
                {work.heartCount}
              </Button>
              {!work.canManage ? (
                <BookFollowButton
                  book={{ kind: "work", id: work.id, name: work.title }}
                  author={{ kind: "writer", id: work.author.id, name: work.author.displayName }}
                  following={work.following}
                />
              ) : null}
              <FollowerCount count={work.followerCount} className="text-sm text-muted-foreground" />
              {work.canManage ? (
                <Button variant="ghost" asChild>
                  <Link href={`/write/${work.work.projectId}`}>
                    <PenLine className="mr-2 h-4 w-4" />
                    Open in the editor
                  </Link>
                </Button>
              ) : work.canRemove ? (
                <Button variant="ghost" className="min-h-11 text-destructive-text" onClick={() => setRemoveOpen(true)}>
                  <Trash2 className="mr-2 h-4 w-4" />
                  Remove from the shelf
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-8">
        {work.work.chapters.length > 0 ? (
          <section aria-labelledby="contents-title">
            <h2 id="contents-title" className="mb-3 font-serif text-3xl font-medium">
              Contents
            </h2>
            <ol className="m-0 list-none border-t border-border p-0">
              {work.work.chapters
                .filter((chapter) => chapter.kind !== "cover")
                .map((chapter, index) => (
                  <li key={chapter.id} className="border-b border-border">
                    <button
                      type="button"
                      onClick={() => setReading(true)}
                      className="flex w-full items-baseline gap-4 rounded-lg px-3 py-3.5 text-left transition-colors hover:bg-card"
                    >
                      <span className="w-6 tabular-nums text-muted-foreground">{index + 1}</span>
                      <span className="flex-1 font-serif text-[19px]">
                        {chapter.title}
                        {isNew(work.work.chapterDates?.[chapter.id]) && work.work.chapterDates?.[chapter.id] !== work.publishedAt ? (
                          <span className="ml-2 inline-block rounded-full bg-brand-soft px-2 py-px align-middle font-sans text-[11px] font-semibold text-primary dark:bg-primary/20">New</span>
                        ) : null}
                      </span>
                      <span className="text-[13px] text-muted-foreground">{Math.max(1, Math.round(chapter.wordCount / 230))} min</span>
                    </button>
                  </li>
                ))}
            </ol>
          </section>
        ) : null}
        {work.canManage ? <BookReadersPanel workId={work.id} followerCount={work.followerCount} /> : null}
        {hasWritingRecord(work.work.writingRecord) ? <WritingRecordPanel summary={work.work.writingRecord} /> : null}
        </div>
        {work.work.mode === "unlisted" ? null : <BookClubsPanel workId={work.id} title={work.title} />}
        <Panel>
          <h2 className="mb-4 font-serif text-3xl font-medium">Notes from readers</h2>
          {work.canManage ? null : (
            <div className="mb-5 space-y-2">
              <Textarea
                value={note}
                maxLength={COMMENT_MAX_LENGTH}
                rows={3}
                placeholder={`Tell ${work.author.displayName.split(" ")[0]} what stayed with you.`}
                aria-label="Note for the author"
                onChange={(event) => setNote(event.target.value)}
              />
              <div className="flex justify-end">
                <Button size="sm" disabled={busy || !note.trim()} onClick={() => void addNote()}>
                  Leave a note
                </Button>
              </div>
            </div>
          )}
          {work.notes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No notes yet. Be the first to say what stayed with you.</p>
          ) : (
            <ul className="space-y-4">
              {work.notes.map(({ note: entry, author, canDelete }) => (
                <li key={entry.id} className="flex gap-3">
                  <UserAvatar user={author} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs">
                      <Link href={`/u/${author.handle}`} className="font-semibold hover:underline">
                        {author.displayName}
                      </Link>{" "}
                      <span className="text-muted-foreground">{formatRelativeTime(entry.createdAt)}</span>
                    </p>
                    <UserText text={entry.body} className="mt-1 font-serif text-[17px] leading-snug" />
                  </div>
                  {canDelete ? (
                    <button
                      type="button"
                      className="self-start rounded-full p-1 text-muted-foreground hover:text-destructive-text"
                      aria-label="Delete note"
                      onClick={() => void getCommunity().deleteWorkNote(entry.id).catch((caught: unknown) => notifyFailure(caught))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        </div>

      </div>
      {/* Outside the spaced column above, whose margins would push the full-screen reader down. */}
      {reading ? (
        <EReader
          book={{ title: work.title, author: work.author.displayName, chapters: work.work.chapters }}
          progressKey={`book:${work.id}`}
          library={library}
          onProgress={work.canManage ? undefined : reportReading}
          progressNotice={work.canManage ? undefined : `${work.author.displayName} sees how many readers reach each chapter, never who.`}
          onClose={() => setReading(false)}
        />
      ) : null}
      <ReasonDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={`Remove “${work.title}” from the shelf?`}
        description={`${work.author.displayName} is told why, and keeps the project. The hearts and notes on the book go with it.`}
        confirmLabel="Remove from the shelf"
        reasons={REMOVAL_REASONS}
        onConfirm={async (reason) => {
          await getCommunity().takeDownBook(work.id, reason)
          notifySuccess("The book is off the shelf.")
        }}
      />
    </>
  )
}
