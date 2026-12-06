"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { ChevronDown, Link2, MessageCircle, MoreHorizontal, Pencil, RotateCcw, ShieldAlert, Trash2, X } from "lucide-react"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { RichText, RichTextEditor } from "@/components/community/rich-text"
import { copyLink, ReasonDialog } from "@/components/community/threads"
import { UserAvatar } from "@/components/community/user-avatar"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { getCommunity } from "@/lib/cloud/client"
import type { CommentSort, CommentView, ThreadDetail } from "@/lib/community/api"
import { commentAnchor, commentHref, MAX_VISIBLE_DEPTH, THREAD_COMMENT_MAX } from "@/lib/community/groups"
import { formatRelativeTime } from "@/lib/community/text"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

export type { CommentSort }
const SORT_LABELS: Record<CommentSort, string> = { old: "Oldest", new: "Newest" }

export function QuoteBlock({ quote, onClear }: { quote: string; onClear?: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border-l-[3px] border-primary/50 bg-brand-soft/60 py-1.5 pl-2.5 pr-1.5 font-serif text-[14.5px] italic leading-snug text-foreground/80 dark:bg-primary/10">
      <span className="min-w-0 flex-1">“{quote}”</span>
      {onClear ? (
        <button type="button" onClick={onClear} className="rounded-full p-0.5 text-muted-foreground hover:text-foreground" aria-label="Don't quote this">
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  )
}

export function ReplyComposer({
  onSubmit,
  onCancel,
  placeholder = "Write a reply…",
  initial = "",
  submitLabel = "Reply",
  autoFocus = false,
  quote,
  onClearQuote,
  hint,
}: {
  onSubmit: (body: string) => Promise<void>
  onCancel?: () => void
  placeholder?: string
  initial?: string
  submitLabel?: string
  autoFocus?: boolean
  quote?: string | null
  onClearQuote?: () => void
  hint?: string | null
}) {
  const [body, setBody] = useState(initial)
  const [busy, setBusy] = useState(false)
  // A fresh writing box after each post, back on Write rather than Preview.
  const [round, setRound] = useState(0)

  const submit = async () => {
    if (busy || !body.trim()) return
    setBusy(true)
    try {
      await onSubmit(body)
      setBody("")
      setRound((value) => value + 1)
    } catch (error) {
      notifyFailure(error, "Couldn’t post that. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      {quote ? <QuoteBlock quote={quote} onClear={onClearQuote} /> : null}
      <RichTextEditor
        key={round}
        value={body}
        onChange={setBody}
        maxLength={THREAD_COMMENT_MAX}
        rows={3}
        compact
        autoFocus={autoFocus}
        placeholder={placeholder}
        onSubmit={() => void submit()}
        onCancel={onCancel}
        textareaClassName="min-h-[76px]"
      />
      <div className="flex flex-wrap items-center justify-end gap-2 px-1">
        <span className="mr-auto text-xs text-muted-foreground">{hint ?? <span className="hidden sm:inline">⌘↵ to post</span>}</span>
        {onCancel ? (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button size="sm" variant="bookcloth" disabled={busy || !body.trim()} onClick={() => void submit()}>
          {submitLabel}
        </Button>
      </div>
    </div>
  )
}

// A reply that can't be shown, in words: deleted, removed, or from someone blocked either way.
const placeholderFor = (view: CommentView) => {
  if (view.hidden) return "Reply hidden."
  if (view.comment.state === "deleted") return "[deleted]"
  if (view.comment.state === "removed" && !view.comment.body) return "Removed by the circle’s owner."
  return null
}

interface TreeContext {
  detail: ThreadDetail
  childrenOf: Map<string | null, CommentView[]>
  live: Set<string>
  collapsed: Set<string>
  toggle: (id: string) => void
  replyingTo: string | null
  setReplyingTo: (id: string | null) => void
  editing: string | null
  setEditing: (id: string | null) => void
  onContinue?: (commentId: string) => Promise<void>
}

function CommentMenu({ view, onEdit }: { view: CommentView; onEdit: () => void }) {
  const { comment } = view
  const [removeOpen, setRemoveOpen] = useState(false)
  const href = commentHref(comment.threadId, comment.id)
  const hasMenu = comment.state !== "deleted" && !view.hidden
  if (!hasMenu) return null

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-overlay/5 hover:text-foreground sm:h-8 sm:w-8" aria-label="Reply options">
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={() => void copyLink(href)}>
            <Link2 className="mr-2 h-4 w-4" />
            Copy link
          </DropdownMenuItem>
          {view.canEdit ? (
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil className="mr-2 h-4 w-4" />
              Edit
            </DropdownMenuItem>
          ) : null}
          {view.canDelete ? (
            <DropdownMenuItem onSelect={() => void getCommunity().deleteComment(comment.id).catch(notifyFailure)}>
              <Trash2 className="mr-2 h-4 w-4" />
              Delete
            </DropdownMenuItem>
          ) : null}
          {view.canModerate ? (
            <>
              <DropdownMenuSeparator />
              {comment.state === "visible" ? (
                <DropdownMenuItem onSelect={() => setRemoveOpen(true)}>
                  <ShieldAlert className="mr-2 h-4 w-4" />
                  Remove
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => void getCommunity().moderateComment(comment.id, "restore").catch(notifyFailure)}>
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Restore
                </DropdownMenuItem>
              )}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <ReasonDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title="Remove this reply?"
        description="Everyone sees that the circle’s owner removed it. Its writer is told why, and you can restore it later."
        confirmLabel="Remove reply"
        onConfirm={(reason) => getCommunity().moderateComment(comment.id, "remove", reason)}
      />
    </>
  )
}

function CommentNode({ view, depth, context }: { view: CommentView; depth: number; context: TreeContext }) {
  const celebrate = useBadgeCelebration()
  const { comment, author } = view
  const [continuing, setContinuing] = useState(false)
  const children = (context.childrenOf.get(comment.id) ?? []).filter((child) => context.live.has(child.comment.id))
  const collapsed = context.collapsed.has(comment.id)
  const placeholder = placeholderFor(view)
  const removedButShown = comment.state === "removed" && Boolean(comment.body)
  const anchor = commentAnchor(comment.id)
  const descendants = countDescendants(comment.id, context)

  return (
    <li id={anchor} className={cn("scroll-mt-24 rounded-xl", view.isNew && "thread-comment-new")}>
      <div className="flex gap-2.5 pl-1">
        <div className="flex w-8 shrink-0 flex-col items-center">
          {author ? (
            <Link href={`/u/${author.handle}`} aria-label={author.displayName}>
              <UserAvatar user={author} size="sm" />
            </Link>
          ) : (
            <span aria-hidden="true" className="h-8 w-8 rounded-full bg-secondary" />
          )}
          {children.length > 0 && !collapsed ? (
            <button
              type="button"
              aria-label={`Collapse ${descendants} ${descendants === 1 ? "reply" : "replies"}`}
              onClick={() => context.toggle(comment.id)}
              className="group/line mt-1 flex w-4 flex-1 justify-center"
            >
              <span className="w-px bg-border transition-colors group-hover/line:w-0.5 group-hover/line:bg-primary/60" />
            </button>
          ) : null}
        </div>
        <div className="min-w-0 flex-1 pb-3">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px]">
            {author ? (
              <Link href={`/u/${author.handle}`} className="font-semibold hover:underline">
                {author.displayName}
              </Link>
            ) : (
              <span className="font-semibold text-muted-foreground">{view.hidden ? "Hidden" : "[deleted]"}</span>
            )}
            {author && author.id === context.detail.thread.authorId ? (
              <span className="rounded-full bg-secondary px-1.5 py-px text-[11px] font-semibold text-foreground/75">Writer</span>
            ) : null}
            <span className="text-muted-foreground" aria-hidden="true">
              ·
            </span>
            <time dateTime={comment.createdAt} className="text-muted-foreground">
              {formatRelativeTime(comment.createdAt)}
            </time>
            {comment.editedAt ? <span className="text-muted-foreground">· edited</span> : null}
            {view.isNew ? <span className="rounded-full bg-primary px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-primary-foreground">New</span> : null}
            {removedButShown ? (
              <span className="rounded-full bg-destructive/10 px-2 py-px text-[11px] font-semibold text-destructive-text">
                Removed{comment.removal?.reason ? `: ${comment.removal.reason}` : ""}
              </span>
            ) : null}
            {collapsed ? (
              <button type="button" className="ml-1 rounded-full bg-secondary px-2 py-px text-xs font-semibold hover:bg-secondary/70" onClick={() => context.toggle(comment.id)}>
                Show {descendants} more {descendants === 1 ? "reply" : "replies"}
              </button>
            ) : null}
          </div>

          {context.editing === comment.id ? (
            <div className="mt-2">
              <ReplyComposer
                initial={comment.body}
                submitLabel="Save"
                autoFocus
                onCancel={() => context.setEditing(null)}
                onSubmit={async (body) => {
                  await getCommunity().editComment(comment.id, body)
                  context.setEditing(null)
                }}
              />
            </div>
          ) : placeholder ? (
            <p className="mt-0.5 text-[14.5px] italic text-muted-foreground">{placeholder}</p>
          ) : (
            <div className={cn("mt-1 space-y-2", removedButShown && "opacity-70")}>
              {comment.quote ? <QuoteBlock quote={comment.quote} /> : null}
              <RichText text={comment.body} className="text-[15px] leading-relaxed" />
            </div>
          )}

          {!placeholder && context.editing !== comment.id ? (
            <div className="-ml-2 mt-1 flex flex-wrap items-center gap-0.5">
              {context.detail.canReply && comment.state === "visible" ? (
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground sm:min-h-8"
                  aria-expanded={context.replyingTo === comment.id}
                  onClick={() => context.setReplyingTo(context.replyingTo === comment.id ? null : comment.id)}
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Reply
                </button>
              ) : null}
              <CommentMenu view={view} onEdit={() => context.setEditing(comment.id)} />
            </div>
          ) : null}

          {context.replyingTo === comment.id ? (
            <div className="mt-2">
              <ReplyComposer
                autoFocus
                placeholder={`Reply to ${author?.displayName ?? "this reply"}…`}
                onCancel={() => context.setReplyingTo(null)}
                onSubmit={async (body) => {
                  await getCommunity().createComment(context.detail.thread.id, { parentId: comment.id, body })
                  context.setReplyingTo(null)
                  celebrate()
                }}
              />
            </div>
          ) : null}

          {children.length > 0 && !collapsed ? (
            <ul className={cn("mt-3 space-y-1", depth + 1 >= MAX_VISIBLE_DEPTH && "-ml-10")}>
              {children.map((child) => (
                <CommentNode key={child.comment.id} view={child} depth={depth + 1} context={context} />
              ))}
            </ul>
          ) : null}
          {view.moreBelow && context.onContinue ? (
            <button
              type="button"
              disabled={continuing}
              onClick={() => {
                setContinuing(true)
                void context.onContinue?.(comment.id).finally(() => setContinuing(false))
              }}
              className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-primary hover:underline"
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              {continuing ? "Loading…" : "Continue this thread"}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  )
}

const countDescendants = (id: string, context: Pick<TreeContext, "childrenOf" | "live">): number =>
  (context.childrenOf.get(id) ?? [])
    .filter((child) => context.live.has(child.comment.id))
    .reduce((total, child) => total + 1 + countDescendants(child.comment.id, context), 0)

// Replies nested under each other. The order is fixed when replies load or the sort changes, so a new
// reply doesn't send one jumping away from under the pointer.
export function CommentTree({
  detail,
  comments,
  sort,
  onContinue,
}: {
  detail: ThreadDetail
  comments: CommentView[]
  sort: CommentSort
  onContinue?: (commentId: string) => Promise<void>
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [replyingTo, setReplyingTo] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const idsKey = comments.map((view) => view.comment.id).join(",")

  const rank = useMemo(() => {
    const ordered = [...comments].sort((left, right) => {
      if (sort === "old") return left.comment.createdAt.localeCompare(right.comment.createdAt)
      return right.comment.createdAt.localeCompare(left.comment.createdAt)
    })
    return new Map(ordered.map((view, index) => [view.comment.id, index]))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reorder only when replies come or go, or the sort changes
  }, [sort, idsKey])

  const { childrenOf, live } = useMemo(() => {
    const ids = new Set(comments.map((view) => view.comment.id))
    const childrenOf = new Map<string | null, CommentView[]>()
    for (const view of comments) {
      const parent = view.comment.parentId && ids.has(view.comment.parentId) ? view.comment.parentId : null
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), view])
    }
    // Replies within a branch read oldest first; top-level replies follow the chosen sort.
    for (const [parent, list] of childrenOf.entries()) {
      list.sort((left, right) => (parent === null ? (rank.get(left.comment.id) ?? 0) - (rank.get(right.comment.id) ?? 0) : left.comment.createdAt.localeCompare(right.comment.createdAt)))
    }
    // A gone reply stays only as long as something under it is still there.
    const live = new Set<string>()
    const visit = (view: CommentView): boolean => {
      const childLive = (childrenOf.get(view.comment.id) ?? []).map(visit).some(Boolean)
      const shown = !placeholderFor(view) || childLive || view.moreBelow
      if (shown) live.add(view.comment.id)
      return shown
    }
    for (const root of childrenOf.get(null) ?? []) visit(root)
    return { childrenOf, live }
  }, [comments, rank])

  const context: TreeContext = {
    detail,
    childrenOf,
    live,
    collapsed,
    toggle: (id) =>
      setCollapsed((previous) => {
        const next = new Set(previous)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    replyingTo,
    setReplyingTo,
    editing,
    setEditing,
    onContinue,
  }
  const roots = (childrenOf.get(null) ?? []).filter((view) => live.has(view.comment.id))

  if (roots.length === 0) return null
  return (
    <ul className="space-y-1">
      {roots.map((view) => (
        <CommentNode key={view.comment.id} view={view} depth={0} context={context} />
      ))}
    </ul>
  )
}

export function CommentSortPicker({ value, onChange }: { value: CommentSort; onChange: (sort: CommentSort) => void }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label="Sort replies">
      {(Object.keys(SORT_LABELS) as CommentSort[]).map((entry) => (
        <button
          key={entry}
          type="button"
          role="radio"
          aria-checked={value === entry}
          onClick={() => onChange(entry)}
          className={cn("min-h-9 rounded-full px-3 text-[13px]", value === entry ? "bg-secondary font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}
        >
          {SORT_LABELS[entry]}
        </button>
      ))}
    </div>
  )
}
