"use client"

import { useCallback, useEffect, useRef, useState } from "react"

// What GET /api/setup says (app/api/setup/route.ts). Never a value: only whether each piece is in place.
export interface SetupStatus {
  ready: boolean
  platform: "railway" | "compose" | "server"
  database: "ok" | "starting" | "not_connected" | "unreachable" | "migration_failed"
  migration: { problem: "wrong_password" | "unreachable" | "bad_url" | "services_not_ready" | "migration_failed"; detail: string | null } | null
  // Nobody has an account yet: the first person to open the circle sets it up.
  needsOwner: boolean
  // While the circle needs an owner: where the setup code comes from (the ASCRIVIA_SETUP_CODE variable,
  // or made from JWT_SECRET and shown in the server's log). Never the code itself.
  codeSource: "variable" | "derived" | null
}

// While the database is being brought up to date the answer changes within a minute; a problem that
// needs someone to fix it is asked about now and then.
const STARTING_MS = 3_000
const WAITING_MS = 15_000

export interface SetupState {
  // Null until the server has answered (or when it can't be asked).
  status: SetupStatus | null
  // The first answer hasn't come yet.
  loading: boolean
  // A check is running right now.
  checking: boolean
  check: () => void
}

/**
 * Asks the server whether the circle is ready: every 3 seconds while the database is starting, every
 * 15 while something is wrong, and not at all once everything runs. When it turns ready after having
 * been unready, the page reloads, so the session and settings start from scratch (the page that told
 * people to wait goes away by itself).
 */
export function useSetupStatus(): SetupState {
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const wasUnready = useRef(false)
  const timer = useRef<number | null>(null)
  const alive = useRef(true)

  const check = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    setChecking(true)
    fetch("/api/setup", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<SetupStatus>) : null))
      .catch(() => null)
      .then((next) => {
        if (!alive.current) return
        setChecking(false)
        setLoading(false)
        if (!next) {
          // Couldn't ask: pages carry on, and the check is tried again in a while.
          timer.current = window.setTimeout(check, WAITING_MS)
          return
        }
        if (!next.ready) wasUnready.current = true
        else if (wasUnready.current) {
          window.location.reload()
          return
        }
        setStatus(next)
        if (!next.ready) timer.current = window.setTimeout(check, next.database === "starting" ? STARTING_MS : WAITING_MS)
      })
  }, [])

  useEffect(() => {
    alive.current = true
    check()
    return () => {
      alive.current = false
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [check])

  return { status, loading, checking, check }
}
