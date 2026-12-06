"use client"

import { useCallback, useEffect, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { OpeningScreen } from "@/components/account/opening-screen"
import { FormError, HandleField, PasswordField, useHandle } from "@/components/auth/auth-fields"
import { SetupCodeField } from "@/components/setup/setup-code-field"
import { SetupProblem } from "@/components/setup/setup-problem"
import { SpareKeysSheet } from "@/components/setup/spare-keys-sheet"
import { useLinkedCode } from "@/components/setup/use-linked-code"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useSetupStatus, type SetupStatus } from "@/hooks/use-setup-status"
import { MIN_PASSWORD } from "@/lib/auth/password"
import { setUpCircle } from "@/lib/auth/circle-access"
import { getAuth } from "@/lib/cloud/client"
import { CIRCLE_NAME_MAX, cleanCircleName } from "@/lib/community/site"
import { TERMS_VERSION } from "@/lib/terms"

interface Created {
  keys: string[]
  circleName: string
  email: string
  password: string
}

type LinkedCode = ReturnType<typeof useLinkedCode>

// Set up your circle: the first person to open a new circle names it and makes the owner's account, with
// the circle's setup code (from the link they opened, or typed) to show they're the one who put it online.
function OwnerForm({ status, linked, onCreated, onTaken }: { status: SetupStatus; linked: LinkedCode; onCreated: (created: Created) => void; onTaken: () => void }) {
  const [circleName, setCircleName] = useState("")
  const [displayName, setDisplayName] = useState("")
  const handleState = useHandle(displayName)
  const [handleIssue, setHandleIssue] = useState<string | null>(null)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [agreed, setAgreed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const name = cleanCircleName(circleName) ?? circleName.trim()
      const made = await setUpCircle({
        circleName: name,
        displayName: displayName.trim(),
        handle: handleState.handle,
        email: email.trim(),
        password,
        termsVersion: TERMS_VERSION,
        setupCode: linked.code,
      })
      linked.forget()
      onCreated({ keys: made.spareKeys, circleName: name, email: email.trim(), password })
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Couldn't set up your circle. Try again."
      setError(message)
      // A code that didn't work, even one from the link, is the person's to look at and fix.
      if (/setup code/i.test(message)) linked.edit()
      // Someone else got there first: this circle has an owner now, so the page moves on.
      if (/already set up|someone else/i.test(message)) onTaken()
      setBusy(false)
    }
  }

  return (
    <div>
      <h1 className="font-serif text-[2.1rem] font-medium leading-tight">Set up your circle</h1>
      <p className="mt-1 text-muted-foreground">You’re the first one here, so you’ll be the circle’s owner. Name it and add yourself, then invite the friends you write with.</p>

      <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
        <SetupCodeField value={linked.code} onChange={linked.setCode} linked={linked.fromLink} onEdit={linked.edit} status={status} />
        <div className="space-y-1.5">
          <Label htmlFor="setup-circle">Circle name</Label>
          <Input
            id="setup-circle"
            value={circleName}
            maxLength={CIRCLE_NAME_MAX}
            placeholder="The Tuesday Writers"
            onChange={(event) => setCircleName(event.target.value)}
            aria-describedby="setup-circle-hint"
            required
          />
          <p id="setup-circle-hint" className="text-xs text-muted-foreground">Everyone you invite sees this. You can change it later.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="setup-name">Your pen name</Label>
          <Input
            id="setup-name"
            autoComplete="nickname"
            value={displayName}
            maxLength={50}
            placeholder="The name other writers will see"
            onChange={(event) => setDisplayName(event.target.value)}
            required
          />
        </div>
        <HandleField id="setup-handle" state={handleState} onProblem={setHandleIssue} />
        <div className="space-y-1.5">
          <Label htmlFor="setup-email">Email</Label>
          <Input id="setup-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} aria-describedby="setup-email-hint" required />
          <p id="setup-email-hint" className="text-xs text-muted-foreground">You’ll sign in with this. Nobody is emailed to set up.</p>
        </div>
        <PasswordField id="setup-password" value={password} onChange={setPassword} />

        <div className="flex items-start gap-2.5">
          <Checkbox id="setup-terms" checked={agreed} onCheckedChange={(checked) => setAgreed(checked === true)} className="mt-0.5" required />
          <Label htmlFor="setup-terms" className="text-sm font-normal leading-snug">
            I’ve read and agree to{" "}
            <Link href="/about#terms" target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
              the Ascrivia Terms
            </Link>
            . I run this circle on my own accounts, so I’m the one responsible for what’s in it.
          </Label>
        </div>

        <FormError message={error} />

        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={busy || !agreed || !linked.code.trim() || !cleanCircleName(circleName) || !displayName.trim() || Boolean(handleIssue) || !handleState.handle || !email.trim() || password.length < MIN_PASSWORD}
        >
          {busy ? "Setting up your circle…" : "Create my circle"}
        </Button>
      </form>
    </div>
  )
}

export default function SetupPage() {
  const router = useRouter()
  const { status, loading, checking, check } = useSetupStatus()
  // The code from the link the page was opened with (taken out of the address at once, see the hook).
  const linked = useLinkedCode()
  // Once the owner is made the circle has an account, so the next check says nobody needs to set up:
  // the keys screen stays until the owner is signed in.
  const [created, setCreated] = useState<Created | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const alreadySetUp = Boolean(status?.ready && !status.needsOwner && !created)
  useEffect(() => {
    if (alreadySetUp) router.replace("/login")
  }, [alreadySetUp, router])

  const signIn = useCallback(async (details: Created) => {
    setError(null)
    setSigningIn(true)
    try {
      await getAuth().signInWithPassword(details.email, details.password)
      router.replace("/home?welcome=1")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't sign you in. Try again.")
      setSigningIn(false)
    }
  }, [router])

  if (created) {
    return (
      <div>
        <h1 className="font-serif text-[2.1rem] font-medium leading-tight">Save your spare keys</h1>
        <div className="mt-3">
          <SpareKeysSheet keys={created.keys} circleName={created.circleName} email={created.email} doneLabel="Continue to my desk" busy={signingIn} onDone={() => void signIn(created)} />
        </div>
        <div className="mt-4">
          <FormError message={error} />
        </div>
      </div>
    )
  }
  if (loading) return null
  if (!status) return <OpeningScreen error="Couldn't reach Ascrivia. Check your connection and try again." />
  if (!status.ready) return <SetupProblem status={status} onCheck={check} checking={checking} />
  if (alreadySetUp) return null
  return <OwnerForm status={status} linked={linked} onCreated={setCreated} onTaken={check} />
}
