"use client"

import { use, useCallback, useEffect, useMemo, useRef } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Lock } from "lucide-react"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { EReader, type ReaderNote } from "@/components/e-reader"
import { Button } from "@/components/ui/button"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { notifyFailure, notifyInfo, notifySuccess } from "@/lib/notify"

// How often a reader's place is sent while they stay in one chapter.
const PROGRESS_EVERY_MS = 20_000

// A friend's shared manuscript, read from their latest saved draft. It refreshes when they save.
export default function ReadSharePage({ params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = use(params)
  const router = useRouter()
  const celebrate = useBadgeCelebration()
  const { data: opened, error } = useCloudQuery(() => getCommunity().openShare(shareId), [shareId], {
    collections: ["shares", "projects", "readerComments", "blocks"],
  })

  const notes = useMemo<ReaderNote[]>(
    () =>
      (opened?.comments ?? []).map(({ comment, author }) => ({
        id: comment.id,
        chapterId: comment.chapterId,
        quote: comment.quote,
        text: comment.text,
        authorName: author.displayName,
        createdAt: comment.createdAt,
      })),
    [opened?.comments],
  )

  // Sends the reader's furthest point in each chapter: at once on a new chapter, then now and then.
  const lastSent = useRef<{ chapterId: string; fraction: number; at: number } | null>(null)
  const reportProgress = useCallback(
    ({ chapterId, fraction }: { chapterId: string; fraction: number }) => {
      const previous = lastSent.current
      const sameChapter = previous?.chapterId === chapterId
      if (sameChapter && fraction <= previous.fraction) return
      if (sameChapter && fraction < 0.95 && Date.now() - previous.at < PROGRESS_EVERY_MS) return
      lastSent.current = { chapterId, fraction, at: Date.now() }
      void getCommunity()
        .recordReadingProgress(shareId, { chapterId, fraction })
        .catch(() => {
          // A missed update is caught up by the next page turn.
        })
    },
    [shareId],
  )

  // Readers hear once, on first opening a manuscript, that the writer sees how far they read.
  const ownerFirstName = opened?.owner.displayName.split(" ")[0] ?? ""
  const isReader = Boolean(opened) && opened?.role !== "owner"
  useEffect(() => {
    if (!isReader || !ownerFirstName) return
    const key = `ascrivia-read-notice:${shareId}`
    try {
      if (window.localStorage.getItem(key)) return
      window.localStorage.setItem(key, "1")
    } catch {
      // Without storage the notice still sits in the reader's panels.
    }
    notifyInfo(`${ownerFirstName} can see how far you've read and what you react to.`)
  }, [isReader, ownerFirstName, shareId])

  const close = () => {
    if (window.history.length > 1) router.back()
    else router.push("/shared")
  }

  if (error) {
    return (
      <div className="app-workspace flex min-h-dvh items-center justify-center p-4">
        <div className="max-w-md space-y-4 rounded-2xl border border-overlay/10 bg-background/80 p-6 text-center backdrop-blur">
          <Lock className="mx-auto h-6 w-6" />
          <h1 className="text-lg font-semibold">This manuscript isn't available</h1>
          <p className="text-sm text-muted-foreground">{error.message}</p>
          <Button asChild>
            <Link href="/shared">Shared with you</Link>
          </Button>
        </div>
      </div>
    )
  }

  if (!opened) return <div className="app-workspace min-h-dvh" />

  const canComment = opened.role === "commenter" || opened.role === "co-writer" || opened.role === "editor" || opened.role === "owner"

  return (
    <EReader
      book={opened.book}
      progressKey={`share:${opened.share.id}`}
      notes={notes}
      onAddNote={
        canComment && opened.role !== "owner"
          ? async (input) => {
              try {
                await getCommunity().addReaderComment(shareId, input)
                notifySuccess(`Comment sent to ${opened.owner.displayName.split(" ")[0]}.`)
                celebrate()
                return true
              } catch (caught) {
                notifyFailure(caught, "Could not save your comment.")
                return false
              }
            }
          : undefined
      }
      onReact={
        canComment && opened.role !== "owner"
          ? async (input) => {
              try {
                await getCommunity().addReaderReaction(shareId, input)
                return true
              } catch (caught) {
                notifyFailure(caught, "Could not send that reaction.")
                return false
              }
            }
          : undefined
      }
      onProgress={opened.role === "owner" ? undefined : reportProgress}
      progressNotice={
        opened.role === "owner" ? undefined : `${opened.owner.displayName.split(" ")[0]} can see how far you've read and what you react to.`
      }
      onClose={close}
    />
  )
}
