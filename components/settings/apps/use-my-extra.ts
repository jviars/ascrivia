"use client"

import { useEffect, useState } from "react"
import type { AppId } from "@/lib/apps/registry"
import type { AppState } from "@/lib/apps/views"
import { getMyApp } from "@/lib/auth/circle-settings"
import { forgetWritingTools } from "@/lib/auth/writing-apps"

/**
 * What an app tells a writer who turned it on for themselves, beyond their own settings (the app's `describePersonal`):
 * where their scenes go, the address Amazon has to approve. Null until it arrives, and when they haven't turned it on.
 * Also makes the writing room and the Publish page ask again which tools are on, since this page just changed that.
 */
export function useMyExtra(id: AppId, state: AppState): Record<string, unknown> | null {
  const [extra, setExtra] = useState<Record<string, unknown> | null>(null)
  const on = state.on && Boolean(state.mine?.on)
  useEffect(() => {
    forgetWritingTools()
    if (!on) {
      setExtra(null)
      return
    }
    let alive = true
    getMyApp(id)
      .then((reply) => {
        if (alive) setExtra(reply.me.extra)
      })
      .catch(() => {
        if (alive) setExtra(null)
      })
    return () => {
      alive = false
    }
  }, [id, on, state.on])
  return extra
}
