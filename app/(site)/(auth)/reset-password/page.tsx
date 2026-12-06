"use client"

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { KeyRound, MailCheck, UserRound } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { FormError, PasswordField } from "@/components/auth/auth-fields"
import { FirstRunGate } from "@/components/setup/first-run-gate"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MIN_PASSWORD } from "@/lib/auth/password"
import { recoverWithKey, requestResetLink } from "@/lib/auth/circle-access"
import { getAuth } from "@/lib/cloud/client"

const BackToSignIn = ({ lead }: { lead: string }) => (
  <div className="mt-6 border-t border-border pt-5 text-center text-sm">
    {lead}{" "}
    <Link href="/login" className="font-semibold underline-offset-2 hover:underline">
      Back to sign in
    </Link>
  </div>
)

// Turns a one-time token (from an emailed link, a link the owner made, or a spare key) into a sign-in,
// so the next step can ask for the new password. The token works once, so it's redeemed only once.
function RedeemToken({ tokenHash, onSignedIn }: { tokenHash: string; onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    getAuth()
      .redeemRecoveryToken(tokenHash)
      .then(onSignedIn)
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "That link didn’t work. Ask for a new one."))
  }, [tokenHash, onSignedIn])

  if (error) {
    return (
      <div>
        <h1 className="font-serif text-[2.1rem] font-medium leading-tight">That link didn’t work</h1>
        <p className="mt-2 text-muted-foreground">{error}</p>
        <Button size="lg" className="mt-5 w-full" asChild>
          <Link href="/reset-password">Ask for a new link</Link>
        </Button>
        <BackToSignIn lead="Remembered it?" />
      </div>
    )
  }
  return <p className="text-muted-foreground">Opening your link…</p>
}

// "Use a spare key": the owner's way back in when the circle can't email a link.
function UseSpareKey({ onToken, onBack }: { onToken: (tokenHash: string) => void; onBack: () => void }) {
  const [email, setEmail] = useState("")
  const [key, setKey] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const made = await recoverWithKey(email.trim(), key.trim())
      onToken(made.tokenHash)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That didn’t work. Try again.")
      setBusy(false)
    }
  }

  return (
    <div>
      <KeyRound className="h-9 w-9 text-primary" aria-hidden="true" />
      <h1 className="mt-4 font-serif text-[2.1rem] font-medium leading-tight">Use a spare key</h1>
      <p className="mt-1 text-muted-foreground">
        The circle’s owner saved eight of these when they set it up. Type your email and one of them, and you’ll choose a new password.
      </p>
      <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
        <div className="space-y-1.5">
          <Label htmlFor="key-email">Email</Label>
          <Input id="key-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="key-key">Spare key</Label>
          <Input
            id="key-key"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={key}
            maxLength={500}
            onChange={(event) => setKey(event.target.value)}
            aria-describedby="key-key-hint"
            className="font-mono tracking-wider"
            required
          />
          <p id="key-key-hint" className="text-xs text-muted-foreground">Like 7K4M-PQ2X-9DRF. Dashes and capital letters don’t matter. Each key works once.</p>
        </div>
        <FormError message={error} />
        <Button type="submit" size="lg" className="w-full" disabled={busy || !email.trim() || key.trim().length < 12}>
          {busy ? "Checking…" : "Continue"}
        </Button>
      </form>
      <div className="mt-6 border-t border-border pt-5 text-center text-sm">
        <button type="button" onClick={onBack} className="font-semibold underline-offset-2 hover:underline">
          Back
        </button>
      </div>
    </div>
  )
}

