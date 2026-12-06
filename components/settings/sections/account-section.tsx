"use client"

// Settings → Your account: how you appear in the circle, the email and password you sign in with, signing
// out of every device, and deleting your account. Everything here is yours alone. (It used to be the
// account menu's "Account and sign-in" dialog.)

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DeleteAccountDialog } from "@/components/account/delete-account-dialog"
import { useSession } from "@/components/account/session-provider"
import { SpareKeysSection } from "@/components/account/spare-keys-section"
import { UserAvatar } from "@/components/community/user-avatar"
import { SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCircleAccess } from "@/hooks/use-circle"
import { changeEmail } from "@/lib/auth/circle-access"
import { MIN_PASSWORD } from "@/lib/auth/password"
import { getAuth, getCommunity } from "@/lib/cloud/client"
import { SITE_ROLE_LABELS } from "@/lib/community/site"
import { ACCOUNT_DELETION_DAYS } from "@/lib/grace-periods"
import { notifyFailure, notifySuccess } from "@/lib/notify"

const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())

export default function AccountSection() {
  const { user } = useSession()
  const router = useRouter()
  const { role } = useCircleAccess()
  const [email, setEmail] = useState<string | null>(null)
  const [newEmail, setNewEmail] = useState("")
  const [emailPassword, setEmailPassword] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [busy, setBusy] = useState<"email" | "password" | "everywhere" | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void getAuth()
      .getEmail()
      .then((address) => {
        if (!cancelled) setEmail(address)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  if (!user) return null

  const run = async (what: "email" | "password" | "everywhere", action: () => Promise<void>) => {
    setBusy(what)
    try {
      await action()
    } catch (error) {
      notifyFailure(error)
    } finally {
      setBusy(null)
    }
  }

  const passwordProblem =
    password.length > 0 && password.length < MIN_PASSWORD ? `At least ${MIN_PASSWORD} characters.` : confirm.length > 0 && confirm !== password ? "The two don’t match." : null

  return (
    <div className="space-y-8">
      <SettingsSection title="How you appear" description="Your pen name and handle show wherever you write in the circle.">
        <SettingRow
          label={
            <span className="flex items-center gap-3">
              <UserAvatar user={user} size="sm" />
              <span className="min-w-0">
                <span className="block truncate">{user.displayName}</span>
                <span className="block truncate text-xs font-normal text-muted-foreground">
                  @{user.handle}
                  {role ? ` · ${SITE_ROLE_LABELS[role].label}` : ""}
                </span>
              </span>
            </span>
          }
        >
          <Button variant="outline" className="min-h-11" asChild>
            <Link href="/profile/edit">Edit profile</Link>
          </Button>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Email" description={email ? `You sign in as ${email}.` : "The address you sign in with."}>
        <SettingRow
          className="is-stacked"
          label="Change your email"
          description="It changes at once, with no email to confirm. From then on you sign in with the new address."
        >
          <form
            className="w-full max-w-sm space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              void run("email", async () => {
                const changed = await changeEmail(newEmail.trim(), emailPassword)
                setEmail(changed.email)
                setNewEmail("")
                setEmailPassword("")
                notifySuccess("Your email is changed. Sign in with the new address from now on.")
              })
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="account-new-email">New email address</Label>
              <Input id="account-new-email" type="email" autoComplete="email" className="min-h-11" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-email-password">Your password</Label>
              <Input
                id="account-email-password"
                type="password"
                autoComplete="current-password"
                className="min-h-11"
                value={emailPassword}
                onChange={(event) => setEmailPassword(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" className="min-h-11" disabled={busy !== null || !emailPassword || !looksLikeEmail(newEmail)}>
              {busy === "email" ? "Changing…" : "Change email"}
            </Button>
          </form>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Password" description={`At least ${MIN_PASSWORD} characters.`}>
        <SettingRow className="is-stacked" label="Choose a new password">
          <form
            className="w-full max-w-sm space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              void run("password", async () => {
                await getAuth().updatePassword(password)
                setPassword("")
                setConfirm("")
                notifySuccess("Your password is changed.")
              })
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="account-new-password">New password</Label>
              <Input id="account-new-password" type="password" autoComplete="new-password" className="min-h-11" value={password} onChange={(event) => setPassword(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-confirm-password">The same again</Label>
              <Input id="account-confirm-password" type="password" autoComplete="new-password" className="min-h-11" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
            </div>
            {passwordProblem ? (
              <p role="alert" className="text-xs text-destructive-text">
                {passwordProblem}
              </p>
            ) : null}
            <Button type="submit" variant="outline" className="min-h-11" disabled={busy !== null || password.length < MIN_PASSWORD || password !== confirm}>
              {busy === "password" ? "Changing…" : "Change password"}
            </Button>
          </form>
        </SettingRow>
      </SettingsSection>

      {role === "owner" ? (
        <SettingsSection
          title="Spare keys"
          description="Only the owner has these. They get you back in if you forget your password and the circle can’t send email."
        >
          <div className="px-4 py-3">
            <SpareKeysSection email={email} />
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection title="Devices">
        <SettingRow
          label="Sign out everywhere"
          description="Signs you out wherever you’re signed in, this device too. Use it if you signed in somewhere you shouldn’t stay."
        >
          <Button
            variant="outline"
            className="min-h-11"
            disabled={busy !== null}
            onClick={() =>
              void run("everywhere", async () => {
                await getAuth().signOutEverywhere()
                router.push("/login")
              })
            }
          >
            {busy === "everywhere" ? "Signing out…" : "Sign out everywhere"}
          </Button>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Delete your account">
        <SettingRow
          label="Delete my account"
          description={
            role === "owner"
              ? "You’re the circle’s owner, so hand ownership to someone else first (Settings → People), then you can delete your account."
              : role
                ? "You’re a co-owner. Ask the owner to make you a member first, then you can delete your account."
                : `Hides your account at once, and deletes your projects, books, images and notes for good after ${ACCOUNT_DELETION_DAYS} days. Sign in before then to keep it.`
          }
        >
          <Button variant="destructive" className="min-h-11" disabled={busy !== null || role !== null} onClick={() => setDeleteOpen(true)}>
            Delete my account…
          </Button>
        </SettingRow>
      </SettingsSection>

      <DeleteAccountDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        handle={user.handle}
        title="Delete your account?"
        onConfirm={async (typed, options) => {
          const { deletesOn } = await getCommunity().deleteMyAccount(typed, options)
          await getAuth()
            .signOut()
            .catch(() => {})
          notifySuccess(
            `Your account is hidden and will be deleted on ${new Date(deletesOn).toLocaleDateString(undefined, { month: "long", day: "numeric" })}. Sign in before then to keep it. Thank you for writing with us.`,
          )
          router.push("/")
        }}
      >
        <p>
          Your profile and published books are hidden straight away. In {ACCOUNT_DELETION_DAYS} days your projects, books, images, notes and keepsakes are deleted for good, and
          you won’t be able to sign in again.
        </p>
        <p>Threads and replies you wrote on the circle’s board stay up as “[deleted]”, without your name, and any manuscript pages you posted are taken down.</p>
        <p>Changed your mind? Sign in within {ACCOUNT_DELETION_DAYS} days and keep your account, with everything back as it was.</p>
      </DeleteAccountDialog>
    </div>
  )
}
