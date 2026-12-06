"use client"

import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Bell, BellOff, BookOpenText, Link2, Lock, LockOpen, MessageCircle, MoreHorizontal, Pencil, Pin, PinOff, RotateCcw, ShieldAlert, Trash2 } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { EmptyNote } from "@/components/community/community-shell"
import { FormattingHint, RichTextEditor } from "@/components/community/rich-text"
import { UserAvatar } from "@/components/community/user-avatar"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { usePagedQuery } from "@/hooks/use-paged-query"
import { getCommunity, getProjectStore } from "@/lib/cloud/client"
import type { ThreadModeration, ThreadView } from "@/lib/community/api"
import { EXCERPT_WORD_MAX, MODERATION_REASON_MAX, THREAD_BODY_MAX, THREAD_TITLE_MAX, threadHref } from "@/lib/community/groups"
import { toPlainText } from "@/lib/community/rich-text"
import { formatCount, formatRelativeTime } from "@/lib/community/text"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

/* ---------- taking things down ------------------------------------------ */

// A few reasons one tap away, for an owner or co-owner taking something down. The writer is told why.
const REMOVAL_REASONS = ["Off topic", "Not kind", "Private information", "Spam"]

// Asks why, with the usual reasons one tap away. Used for removing a thread or a reply, and for pausing
// someone's account (withDuration asks how long).
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  withDuration = false,
  reasons = REMOVAL_REASONS,
  destructive = true,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  onConfirm: (reason: string, days: number | null) => Promise<void>
  withDuration?: boolean
  reasons?: string[]
  destructive?: boolean
}) {
  const [reason, setReason] = useState("")
  const [days, setDays] = useState("7")
  const [busy, setBusy] = useState(false)

  const confirm = async () => {
    setBusy(true)
    try {
      await onConfirm(reason.trim(), withDuration && days !== "forever" ? Number(days) : null)
      onOpenChange(false)
      setReason("")
    } catch (error) {
      notifyFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {reasons.map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={reason === entry}
              onClick={() => setReason(entry)}
              className={cn(
                "min-h-9 rounded-full px-3 text-[13px]",
                reason === entry ? "bg-foreground font-semibold text-background" : "shadow-[inset_0_0_0_1px_hsl(var(--input))] hover:bg-secondary",
              )}
            >
              {entry}
            </button>
          ))}
        </div>
        <Textarea value={reason} maxLength={MODERATION_REASON_MAX} rows={2} placeholder="Or say it in your own words" aria-label="Reason" onChange={(event) => setReason(event.target.value)} />
        {withDuration ? (
          <div className="space-y-1.5">
            <Label htmlFor="pause-length">For how long</Label>
            <Select value={days} onValueChange={setDays}>
              <SelectTrigger id="pause-length">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 day</SelectItem>
                <SelectItem value="3">3 days</SelectItem>
                <SelectItem value="7">A week</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
                <SelectItem value="forever">Until you lift it</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={busy} onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ---------- a thread in a list ---------------------------------------------- */

export const copyLink = async (path: string) => {
  try {
    await navigator.clipboard.writeText(new URL(path, window.location.origin).toString())
    notifySuccess("Link copied.")
  } catch {
    notifyFailure(null, "Couldn't copy the link. Copy it from the address bar instead.")
  }
}

// The thread's menu: following, the writer's own actions, and for the circle's owner and co-owners,
// pinning, locking and taking it down.
export function ThreadMenu({ view, onEdit, onDeleted }: { view: ThreadView; onEdit?: () => void; onDeleted?: () => void }) {
  const { thread } = view
  const [removeOpen, setRemoveOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const href = threadHref(thread.id)
  const moderate = (action: ThreadModeration, reason?: string) =>
    getCommunity()
      .moderateThread(thread.id, action, reason)
      .then(() => {
        if (action === "pin") notifySuccess("Pinned to the top of the board.")
        if (action === "lock") notifySuccess("Locked. Only the circle's owner can reply now.")
      })

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-overlay/5 hover:text-foreground sm:h-9 sm:w-9" aria-label="Thread options">
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => void copyLink(href)}>
            <Link2 className="mr-2 h-4 w-4" />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void getCommunity()
                .followThread(thread.id, !view.following)
                .then((following) => notifySuccess(following ? "You'll hear about every reply." : "You won't hear about new replies."))
                .catch(notifyFailure)
            }
          >
            {view.following ? <BellOff className="mr-2 h-4 w-4" /> : <Bell className="mr-2 h-4 w-4" />}
            {view.following ? "Stop following" : "Follow replies"}
          </DropdownMenuItem>
          {view.canEdit && onEdit ? (
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil className="mr-2 h-4 w-4" />
              Edit
            </DropdownMenuItem>
          ) : null}
          {view.canDelete ? (
            <DropdownMenuItem onSelect={() => setConfirmDelete(true)}>
              <Trash2 className="mr-2 h-4 w-4" />
              Delete
            </DropdownMenuItem>
          ) : null}
          {view.canModerate ? (
            <>
              <DropdownMenuSeparator />
              {thread.state === "visible" ? (
                <>
                  <DropdownMenuItem onSelect={() => void moderate(thread.pinned ? "unpin" : "pin").catch(notifyFailure)}>
                    {thread.pinned ? <PinOff className="mr-2 h-4 w-4" /> : <Pin className="mr-2 h-4 w-4" />}
                    {thread.pinned ? "Unpin" : "Pin to the top"}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void moderate(thread.locked ? "unlock" : "lock").catch(notifyFailure)}>
                    {thread.locked ? <LockOpen className="mr-2 h-4 w-4" /> : <Lock className="mr-2 h-4 w-4" />}
                    {thread.locked ? "Unlock replies" : "Lock replies"}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setRemoveOpen(true)}>
                    <ShieldAlert className="mr-2 h-4 w-4" />
                    Remove
                  </DropdownMenuItem>
                </>
              ) : null}
              {thread.state === "removed" ? (
                <DropdownMenuItem onSelect={() => void moderate("restore").catch(notifyFailure)}>
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Restore
                </DropdownMenuItem>
              ) : null}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <ReasonDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title="Remove this thread?"
        description="It comes off the board. Its writer is told why, and you can restore it later."
        confirmLabel="Remove thread"
        onConfirm={(reason) => moderate("remove", reason)}
      />
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete this thread?</DialogTitle>
            <DialogDescription>The title stays so replies keep their place, but your words and your name come off it. This can't be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                void getCommunity()
                  .deleteThread(thread.id)
                  .then(() => {
                    setConfirmDelete(false)
                    onDeleted?.()
                  })
                  .catch(notifyFailure)
              }
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function ThreadByline({ view }: { view: ThreadView }) {
  const { thread, author } = view
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-muted-foreground">
      {author ? (
        <Link href={`/u/${author.handle}`} className="font-medium text-foreground/85 hover:text-foreground hover:underline">
          {author.displayName}
        </Link>
      ) : (
        <span>[deleted]</span>
      )}
      <span aria-hidden="true">·</span>
      <time dateTime={thread.createdAt}>{formatRelativeTime(thread.createdAt)}</time>
      {thread.editedAt ? <span>· edited</span> : null}
      {thread.pinned ? (
        <span className="inline-flex items-center gap-1 font-semibold text-ribbon-final">
          <Pin className="h-3.5 w-3.5" aria-hidden="true" />
          Pinned
        </span>
      ) : null}
      {thread.locked ? (
        <span className="inline-flex items-center gap-1">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Locked
        </span>
      ) : null}
    </div>
  )
}

// What a thread carries besides its words: pages from a project.
export function ThreadExtras({ view, className }: { view: ThreadView; className?: string }) {
  const { thread } = view
  if (!thread.excerpt) return null
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 text-xs", className)}>
      <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 font-medium text-foreground/80">
        <BookOpenText className="h-3 w-3" aria-hidden="true" />
        {thread.excerpt.wordCount.toLocaleString()} words attached
      </span>
    </div>
  )
}

