"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { AuthError, type Session } from "@/lib/auth/types"
import { getAccount, getAuth } from "@/lib/cloud/client"
import { subscribeCloudChanges } from "@/lib/cloud/local-db"
import { CommunityError } from "@/lib/community/api"
import type { User } from "@/lib/community/types"

type SessionStatus = "loading" | "signed-out" | "signed-in" | "unavailable"

interface SessionState {
  status: SessionStatus
  session: Session | null
  user: User | null
  error: string | null
}

const SessionContext = createContext<SessionState>({ status: "loading", session: null, user: null, error: null })

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: "loading", session: null, user: null, error: null })
  const [ready, setReady] = useState(false)

  // Wait until the stored sign-in has been read.
  useEffect(() => {
    let alive = true
    getAuth()
      .ready()
      .then(() => {
        if (alive) setReady(true)
      })
      .catch((error: unknown) => {
        console.error("Could not prepare Ascrivia:", error)
        if (alive) {
          setState({
            status: "unavailable",
            session: null,
            user: null,
            error: "This browser won't let Ascrivia store anything. Private windows and some privacy settings block it.",
          })
        }
      })
    return () => {
      alive = false
    }
  }, [])

  const refresh = useCallback(async () => {
    const session = getAuth().getSession()
    if (!session) {
      setState({ status: "signed-out", session: null, user: null, error: null })
      return
    }
    // Just signed in: pages behind sign-in wait for the profile rather than sending the writer back to
    // sign in while it loads (a new account's first one takes a moment to make).
    setState((current) => (current.status === "signed-out" ? { status: "loading", session, user: null, error: null } : current))
    try {
      // Creates the profile on a new account's first sign-in.
      const user = await getAccount().ensureProfile()
      setState({ status: "signed-in", session, user, error: null })
    } catch (error) {
      const signedOut = error instanceof AuthError || (error instanceof CommunityError && error.code === "signed-out")
      if (signedOut) {
        await getAuth().signOut()
        setState({ status: "signed-out", session: null, user: null, error: null })
        return
      }
      // Signed in, but the server can't be reached. Don't sign anyone out over a bad connection.
      setState({
        status: "unavailable",
        session,
        user: null,
        error: error instanceof Error ? error.message : "Couldn't reach Ascrivia. Check your connection and reload.",
      })
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    void refresh()
    const unsubscribeAuth = getAuth().subscribe(() => void refresh())
    const unsubscribeCloud = subscribeCloudChanges((collections) => {
      if (collections.includes("users")) void refresh()
    })
    return () => {
      unsubscribeAuth()
      unsubscribeCloud()
    }
  }, [ready, refresh])

  const value = useMemo(() => state, [state])
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export const useSession = () => useContext(SessionContext)

// For pages behind sign-in: the layout only renders them once a user is loaded.
export function useSignedInUser(): User {
  const { user } = useSession()
  if (!user) throw new Error("useSignedInUser needs a signed-in session.")
  return user
}
