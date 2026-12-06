"use client"

import { useState } from "react"
import { Check, MessageSquareQuote, RotateCcw, Send } from "lucide-react"
import { ReadingReport } from "@/components/community/reading-report"
import { UserAvatar } from "@/components/community/user-avatar"
import { UserText } from "@/components/community/user-text"
import { Button } from "@/components/ui/button"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { formatRelativeTime } from "@/lib/community/text"
import { notifyError } from "@/lib/notify"
import { cn } from "@/lib/utils"

// Comments others in the circle left while reading a shared manuscript. They live with the share,
// not inside the project, so the .quill file stays the writer's own.
export function ReaderCommentsPanel({ projectId, onShare }: { projectId: string; onShare: () => void }) {
  const [showResolved, setShowResolved] = useState(false)
  const { data, error } = useCloudQuery(() => getCommunity().listProjectComments(projectId), [projectId], {
    collections: ["readerComments", "users"],
  })
  const { data: shares } = useCloudQuery(() => getCommunity().listMyShares(), [], { collections: ["shares"] })
  const isShared = Boolean(shares?.some((share) => share.projectId === projectId))

  if (error) return <p className="text-sm text-destructive-text">{error.message}</p>
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>

  const open = data.filter((view) => !view.comment.resolved)
  const resolved = data.filter((view) => view.comment.resolved)
  const visible = showResolved ? resolved : open

  const setResolved = async (commentId: string, value: boolean) => {
    try {
      await getCommunity().setCommentResolved(commentId, value)
    } catch (caught) {
      notifyError(caught instanceof Error ? caught.message : "Couldn’t update that comment. Try again in a moment.")
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {isShared ? "People you’ve shared with can comment as they read." : "Share this project with people in the circle to get comments."}
        </p>
        <Button variant="outline" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={onShare}>
          <Send className="mr-1 h-3 w-3" />
          Share
        </Button>
      </div>

      {isShared ? <ReadingReport projectId={projectId} /> : null}

      {resolved.length > 0 ? (
        <div className="flex gap-1 text-xs">
          <button type="button" className={cn("rounded-md px-2 py-1", !showResolved ? "bg-primary/15 font-semibold" : "text-muted-foreground")} onClick={() => setShowResolved(false)}>
            Open ({open.length})
          </button>
          <button type="button" className={cn("rounded-md px-2 py-1", showResolved ? "bg-primary/15 font-semibold" : "text-muted-foreground")} onClick={() => setShowResolved(true)}>
            Resolved ({resolved.length})
          </button>
        </div>
      ) : null}

      {visible.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          <MessageSquareQuote className="mx-auto mb-2 h-5 w-5" />
          {showResolved ? "No resolved comments." : "No comments yet."}
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map(({ comment, author }) => (
            <li key={comment.id} className="rounded-lg border border-border bg-background/60 p-3">
              <div className="mb-2 flex items-center gap-2">
                <UserAvatar user={author} size="xs" />
                <span className="truncate text-xs font-semibold">{author.displayName}</span>
                <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{formatRelativeTime(comment.createdAt)}</span>
              </div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{comment.chapterTitle}</p>
              {comment.quote ? (
                <blockquote className="mb-2 border-l-2 border-primary/40 pl-2 text-xs italic text-muted-foreground">“{comment.quote}”</blockquote>
              ) : null}
              <UserText text={comment.text} className="text-sm" />
              <div className="mt-2 flex justify-end">
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => void setResolved(comment.id, !comment.resolved)}>
                  {comment.resolved ? (
                    <>
                      <RotateCcw className="mr-1 h-3 w-3" /> Reopen
                    </>
                  ) : (
                    <>
                      <Check className="mr-1 h-3 w-3" /> Resolve
                    </>
                  )}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
