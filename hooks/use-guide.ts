"use client"

import { useCallback, useEffect, useState } from "react"
import { getGuide, markGuide, setGuideHidden } from "@/lib/auth/getting-started"
import type { GuideMark, GuideReply } from "@/lib/getting-started"

export interface GuideState {
  // undefined while it loads, null if the server couldn't say (the guide just stays out of the way).
  reply: GuideReply | null | undefined
  // Records steps done; the screen changes at once and the server is told after.
  mark: (marks: GuideMark[]) => Promise<void>
  hide: (hidden: boolean) => Promise<void>
  reload: () => void
}

/** The first-run guide as this writer sees it (lib/getting-started.ts). */
export function useGuide(): GuideState {
  const [reply, setReply] = useState<GuideReply | null | undefined>(undefined)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    getGuide()
      .then(({ guide }) => {
        if (alive) setReply(guide)
      })
      .catch(() => {
        if (alive) setReply((current) => current ?? null)
      })
    return () => {
      alive = false
    }
  }, [version])

  const mark = useCallback(async (marks: GuideMark[]) => {
    setReply((current) => (current ? { ...current, marks: [...new Set([...current.marks, ...marks])] } : current))
    try {
      const saved = await markGuide(marks)
      setReply((current) => (current ? { ...current, hidden: saved.hidden, marks: saved.marks } : current))
    } catch {
      // The step still shows as done until the page is opened again; nothing the writer needs to fix.
    }
  }, [])

  const hide = useCallback(async (hidden: boolean) => {
    setReply((current) => (current ? { ...current, hidden } : current))
    try {
      await setGuideHidden(hidden)
    } catch (error) {
      // It didn't save, so the guide goes back to how it was.
      setReply((current) => (current ? { ...current, hidden: !hidden } : current))
      throw error
    }
  }, [])

  return { reply, mark, hide, reload: useCallback(() => setVersion((value) => value + 1), []) }
}
