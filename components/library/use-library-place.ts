"use client"

// Where a reader is in a Library book, kept on the server as well as this device, so the book opens at
// the same page on their phone and their computer. The readers (components/e-reader.tsx and
// pdf-reader.tsx) ask for the place once and report each page turn; the turns are sent a few seconds
// apart, and the last one as the page closes.

import { useCallback, useEffect, useRef, useState } from "react"
import { getLibraryEntry, saveLibraryPlace, type LibraryEntryView } from "@/lib/library"

const SEND_AFTER_MS = 3000

export interface LibraryPlace {
  // The book's key in the Library ("work:<id>" or "own:<id>").
  book: string | null
  // The book's entry: undefined while it's being asked for, null if they haven't opened it before (or it
  // couldn't be asked for, when the place on this device is all there is).
  entry: LibraryEntryView | null | undefined
  report: (place: { fraction: number; place: string }) => void
  // Sends the last page turn now, for a page that wants to show how far they got.
  flush: () => Promise<void>
}

export function useLibraryPlace(book: string | null): LibraryPlace {
  // Kept with the book it's for, so a reader opening another book never gets this one's place.
  const [found, setFound] = useState<{ book: string; entry: LibraryEntryView | null } | null>(null)
  const pending = useRef<{ fraction: number; place: string } | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!book) return
    let live = true
    getLibraryEntry(book)
      .then((entry) => live && setFound({ book, entry }))
      .catch(() => live && setFound({ book, entry: null }))
    return () => {
      live = false
    }
  }, [book])

  const send = useCallback(
    async (keepalive: boolean) => {
      window.clearTimeout(timer.current)
      const next = pending.current
      pending.current = null
      if (next && book) await saveLibraryPlace(book, next, keepalive)
    },
    [book],
  )

  const report = useCallback(
    (place: { fraction: number; place: string }) => {
      pending.current = place
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void send(false), SEND_AFTER_MS)
    },
    [send],
  )

  const flush = useCallback(() => send(false), [send])

  useEffect(() => {
    const onHide = () => void send(true)
    window.addEventListener("pagehide", onHide)
    return () => {
      window.removeEventListener("pagehide", onHide)
      void send(true)
    }
  }, [send])

  return { book, entry: found && found.book === book ? found.entry : undefined, report, flush }
}

/** The place the server has, if it's one the reader wrote down as JSON, with when it was saved. */
export function remotePlace<T>(entry: LibraryEntryView | null | undefined, read: (value: Record<string, unknown>) => T | null): (T & { at: string }) | null {
  if (!entry?.place || !entry.readAt) return null
  try {
    const parsed = JSON.parse(entry.place) as unknown
    const value = parsed && typeof parsed === "object" ? read(parsed as Record<string, unknown>) : null
    return value ? { ...value, at: entry.readAt } : null
  } catch {
    return null
  }
}

/** Whether the page was opened to read straight away ("Continue reading" adds ?read=1), said only once. */
export function openOnArrival(): boolean {
  const url = new URL(window.location.href)
  if (!url.searchParams.has("read")) return false
  url.searchParams.delete("read")
  window.history.replaceState(window.history.state, "", url)
  return true
}
