"use client"

import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowLeft, ArrowUp, Bell, BellOff, Lock, MessageCircle, ShieldAlert } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { CommentSortPicker, CommentTree, ReplyComposer } from "@/components/community/comments"
import { EmptyNote } from "@/components/community/community-shell"
import { RichText, RichTextEditor } from "@/components/community/rich-text"
import { ExcerptReader } from "@/components/community/thread-extras"
import { ThreadByline, ThreadExtras, ThreadMenu } from "@/components/community/threads"
import { Button } from "@/components/ui/button"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { CommentSort, CommentView } from "@/lib/community/api"
import { CIRCLE_HREF, THREAD_BODY_MAX } from "@/lib/community/groups"
import { formatCount } from "@/lib/community/text"
import { notifyFailure } from "@/lib/notify"
import { cn } from "@/lib/utils"

// How often an open thread checks for new replies.
const ACTIVITY_POLL_MS = 20_000

function ThreadPageBody({ threadId }: { threadId: string }) {
  const { status } = useSession()
  const circleName = useCircleName()
  const params = useSearchParams()
  const focus = params.get("c")
  const celebrate = useBadgeCelebration()
  const [sort, setSort] = useState<CommentSort>("old")
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const [quote, setQuote] = useState<string | null>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const { data: detail, error, loading, reload } = useCloudQuery(() => getCommunity().getThread(threadId, { sort, focus }), [threadId, sort, focus], {
    collections: ["threads", "threadComments", "threadMarks", "blocks"],
  })

  // Replies beyond the first page, and branches opened with "Continue this thread".
  const [more, setMore] = useState<{ key: string; comments: CommentView[]; next: string | null }>({ key: "", comments: [], next: null })
  const pageKey = `${threadId}:${sort}`
  const extra = more.key === pageKey ? more : { key: pageKey, comments: [], next: detail?.nextComments ?? null }
  const nextCursor = more.key === pageKey ? more.next : detail?.nextComments ?? null
  const comments = useMemo(() => {
    const byId = new Map<string, CommentView>()
    for (const view of extra.comments) byId.set(view.comment.id, view)
    for (const view of detail?.comments ?? []) byId.set(view.comment.id, view)
    return Array.from(byId.values())
  }, [detail?.comments, extra.comments])
  const [loadingMore, setLoadingMore] = useState(false)

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const page = await getCommunity().listComments(threadId, { sort, cursor: nextCursor })
      setMore((previous) => ({ key: pageKey, comments: [...(previous.key === pageKey ? previous.comments : []), ...page.items], next: page.next }))
    } catch (caught) {
      notifyFailure(caught, "Couldn’t load more replies. Try again in a moment.")
    } finally {
      setLoadingMore(false)
    }
  }

  const continueBranch = useCallback(
    async (commentId: string) => {
      try {
        const branch = await getCommunity().getCommentBranch(commentId)
        setMore((previous) => ({
          key: pageKey,
          comments: [...(previous.key === pageKey ? previous.comments : []), ...branch.map((view) => ({ ...view, moreBelow: false }))],
          next: previous.key === pageKey ? previous.next : detail?.nextComments ?? null,
        }))
      } catch (caught) {
        notifyFailure(caught)
      }
    },
    [pageKey, detail?.nextComments],
  )

  // Reading the thread clears its "new" count; it's marked once the replies are on screen.
  const markedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!detail || status !== "signed-in" || markedFor.current === `${threadId}:${detail.thread.commentCount}`) return
    markedFor.current = `${threadId}:${detail.thread.commentCount}`
    void getCommunity().markThreadRead(threadId).catch(() => {})
  }, [detail, status, threadId])

  // New replies while reading: checked every so often, shown as a pill rather than shifting the page.
  const [fresh, setFresh] = useState(0)
  useEffect(() => {
    if (!detail) return
    setFresh(0)
    const known = detail.thread.commentCount
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return
      void getCommunity()
        .getThreadActivity(threadId)
        .then((activity) => {
          if (activity) setFresh(Math.max(0, activity.commentCount - known))
        })
        .catch(() => {})
    }, ACTIVITY_POLL_MS)
    return () => window.clearInterval(timer)
  }, [detail, threadId])

  // A link to one reply lands on it and lights it up for a moment.
  const scrolledFor = useRef<string | null>(null)
  useEffect(() => {
    if (!detail || scrolledFor.current === `${threadId}:${focus ?? ""}`) return
    scrolledFor.current = `${threadId}:${focus ?? ""}`
    const hash = window.location.hash.slice(1)
    if (!hash) return
    const target = document.getElementById(hash)
    if (!target) return
    target.scrollIntoView({ block: hash === "replies" ? "start" : "center" })
    if (hash !== "replies") target.classList.add("thread-comment-target")
  }, [detail, threadId, focus])

  const quotes = useMemo(() => comments.map((view) => view.comment.quote).filter((entry): entry is string => Boolean(entry)), [comments])

  if (!detail) {
    if (loading) return null
    return (
      <EmptyNote title="This thread isn’t here">
        {error ? error.message : "It may have been deleted, or the link may be wrong."}{" "}
        <Link href={CIRCLE_HREF} className="underline-offset-2 hover:underline">
          Back to {circleName}
        </Link>
      </EmptyNote>
    )
  }

  const { thread } = detail
  const mine = detail.canEdit
  const startEditing = () => {
    setDraft(thread.body)
    setEditing(true)
  }
  const saveEdit = async () => {
    try {
      await getCommunity().editThread(thread.id, { body: draft })
      setEditing(false)
    } catch (caught) {
      notifyFailure(caught, "Couldn’t save that. Your words are still here; try again.")
    }
  }
  const quoteInReply = (text: string) => {
    setQuote(text)
    composerRef.current?.scrollIntoView({ block: "center", behavior: "smooth" })
    window.setTimeout(() => composerRef.current?.querySelector("textarea")?.focus(), 300)
  }
  const removalNote = thread.state === "removed" ? `The circle’s owner removed this thread${thread.removal?.reason ? `: ${thread.removal.reason}` : "."}` : null

  return (
    <div className="mx-auto max-w-[820px] space-y-5">
      <Link href={CIRCLE_HREF} className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        Back to {circleName}
      </Link>

      <article className="rounded-[22px] bg-card p-4 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-6">
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1 pt-2">
            <ThreadByline view={detail} />
          </div>
          <button
            type="button"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-overlay/5 hover:text-foreground sm:h-9 sm:w-9"
            aria-label={detail.following ? "Stop following replies" : "Follow replies"}
            aria-pressed={detail.following}
            title={detail.following ? "Following: you hear about every reply" : "Follow replies"}
            onClick={() => void getCommunity().followThread(thread.id, !detail.following).catch(notifyFailure)}
          >
            {detail.following ? <Bell className="h-4 w-4 fill-current text-primary" /> : <BellOff className="h-4 w-4" />}
          </button>
          <ThreadMenu view={detail} onEdit={startEditing} />
        </div>
        <h1 className="mt-2 font-serif text-[1.75rem] font-medium leading-tight tracking-[-0.01em] sm:text-[2.1rem]">{thread.title}</h1>
        <ThreadExtras view={detail} className="mt-2" />
        {removalNote ? (
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive-text">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {removalNote}
              {mine ? " If you’d like to talk it over, ask the circle’s owner." : ""}
            </span>
          </p>
        ) : null}
        {editing ? (
          <div className="mt-3 space-y-3">
            <RichTextEditor value={draft} onChange={setDraft} maxLength={THREAD_BODY_MAX} rows={8} label="Thread text" onSubmit={() => void saveEdit()} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="bookcloth" className="min-h-11 sm:min-h-8" onClick={() => void saveEdit()}>
                Save
              </Button>
            </div>
          </div>
        ) : thread.state === "deleted" ? (
          <p className="mt-3 italic text-muted-foreground">The writer deleted this thread.</p>
        ) : (
          <>
            {thread.body ? <RichText text={thread.body} className="mt-3 font-serif text-[17.5px] leading-[1.7] text-foreground/90" /> : null}
            {thread.excerpt ? <ExcerptReader excerpt={thread.excerpt} quotes={quotes} canQuote={detail.canReply} onQuote={quoteInReply} /> : null}
          </>
        )}
      </article>

      <section id="replies" aria-labelledby="replies-title" className="scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="replies-title" className="inline-flex items-center gap-2 font-serif text-2xl font-medium">
            <MessageCircle className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            {thread.commentCount === 0 ? "Replies" : `${formatCount(thread.commentCount)} ${thread.commentCount === 1 ? "reply" : "replies"}`}
          </h2>
          {comments.length > 1 ? <CommentSortPicker value={sort} onChange={setSort} /> : null}
        </div>

        {fresh > 0 ? (
          <div className="sticky top-3 z-20 flex justify-center">
            <button
              type="button"
              onClick={() => {
                setFresh(0)
                reload()
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-lg"
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
              {fresh} new {fresh === 1 ? "reply" : "replies"}
            </button>
          </div>
        ) : null}

        {detail.canReply ? (
          <div ref={composerRef}>
            <ReplyComposer
              placeholder={quote ? "What about these words?" : "Add a reply…"}
              quote={quote}
              onClearQuote={() => setQuote(null)}
              onSubmit={async (body) => {
                await getCommunity().createComment(thread.id, { parentId: null, body, quote })
                setQuote(null)
                celebrate()
              }}
            />
          </div>
        ) : detail.replyBlocker ? (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-secondary px-4 py-3 text-sm">
            {thread.locked ? <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : null}
            <span className="flex-1">{detail.replyBlocker}</span>
          </div>
        ) : null}

        {comments.length === 0 && thread.state === "visible" ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No replies yet. Be the first to say something kind and specific.</p>
        ) : (
          <CommentTree detail={detail} comments={comments} sort={sort} onContinue={continueBranch} />
        )}
        {nextCursor ? (
          <div className={cn("flex justify-center", loadingMore && "opacity-70")}>
            <Button variant="outline" className="min-h-11 rounded-full px-6" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? "Loading…" : "More replies"}
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  )
}

export default function ThreadPage({ params }: { params: Promise<{ slug: string; threadId: string }> }) {
  const { threadId } = use(params)
  return (
    <Suspense fallback={null}>
      <ThreadPageBody threadId={threadId} />
    </Suspense>
  )
}
