"use client"

import { Suspense, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "@/components/account/session-provider"
import { UserAvatar } from "@/components/community/user-avatar"
import { FirstRunGate } from "@/components/setup/first-run-gate"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { getAuth } from "@/lib/cloud/client"

// Only same-site paths, so a crafted link can't send someone elsewhere after signing in.
const safeNext = (value: string | null) => (value && value.startsWith("/") && !value.startsWith("//") ? value : "/home")

function EmailSignIn() {
  const router = useRouter()
  const params = useSearchParams()
  const next = safeNext(params.get("next"))
  const { user } = useSession()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await getAuth().signInWithPassword(email, password)
      router.push(next)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not sign in.")
      setBusy(false)
    }
  }

  return (
    <div>
      <h1 className="font-serif text-[2.1rem] font-medium leading-tight">Welcome back</h1>
      <p className="mt-1 text-muted-foreground">Sign in to get back to your desk.</p>

      {user ? (
        <div className="mt-5 flex items-center gap-3 rounded-2xl bg-card p-3.5 shadow-[0_0_0_2px_hsl(var(--spine))] dark:shadow-[0_0_0_2px_hsl(var(--ribbon-final))]">
          <UserAvatar user={user} size="md" />
          <p className="min-w-0 flex-1 text-sm">
            Signed in as <span className="font-semibold">{user.displayName}</span>
          </p>
          <Button size="sm" onClick={() => router.push(next)}>
            Continue
          </Button>
        </div>
      ) : null}

      <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
        <div className="space-y-1.5">
          <Label htmlFor="login-email">Email</Label>
          <Input id="login-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <Label htmlFor="login-password">Password</Label>
            <Link href="/reset-password" className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              Forgot your password?
            </Link>
          </div>
          <Input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </div>

        {error ? (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive-text">
            {error}
          </p>
        ) : null}

        <Button type="submit" size="lg" className="w-full" disabled={busy || !email.trim() || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      <p className="mt-6 border-t border-border pt-5 text-center text-sm text-muted-foreground">New here? You’ll need an invite link from someone in the circle.</p>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        <Link href="/about" className="underline-offset-2 hover:text-foreground hover:underline">
          About Ascrivia
        </Link>
      </p>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <FirstRunGate fallback={null}>
        <EmailSignIn />
      </FirstRunGate>
    </Suspense>
  )
}
