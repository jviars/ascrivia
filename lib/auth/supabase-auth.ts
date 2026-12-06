// Real accounts: email and password through Supabase Auth, which the circle's server forwards at
// /auth/v1 on its own address. Accounts are made by the circle's server, never here (lib/auth/
// circle-access.ts). The browser only holds the writer's own session; everything else goes through the
// circle's server with the access token.

import { createClient, type AuthError as SupabaseAuthError, type Session as SupabaseSession, type SupabaseClient } from "@supabase/supabase-js"
import { STORAGE_KEYS } from "../brand"
import { AuthError, type AuthClient, type Session } from "./types"

const STORAGE_KEY = STORAGE_KEYS.auth

// Plain words for the errors people actually run into.
const explain = (error: SupabaseAuthError | Error): AuthError => {
  const message = error.message || ""
  const code = (error as { code?: string }).code ?? ""
  const status = (error as { status?: number }).status
  if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) {
    return new AuthError("That email and password don't match an account.")
  }
  if (code === "otp_expired" || code === "flow_state_expired" || /expired|invalid.*(token|link)|token.*invalid/i.test(message)) {
    return new AuthError("That link has run out or was already used. Ask for a new one.")
  }
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit" || status === 429) {
    return new AuthError("Too many tries just now. Wait a little while, then try again.")
  }
  if (code === "weak_password" || /password/i.test(message)) return new AuthError(message)
  if (/fetch|network/i.test(message)) return new AuthError("Couldn't reach Ascrivia. Check your connection and try again.")
  return new AuthError(message || "Something went wrong signing in. Try again.")
}

// For pages drawn on the server: nobody is signed in there, and nothing can sign in.
export function signedOutAuth(): AuthClient {
  const browserOnly = async (): Promise<never> => {
    throw new AuthError("Sign in from your browser.")
  }
  return {
    ready: async () => {},
    getSession: () => null,
    subscribe: () => () => {},
    getAccessToken: async () => null,
    signOut: async () => {},
    signInWithPassword: browserOnly,
    redeemRecoveryToken: browserOnly,
    updatePassword: browserOnly,
    getEmail: async () => null,
    signOutEverywhere: browserOnly,
    signOutElsewhere: browserOnly,
  }
}

export function createSupabaseAuth(url: string, publishableKey: string): AuthClient {
  const supabase: SupabaseClient = createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // The circle's own links carry a one-time token that /reset-password redeems itself
      // (redeemRecoveryToken), so nothing is read from the address bar. The implicit flow lets that
      // token work on another device than the one that asked for it.
      detectSessionInUrl: false,
      flowType: "implicit",
      storageKey: STORAGE_KEY,
    },
  })

  const listeners = new Set<(session: Session | null) => void>()
  let current: Session | null = null
  let resolveReady: () => void = () => {}
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve
  })

  const adopt = (next: SupabaseSession | null) => {
    const userId = next?.user.id ?? null
    // Token refreshes keep the same writer; only a change of writer is news.
    if (userId === (current?.userId ?? null)) return
    current = userId ? { userId, signedInAt: next?.user.last_sign_in_at ?? new Date().toISOString() } : null
    for (const listener of Array.from(listeners)) listener(current)
  }

  if (typeof window !== "undefined") {
    supabase.auth.onAuthStateChange((event, session) => {
      // Called inside Supabase's own lock; anything async waits a tick so it can't deadlock.
      setTimeout(() => {
        adopt(session)
        if (event === "INITIAL_SESSION") resolveReady()
      }, 0)
    })
  } else {
    resolveReady()
  }

  const sessionFrom = (session: SupabaseSession | null): Session => {
    if (!session) throw new AuthError("Something went wrong signing in. Try again.")
    adopt(session)
    return current as Session
  }

  return {
    ready: () => readyPromise,
    getSession: () => current,

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async getAccessToken() {
      // getSession refreshes an expired token before handing it over.
      const { data } = await supabase.auth.getSession()
      return data.session?.access_token ?? null
    },

    async signOut() {
      await supabase.auth.signOut({ scope: "local" })
      adopt(null)
    },

    async signInWithPassword(email, password) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw explain(error)
      return sessionFrom(data.session)
    },

    async redeemRecoveryToken(tokenHash) {
      const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" })
      if (error) throw explain(error)
      return sessionFrom(data.session)
    },

    async updatePassword(password) {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw explain(error)
    },

    async getEmail() {
      const { data } = await supabase.auth.getUser()
      return data.user?.email ?? null
    },

    async signOutEverywhere() {
      const { error } = await supabase.auth.signOut({ scope: "global" })
      if (error) throw explain(error)
      adopt(null)
    },

    async signOutElsewhere() {
      const { error } = await supabase.auth.signOut({ scope: "others" })
      if (error) throw explain(error)
    },
  }
}
