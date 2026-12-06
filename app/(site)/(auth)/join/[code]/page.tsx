"use client"

import { use, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Users } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { FormError, HandleField, PasswordField, useHandle } from "@/components/auth/auth-fields"
import { UserAvatar } from "@/components/community/user-avatar"
import { FirstRunGate } from "@/components/setup/first-run-gate"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import type { SetupStatus } from "@/hooks/use-setup-status"
import { MIN_PASSWORD } from "@/lib/auth/password"
import { joinCircle } from "@/lib/auth/circle-access"
import { getAuth, getCommunity } from "@/lib/cloud/client"
import type { InvitePreview } from "@/lib/community/api"
import { formatCount } from "@/lib/community/text"

// Where the circle lives, for the line that tells a new member who is behind it.
const whereItRuns = (platform: SetupStatus["platform"] | undefined) => (platform === "railway" ? "on their own Railway account" : "on their own computer or server")

function Closed({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h1 className="font-serif text-[2.1rem] font-medium leading-tight">{title}</h1>
      <p className="mt-2 text-muted-foreground">{children}</p>
      <div className="mt-6 border-t border-border pt-5 text-center text-sm">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold underline-offset-2 hover:underline">
          Sign in
        </Link>
      </div>
    </div>
  )
}

// Whose invite this is: who sent it and which circle it opens.
function InviteHeader({ invite }: { invite: InvitePreview }) {
  const { circle } = invite
  return (
    <header>
      <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
        <UserAvatar user={invite.invitedBy} size="xs" />
        {invite.invitedBy.displayName} invited you to
      </p>
      <h1 className="mt-1 font-serif text-[2.1rem] font-medium leading-tight">{circle.name}</h1>
      <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <Users className="h-4 w-4" aria-hidden="true" />
        {formatCount(circle.memberCount)} {circle.memberCount === 1 ? "writer" : "writers"} so far
      </p>
    </header>
  )
}

// Who runs the circle, and that its maker never sees what's written in it.
function WhoRunsIt({ invite, platform }: { invite: InvitePreview; platform: SetupStatus["platform"] | undefined }) {
  return (
    <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
      {invite.circle.name} is run by {invite.ownerName ?? "whoever set it up"} {whereItRuns(platform)}. Ascrivia’s maker never sees your writing.{" "}
      <Link href="/about" className="underline underline-offset-2 hover:text-foreground">
        More about Ascrivia
      </Link>
    </p>
  )
}

function JoinForm({ code, invite, platform }: { code: string; invite: InvitePreview; platform: SetupStatus["platform"] | undefined }) {
  const router = useRouter()
  const [displayName, setDisplayName] = useState("")
  const handleState = useHandle(displayName)
  const [handleIssue, setHandleIssue] = useState<string | null>(null)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The account is made but signing in didn't work: it mustn't be made again.
  const [made, setMade] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      if (!made) {
        await joinCircle({ code, displayName: displayName.trim(), handle: handleState.handle, email: email.trim(), password })
        setMade(true)
      }
      await getAuth().signInWithPassword(email.trim(), password)
      router.replace("/home?welcome=1")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't make your account. Try again.")
      setBusy(false)
    }
  }

  return (
    <div>
      <InviteHeader invite={invite} />
      <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
        <div className="space-y-1.5">
          <Label htmlFor="join-name">Your pen name</Label>
          <Input
            id="join-name"
            autoComplete="nickname"
            value={displayName}
            maxLength={50}
            placeholder="The name other writers will see"
            onChange={(event) => setDisplayName(event.target.value)}
            disabled={made}
            required
          />
        </div>
        <HandleField id="join-handle" state={handleState} onProblem={setHandleIssue} />
        <div className="space-y-1.5">
          <Label htmlFor="join-email">Email</Label>
          <Input id="join-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={made} required />
        </div>
        <PasswordField id="join-password" value={password} onChange={setPassword} />

        <FormError message={error} />

        <Button type="submit" size="lg" className="w-full" disabled={busy || !displayName.trim() || Boolean(handleIssue) || !handleState.handle || !email.trim() || password.length < MIN_PASSWORD}>
          {busy ? (made ? "Signing you in…" : "Making your account…") : made ? "Try signing in again" : "Join the circle"}
        </Button>
      </form>
      <WhoRunsIt invite={invite} platform={platform} />
      <div className="mt-5 border-t border-border pt-5 text-center text-sm">
        Already have an account?{" "}
        <Link href={`/login?next=${encodeURIComponent("/home")}`} className="font-semibold underline-offset-2 hover:underline">
          Sign in
        </Link>
      </div>
    </div>
  )
}

function JoinCircle({ code, platform }: { code: string; platform: SetupStatus["platform"] | undefined }) {
  const { status } = useSession()
  // Asked once the stored sign-in has been read, so whether the visitor is already in the circle is right.
  const { data: invite, error, loading } = useCloudQuery(() => getCommunity().getInvite(code), [code, status], {
    collections: ["groupInvites", "users"],
    enabled: status !== "loading",
  })

  if (loading || status === "loading") return null
  if (error && !invite) {
    return (
      <Closed title="Couldn’t open this invite">
        {error.message} Check your connection and reload the page.
      </Closed>
    )
  }
  if (!invite) {
    return <Closed title="This invite isn’t here">It may have been taken back, or the link may be wrong. Ask whoever sent it for a new one.</Closed>
  }
  if (invite.member) {
    return (
      <div>
        <InviteHeader invite={invite} />
        <p className="mt-5 rounded-xl bg-secondary px-4 py-3 text-sm">You’re already in {invite.circle.name}.</p>
        <Button size="lg" className="mt-4 w-full" asChild>
          <Link href="/home">Go to my desk</Link>
        </Button>
      </div>
    )
  }
  if (invite.problem) {
    return (
      <div>
        <InviteHeader invite={invite} />
        <p role="alert" className="mt-5 rounded-xl bg-secondary px-4 py-3 text-sm">{invite.problem}</p>
        <div className="mt-6 border-t border-border pt-5 text-center text-sm">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold underline-offset-2 hover:underline">
            Sign in
          </Link>
        </div>
      </div>
    )
  }
  return <JoinForm code={code} invite={invite} platform={platform} />
}

export default function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params)
  return <FirstRunGate fallback={null}>{(setup) => <JoinCircle code={code} platform={setup?.platform} />}</FirstRunGate>
}
