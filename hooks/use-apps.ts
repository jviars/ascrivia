"use client"

import { useCallback, useEffect, useState } from "react"
import type { AppState, AppsReply } from "@/lib/apps/views"
import { getApps } from "@/lib/auth/circle-settings"

// The circle's apps as this person may see them (Settings → Apps). undefined while it loads, null if the
// server couldn't say. `set` swaps in one app after a change, so the page and the grid agree at once.
export function useApps(): { reply: AppsReply | null | undefined; reload: () => void; set: (app: AppState) => void } {
  const [reply, setReply] = useState<AppsReply | null | undefined>(undefined)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let alive = true
    getApps()
      .then((next) => {
        if (alive) setReply({ role: next.role, apps: next.apps })
      })
      .catch(() => {
        if (alive) setReply((current) => current ?? null)
      })
    return () => {
      alive = false
    }
  }, [version])
  return {
    reply,
    reload: useCallback(() => setVersion((value) => value + 1), []),
    set: useCallback((app: AppState) => setReply((current) => (current ? { ...current, apps: current.apps.map((entry) => (entry.id === app.id ? app : entry)) } : current)), []),
  }
}
