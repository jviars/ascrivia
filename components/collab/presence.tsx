"use client"

// Who else is in the writing room: their avatars in the header, ringed in their ink, and small ink
// beads on the binder pages they're in. Typing makes a bead and a ring breathe.

import { useEffect, useState } from "react"
import { CloudOff, Users } from "lucide-react"
import { UserAvatar } from "@/components/community/user-avatar"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import type { Peer, SessionStatus } from "@/lib/collab/session"
import { cn } from "@/lib/utils"

// Someone counts as writing for a few seconds after their last keystroke.
const WRITING_MS = 4000

const useNow = (every: number, active: boolean) => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), every)
    return () => window.clearInterval(timer)
  }, [every, active])
  return now
}

const isWriting = (peer: Peer, now: number) => peer.typedAt !== null && now - peer.typedAt < WRITING_MS

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

export interface BinderWriter {
  id: string
  name: string
  color: string
  writing: boolean
}

// The binder rows: who is on each page.
export function presenceByPage(peers: Peer[], now = Date.now()): Record<string, BinderWriter[]> {
  const byPage: Record<string, BinderWriter[]> = {}
  for (const peer of peers) {
    if (!peer.page) continue
    ;(byPage[peer.page] ??= []).push({ id: peer.user.id, name: peer.user.name, color: peer.user.color, writing: isWriting(peer, now) })
  }
  return byPage
}

export function useBinderPresence(peers: Peer[]) {
  const now = useNow(1000, peers.some((peer) => peer.typedAt !== null))
  return presenceByPage(peers, now)
}

export function BinderPresence({ writers }: { writers: BinderWriter[] | undefined }) {
  if (!writers?.length) return null
  const label = writers.map((writer) => `${writer.name} is ${writer.writing ? "writing" : "here"}`).join(", ")
  return (
    <span className="ml-2 flex shrink-0 items-center -space-x-1" role="img" aria-label={label} title={label}>
      {writers.slice(0, 3).map((writer) => (
        <span
          key={writer.id}
          className={cn("collab-bead", writer.writing && "is-writing")}
          style={{ "--ink": writer.color } as React.CSSProperties}
        />
      ))}
    </span>
  )
}

interface WritersHereProps {
  peers: Peer[]
  status: SessionStatus | null
  pageTitle: (page: string) => string | null
  // Opens the page they're on and brings their caret into view.
  onFind: (peer: Peer) => void
}

export function WritersHere({ peers, status, pageTitle, onFind }: WritersHereProps) {
  const now = useNow(1000, peers.some((peer) => peer.typedAt !== null))
  if (status === "offline") {
    return (
      <span className="inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted-foreground" role="status">
        <CloudOff className="h-3.5 w-3.5" />
        Reconnecting
      </span>
    )
  }
  if (peers.length === 0) return null

  const shown = peers.slice(0, 4)
  const hidden = peers.length - shown.length
  const writing = peers.filter((peer) => isWriting(peer, now))
  const summary =
    writing.length === 1
      ? `${firstName(writing[0].user.name)} is writing`
      : writing.length > 1
        ? `${writing.length} writing`
        : peers.length === 1
          ? `${firstName(peers[0].user.name)} is here`
          : `${peers.length} here`

  return (
    <TooltipProvider delayDuration={150}>
      <div className="mr-1 flex items-center gap-2" aria-label="Writing together">
        <span className="hidden text-[12.5px] text-muted-foreground xl:inline" aria-live="polite">
          {summary}
        </span>
        <div className="flex items-center -space-x-1.5">
          {shown.map((peer) => {
            const page = peer.page ? pageTitle(peer.page) : null
            const writingNow = isWriting(peer, now)
            const where = page ? `${writingNow ? "Writing" : "Reading"} in ${page}` : "In the binder"
            return (
              <Tooltip key={peer.user.id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => onFind(peer)}
                    className={cn("collab-avatar rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", writingNow && "is-writing")}
                    style={{ "--ink": peer.user.color } as React.CSSProperties}
                    aria-label={`${peer.user.name}. ${where}. Go to them.`}
                  >
                    <UserAvatar user={{ displayName: peer.user.name, avatarColor: peer.user.color, avatarMediaId: peer.user.avatarMediaId }} size="sm" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-[16rem]">
                  <p className="font-semibold">{peer.user.name}</p>
                  <p className="text-xs text-muted-foreground">{where}</p>
                </TooltipContent>
              </Tooltip>
            )
          })}
          {hidden > 0 ? (
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-muted-foreground shadow-[0_0_0_2px_hsl(var(--card))]">
              +{hidden}
            </span>
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  )
}

// Shown while a project opens from its room.
export function JoiningRoom({ status, detail }: { status: SessionStatus | null; detail: string | null }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 8000)
    return () => window.clearTimeout(timer)
  }, [])
  return (
    <div className="app-shell app-workspace flex items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <span className="collab-joining" aria-hidden="true">
          <Users className="h-5 w-5" />
        </span>
        <p className="font-serif text-xl">Opening the writing room</p>
        <p className="text-sm text-muted-foreground" role="status">
          {status === "offline" || slow
            ? detail ?? "Still trying to reach the room. Check your connection; this page keeps trying."
            : "Gathering everyone's latest pages."}
        </p>
      </div>
    </div>
  )
}

// A quiet line above the page when the room can't be reached, or this writer was let go.
export function RoomNotice({ status, detail }: { status: SessionStatus | null; detail: string | null }) {
  if (status === "denied") {
    return (
      <div role="alert" className="shrink-0 border-b border-warning/50 bg-warning/15 px-4 py-2 text-sm">
        {detail ?? "You no longer have access to this project."} Nothing more you write here will be shared.
      </div>
    )
  }
  return null
}
