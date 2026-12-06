"use client"

import { useEffect, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import { OpeningScreen } from "@/components/account/opening-screen"
import { useSession } from "@/components/account/session-provider"
import { FirstRunGate } from "@/components/setup/first-run-gate"

export { OpeningScreen }

function GoToSignIn() {
  const router = useRouter()
  const pathname = usePathname()
  useEffect(() => {
    router.replace(`/login?next=${encodeURIComponent(pathname || "/home")}`)
  }, [pathname, router])
  return <OpeningScreen message="Taking you to sign in…" />
}

// Pages behind sign-in. Pages are drawn in the browser, so the check happens here; the server
// checks every request for data again on its own (app/api/cloud). Nobody signed in is sent to sign in,
// or to set the circle up when it has no owner yet; if the circle isn't running, that is said instead
// (components/setup/first-run-gate.tsx).
export function RequireSession({ children }: { children: ReactNode }) {
  const { status, error } = useSession()

  if (status === "signed-in") return <>{children}</>
  if (status === "signed-out") {
    return (
      <FirstRunGate>
        <GoToSignIn />
      </FirstRunGate>
    )
  }
  if (status === "unavailable") {
    return (
      <FirstRunGate>
        <OpeningScreen error={error} />
      </FirstRunGate>
    )
  }
  return <OpeningScreen />
}
