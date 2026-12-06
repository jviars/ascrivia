"use client"

import { useEffect, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { OpeningScreen } from "@/components/account/opening-screen"
import { SetupProblem } from "@/components/setup/setup-problem"
import { useSetupStatus, type SetupStatus } from "@/hooks/use-setup-status"

// Around the pages someone reaches before they have an account (the front door, sign-in, the page that
// says the circle is invite-only, an invite link): while nobody has set the circle up, it sends them
// to /setup, and while the circle isn't ready, it says it's starting up, or what to fix, instead of a
// page that couldn't work. If the server can't be asked, the page shows as usual. `fallback` is what
// shows while it finds out (a calm "Opening Ascrivia…" unless the page sits in a layout of its own).
// A page that wants to know more (where the circle runs, for what it says) can pass a function, which
// is given the status once it's known (null if the server couldn't be asked).
export function FirstRunGate({ children, fallback }: { children: ReactNode | ((status: SetupStatus | null) => ReactNode); fallback?: ReactNode }) {
  const router = useRouter()
  const { status, loading, checking, check } = useSetupStatus()
  const needsOwner = status?.needsOwner === true

  useEffect(() => {
    if (needsOwner) router.replace("/setup")
  }, [needsOwner, router])

  const waiting = fallback === undefined ? <OpeningScreen /> : fallback
  if (loading) return <>{waiting}</>
  if (status && !status.ready) return <SetupProblem status={status} onCheck={check} checking={checking} />
  if (needsOwner) return <>{fallback === undefined ? <OpeningScreen message="Taking you to set up your circle…" /> : fallback}</>
  return <>{typeof children === "function" ? children(status) : children}</>
}