// Asks for the email that gets the reset link, and explains the other ways in when the circle can't send one.
function AskForLink({ onToken }: { onToken: (tokenHash: string) => void }) {
  const [step, setStep] = useState<"email" | "sent" | "no-email" | "key">("email")
  const [email, setEmail] = useState("")
  const [ownerName, setOwnerName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const answer = await requestResetLink(email.trim())
      setOwnerName(answer.ownerName)
      setStep(answer.sent ? "sent" : "no-email")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn’t send the link. Try again.")
    } finally {
      setBusy(false)
    }
  }

  if (step === "key") return <UseSpareKey onToken={onToken} onBack={() => setStep("email")} />

  if (step === "sent") {
    return (
      <div>
        <MailCheck className="h-9 w-9 text-primary" aria-hidden="true" />
        <h1 className="mt-4 font-serif text-[2.1rem] font-medium leading-tight">Check your email</h1>
        <p className="mt-2 text-muted-foreground">
          If <span className="font-semibold text-foreground">{email.trim()}</span> has an account in this circle, a link to choose a new password is on its way. It works once and lasts a day.
        </p>
        <p className="mt-4 text-sm text-muted-foreground">Nothing there after a few minutes? Check your spam folder, or ask the circle’s owner to make you a link.</p>
        <BackToSignIn lead="Done here?" />
      </div>
    )
  }

  if (step === "no-email") {
    return (
      <div>
        <UserRound className="h-9 w-9 text-primary" aria-hidden="true" />
        <h1 className="mt-4 font-serif text-[2.1rem] font-medium leading-tight">This circle can’t send email yet</h1>
        <p className="mt-2 text-muted-foreground">
          Ask {ownerName ?? "the circle’s owner"} to make you a reset link. They make one in Settings → People, next to your name, and send it to you in a text or a message.
        </p>
        <p className="mt-4 text-sm text-muted-foreground">Are you the owner? Use one of the spare keys you saved when you set the circle up.</p>
        <Button size="lg" className="mt-4 w-full" onClick={() => setStep("key")}>
          <KeyRound />
          Use a spare key
        </Button>
        <BackToSignIn lead="Remembered it?" />
      </div>
    )
  }

  return (
    <div>
      <h1 className="font-serif text-[2.1rem] font-medium leading-tight">Forgot your password?</h1>
      <p className="mt-1 text-muted-foreground">We’ll email you a link to choose a new one, if this circle can send email.</p>
      <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
        <div className="space-y-1.5">
          <Label htmlFor="reset-email">Email</Label>
          <Input id="reset-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </div>
        <FormError message={error} />
        <Button type="submit" size="lg" className="w-full" disabled={busy || !email.trim()}>
          {busy ? "Sending…" : "Send the link"}
        </Button>
      </form>
      <div className="mt-6 space-y-3 border-t border-border pt-5 text-center text-sm">
        <p>
          <button type="button" onClick={() => setStep("key")} className="font-semibold underline-offset-2 hover:underline">
            Use a spare key
          </button>
          <span className="text-muted-foreground"> (for the owner)</span>
        </p>
        <p>
          Remembered it?{" "}
          <Link href="/login" className="font-semibold underline-offset-2 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  )
}

// Signed in from a link or a spare key (or already signed in): choose the new password.
function ChooseNewPassword() {
  const router = useRouter()
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await getAuth().updatePassword(password)
      // A reset may follow a lost phone or a leaked password: every other sign-in ends.
      await getAuth().signOutElsewhere().catch(() => undefined)
      router.push("/home")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn’t change your password. Try again.")
      setBusy(false)
    }
  }

  return (
    <div>
      <KeyRound className="h-9 w-9 text-primary" aria-hidden="true" />
      <h1 className="mt-4 font-serif text-[2.1rem] font-medium leading-tight">Choose a new password</h1>
      <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
        <PasswordField id="new-password" label="New password" value={password} onChange={setPassword} />
        <FormError message={error} />
        <Button type="submit" size="lg" className="w-full" disabled={busy || password.length < MIN_PASSWORD}>
          {busy ? "Saving…" : "Save and go to my desk"}
        </Button>
      </form>
    </div>
  )
}

function ResetPassword() {
  const router = useRouter()
  const params = useSearchParams()
  const { status, session } = useSession()
  const linkToken = params.get("type") === "recovery" ? params.get("token_hash") : null
  // A token from a spare key is held here, not in the address bar.
  const [keyToken, setKeyToken] = useState<string | null>(null)
  const tokenHash = linkToken ?? keyToken
  // Once a token has signed someone in, the page moves on to choosing the password.
  const [signedIn, setSignedIn] = useState(false)

  if (tokenHash && !signedIn) {
    return (
      <RedeemToken
        tokenHash={tokenHash}
        onSignedIn={() => {
          setSignedIn(true)
          setKeyToken(null)
          // The one-time token comes out of the address bar.
          if (linkToken) router.replace("/reset-password")
        }}
      />
    )
  }
  if (status === "loading" && !signedIn) return null
  return session || signedIn ? <ChooseNewPassword /> : <AskForLink onToken={setKeyToken} />
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <FirstRunGate fallback={null}>
        <ResetPassword />
      </FirstRunGate>
    </Suspense>
  )
}
