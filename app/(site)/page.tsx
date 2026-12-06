"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { OpeningScreen } from "@/components/account/opening-screen"
import { useSession } from "@/components/account/session-provider"
import { FirstRunGate } from "@/components/setup/first-run-gate"

function Route() {
  const router = useRouter()
  const { status, error } = useSession()

  useEffect(() => {
    if (status === "signed-in") router.replace("/home")
    else if (status === "signed-out") router.replace("/login")
  }, [router, status])

  return <OpeningScreen error={status === "unavailable" ? error : null} />
}

// The circle's front door, which only decides where someone goes: setting the circle up while nobody
// has an account yet (components/setup/first-run-gate.tsx), their desk when they're signed in, and
// signing in otherwise.
export default function OpenCirclePage() {
  return (
    <FirstRunGate>
      <Route />
    </FirstRunGate>
  )
}
