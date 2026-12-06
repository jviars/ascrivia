"use client"

import { useCallback, useEffect, useState } from "react"
import { getEmailState, type EmailState } from "@/lib/auth/circle-settings"

// Whether the circle can send email, and as whom, for the owner and co-owners (the Email app's page, and
// the "Email it" button on an invite). undefined while it loads, null if the server couldn't say.
export function useEmailState(enabled = true): { state: EmailState | null | undefined; reload: () => void; set: (state: EmailState) => void } {
  const [state, setState] = useState<EmailState | null | undefined>(undefined)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    getEmailState()
      .then((next) => {
        if (alive) setState(next)
      })
      .catch(() => {
        if (alive) setState(null)
      })
    return () => {
      alive = false
    }
  }, [enabled, version])
  return { state, reload: useCallback(() => setVersion((value) => value + 1), []), set: setState }
}
