"use client"

// A project the writer can read but not change right now: an editor only ever suggests, and
// suggestions travel through the writing room, so without a room to join the page stays as it is. The
// editor reads this to stop the page taking typing.

import { createContext, useState } from "react"
import { Lock, X } from "lucide-react"

export const EditorLockContext = createContext<boolean>(false)

export const ROOM_LOCK_COPY = {
  title: "Read-only for now",
  body: "Your suggestions go through the writing room, and it couldn't be reached. You can still read every page. Try again in a little while.",
}

export function RoomLockBanner() {
  const [hidden, setHidden] = useState(false)
  if (hidden) return null
  return (
    <div role="status" className="fixed left-1/2 top-3 z-[95] flex w-[min(760px,calc(100vw-1.5rem))] -translate-x-1/2 flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-popover px-4 py-3 text-sm text-popover-foreground shadow-xl">
      <Lock className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{ROOM_LOCK_COPY.title}</p>
        <p className="text-muted-foreground">{ROOM_LOCK_COPY.body}</p>
      </div>
      <button
        type="button"
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-overlay/10 hover:text-foreground"
        aria-label="Hide this note"
        onClick={() => setHidden(true)}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