export function ThreadCard({ view }: { view: ThreadView }) {
  const { thread } = view
  const href = threadHref(thread.id)
  const preview = useMemo(() => (thread.body ? toPlainText(thread.body) : ""), [thread.body])
  return (
    <article
      className={cn(
        "rounded-[18px] bg-card p-4 shadow-[0_0_0_1px_hsl(var(--border))] transition-shadow hover:shadow-[0_0_0_1px_hsl(var(--input)),0_10px_24px_-18px_rgb(60_40_20/0.35)] sm:p-5",
        thread.pinned && "bg-ribbon-final/[0.06]",
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <ThreadByline view={view} />
        </div>
        <ThreadMenu view={view} />
      </div>
      <h3 className="mt-1 font-serif text-[19px] font-medium leading-snug sm:text-[20px]">
        <Link href={href} className="hover:underline hover:decoration-from-font hover:underline-offset-2">
          {thread.title}
        </Link>
      </h3>
      <ThreadExtras view={view} className="mt-1.5" />
      {preview ? <p className="mt-1.5 line-clamp-3 whitespace-pre-line text-[14.5px] leading-relaxed text-foreground/75">{preview}</p> : null}
      <div className="mt-2.5 flex flex-wrap items-center gap-1">
        <Link
          href={`${href}#replies`}
          className="-ml-2 inline-flex min-h-9 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          {thread.commentCount > 0 ? `${formatCount(thread.commentCount)} ${thread.commentCount === 1 ? "reply" : "replies"}` : "Reply"}
        </Link>
        {view.newReplies > 0 ? <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground">{view.newReplies} new</span> : null}
        {view.following ? <Bell className="ml-1 h-3.5 w-3.5 text-muted-foreground" aria-label="Following" /> : null}
      </div>
    </article>
  )
}

/* ---------- the board ------------------------------------------------------- */

// The circle's threads, newest first, a page at a time. Coming back to the tab, or Load more, brings in
// what's new.
export function ThreadFeed({ search, hidePinned = false, empty }: { search?: string; hidePinned?: boolean; empty: ReactNode }) {
  const filtered = Boolean(search)
  const feed = usePagedQuery((cursor) => getCommunity().listThreads({ search: search || undefined, cursor }), [search ?? ""], {
    collections: ["threads", "blocks"],
    keyOf: (view: ThreadView) => view.thread.id,
  })
  const items = hidePinned && !filtered ? feed.items.filter((view) => !view.thread.pinned) : feed.items

  return (
    <div className="flex flex-col gap-3">
      {feed.error ? <p className="text-sm text-destructive-text">{feed.error.message}</p> : null}
      {feed.loaded && items.length === 0 ? (
        filtered ? (
          <EmptyNote title="No threads match">Try other words.</EmptyNote>
        ) : (
          empty
        )
      ) : (
        items.map((view) => <ThreadCard key={view.thread.id} view={view} />)
      )}
      {!feed.loaded ? <ThreadSkeletons /> : null}
      {feed.hasMore ? (
        <Button variant="outline" className="min-h-11 self-center rounded-full px-6" disabled={feed.loadingMore} onClick={() => void feed.loadMore()}>
          {feed.loadingMore ? "Loading…" : "Load more"}
        </Button>
      ) : null}
    </div>
  )
}

export function ThreadSkeletons() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      {[0, 1, 2].map((index) => (
        <div key={index} className="h-[124px] animate-pulse rounded-[18px] bg-card shadow-[0_0_0_1px_hsl(var(--border))]" />
      ))}
    </div>
  )
}

/* ---------- starting a thread ------------------------------------------------- */

// Choosing chapters of one of the writer's own projects, with how many words they come to.
function ProjectChapterPicker({
  projectId,
  onProjectId,
  chapterIds,
  onChapterIds,
}: {
  projectId: string
  onProjectId: (projectId: string) => void
  chapterIds: string[]
  onChapterIds: (chapterIds: string[]) => void
}) {
  const { user } = useSession()
  const { data: projects } = useCloudQuery(() => getProjectStore().list(), [], { collections: ["projects"] })
  const mine = (projects ?? []).filter((project) => project.ownerId === user?.id && !project.deletedAt)
  const { data: settings } = useCloudQuery(() => getCommunity().getShareSettings(projectId), [projectId], { collections: ["projects"], enabled: Boolean(projectId) })
  const chapters = settings?.chapters ?? []
  const chosenWords = chapters.filter((chapter) => chapterIds.includes(chapter.id)).reduce((total, chapter) => total + chapter.wordCount, 0)
  return (
    <div className="space-y-2">
      <Select
        value={projectId}
        onValueChange={(value) => {
          onProjectId(value)
          onChapterIds([])
        }}
      >
        <SelectTrigger aria-label="Project">
          <SelectValue placeholder={mine.length ? "Choose one of your projects" : "You don't have a project yet"} />
        </SelectTrigger>
        <SelectContent>
          {mine.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              {project.name} <span className="text-xs text-muted-foreground">· {project.wordCount.toLocaleString()} words</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {projectId ? (
        chapters.length === 0 ? (
          <p className="text-sm text-muted-foreground">This project has no chapters with words yet.</p>
        ) : (
          <div className="space-y-1 rounded-xl bg-secondary/50 p-2">
            <ul className="max-h-44 space-y-0.5 overflow-y-auto">
              {chapters.map((chapter) => (
                <li key={chapter.id}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-card">
                    <Checkbox
                      checked={chapterIds.includes(chapter.id)}
                      onCheckedChange={(checked) => onChapterIds(checked ? [...chapterIds, chapter.id] : chapterIds.filter((id) => id !== chapter.id))}
                    />
                    <span className="min-w-0 flex-1 truncate">{chapter.title}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{chapter.wordCount.toLocaleString()}</span>
                  </label>
                </li>
              ))}
            </ul>
            <p className={cn("px-2 text-xs", chosenWords > EXCERPT_WORD_MAX ? "font-semibold text-destructive-text" : "text-muted-foreground")}>
              {chosenWords.toLocaleString()} of up to {EXCERPT_WORD_MAX.toLocaleString()} words. Notes and research never come along.
            </p>
          </div>
        )
      ) : null}
    </div>
  )
}

// Starting a thread on the circle's board: a title, some words, and optionally pages from a project so
// friends can comment on lines of them.
export function ThreadComposerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const celebrate = useBadgeCelebration()
  const circleName = useCircleName()
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [attach, setAttach] = useState(false)
  const [projectId, setProjectId] = useState("")
  const [chapterIds, setChapterIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const blocked = busy || title.trim().length < 3 || (attach && (!projectId || chapterIds.length === 0))

  const reset = () => {
    setTitle("")
    setBody("")
    setAttach(false)
    setProjectId("")
    setChapterIds([])
  }

  const submit = async () => {
    if (blocked) return
    setBusy(true)
    try {
      const thread = await getCommunity().createThread({
        title,
        body,
        excerpt: attach && projectId && chapterIds.length ? { projectId, chapterIds } : null,
      })
      celebrate()
      onOpenChange(false)
      reset()
      router.push(threadHref(thread.id))
    } catch (error) {
      notifyFailure(error, "Couldn't start the thread. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Start a thread in {circleName}</DialogTitle>
          <DialogDescription>Say hello, share a win, ask a question, or put up pages you’d like eyes on.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="thread-title">Title</Label>
            <Input id="thread-title" value={title} maxLength={THREAD_TITLE_MAX} placeholder="Here’s my chapter 3, thoughts?" onChange={(event) => setTitle(event.target.value)} className="text-base" />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">
              Say more <span className="font-normal text-muted-foreground">(optional)</span>
            </p>
            <RichTextEditor value={body} onChange={setBody} maxLength={THREAD_BODY_MAX} rows={7} label="Thread text" onSubmit={() => void submit()} />
            <div className="flex justify-between gap-2">
              <FormattingHint />
              {body.length > THREAD_BODY_MAX - 500 ? <p className="text-xs tabular-nums text-muted-foreground">{THREAD_BODY_MAX - body.length} left</p> : null}
            </div>
          </div>
          <div className="space-y-2">
            <label className="flex min-h-9 items-center gap-2 text-sm font-medium">
              <Checkbox checked={attach} onCheckedChange={(checked) => setAttach(checked === true)} />
              Attach pages from one of my projects
            </label>
            {attach ? <ProjectChapterPicker projectId={projectId} onProjectId={setProjectId} chapterIds={chapterIds} onChapterIds={setChapterIds} /> : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={blocked} onClick={() => void submit()}>
            Post thread
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// The "start a thread" prompt at the top of the board.
export function ComposerPrompt({ onOpen, placeholder }: { onOpen: () => void; placeholder: string }) {
  const { user } = useSession()
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-[18px] bg-card p-3 text-left shadow-[0_0_0_1px_hsl(var(--border))] transition-colors hover:bg-card/70 sm:p-4"
    >
      {user ? <UserAvatar user={user} /> : null}
      <span className="flex-1 rounded-full bg-secondary px-4 py-2.5 text-[15px] text-muted-foreground">{placeholder}</span>
    </button>
  )
}
