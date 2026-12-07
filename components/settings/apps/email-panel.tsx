"use client"

// The Email (Resend) app's page, for the owner: connect the circle to Resend so it can email reset links,
// invites and what the other email apps send. It's optional; without it the circle shows those links to copy and
// send by text. The key is kept encrypted on the server and never shown again: all this page ever learns is the
// address and the key's last four characters (lib/server/email-settings.ts). This was Settings → Email; the
// checks and the calls are the same (app/api/email), and ?tab=email now opens this page.

import { useState, type ReactNode } from "react"
import { CheckCircle2, MailCheck, TriangleAlert } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { SettingsSection } from "@/components/settings/settings-primitives"
import { SetupSteps } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useEmailState } from "@/hooks/use-email-state"
import { appDef } from "@/lib/apps/registry"
import { disconnectEmail, saveEmail, sendTestEmail, type EmailState } from "@/lib/auth/circle-settings"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

function ConnectForm({ current, onSaved, onCancel }: { current: EmailState | null; onSaved: (state: EmailState) => void; onCancel?: () => void }) {
  const [apiKey, setApiKey] = useState("")
  const [from, setFrom] = useState(current?.source === "app" ? (current.from ?? "") : "")
  // The key and address that a test email went out with, so saving needs a test of exactly these.
  const [tested, setTested] = useState<{ apiKey: string; from: string; to: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<"test" | "save" | null>(null)
  const typed = { apiKey: apiKey.trim(), from: from.trim() }
  const passed = tested !== null && tested.apiKey === typed.apiKey && tested.from === typed.from
  const ready = Boolean(typed.apiKey) && Boolean(typed.from)

  const test = async () => {
    setBusy("test")
    setProblem(null)
    try {
      const sent = await sendTestEmail(typed)
      setTested({ ...typed, to: sent.to })
    } catch (error) {
      setTested(null)
      setProblem(error instanceof Error ? error.message : "The test email didn’t go through.")
    } finally {
      setBusy(null)
    }
  }

  const save = async () => {
    setBusy("save")
    try {
      const saved = await saveEmail(typed)
      notifySuccess("Email is on. The circle can send reset links and invites now.")
      onSaved(saved)
    } catch (error) {
      notifyFailure(error)
    } finally {
      setBusy(null)
    }
  }

  return (
    <form
      className="w-full space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (passed) void save()
        else if (ready) void test()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="email-api-key">Resend API key</Label>
          <Input
            id="email-api-key"
            type="password"
            value={apiKey}
            autoComplete="off"
            spellCheck={false}
            placeholder="re_…"
            className="min-h-11 font-mono"
            onChange={(event) => setApiKey(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">From step 3. It starts with re_.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email-from">Send from</Label>
          <Input
            id="email-from"
            type="email"
            value={from}
            autoComplete="off"
            spellCheck={false}
            placeholder="circle@yourdomain.com"
            className="min-h-11"
            onChange={(event) => setFrom(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">An address on the domain you added in step 2.</p>
        </div>
      </div>

      {problem ? (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-destructive/10 px-3 py-2.5 text-sm text-destructive-text">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {problem}
        </p>
      ) : null}
      {passed ? (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-success/10 px-3 py-2.5 text-sm text-success-text">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Test sent to {tested.to}. Check your inbox (and spam) for it, then save.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="min-h-11" disabled={!ready || busy !== null} onClick={() => void test()}>
          {busy === "test" ? "Sending a test…" : "Send a test email to me"}
        </Button>
        <Button type="button" className="min-h-11" disabled={!passed || busy !== null} onClick={() => void save()}>
          {busy === "save" ? "Saving…" : "Save and turn on email"}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" className="min-h-11" disabled={busy !== null} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">We send a test to the address you sign in with before anything is saved, so a saved key is one that works.</p>
    </form>
  )
}

function Connected({ state, onChange, onDisconnected, onTested }: { state: EmailState; onChange: () => void; onDisconnected: (state: EmailState) => void; onTested: () => void }) {
  const [busy, setBusy] = useState<"test" | "disconnect" | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const fromServer = state.source === "environment"

  return (
    <>
      <SettingsSection title="Email is on">
        <div className="space-y-3 px-4 py-4">
          <p className="flex items-start gap-2 text-sm font-medium">
            <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-success-text" aria-hidden="true" />
            <span className="min-w-0 break-words">
              Connected as {state.from}
              <span className="font-normal text-muted-foreground">
                {" "}
                · key ending {state.keyEnding}
                {fromServer ? " · set on the server" : ""}
              </span>
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={busy !== null}
              onClick={async () => {
                setBusy("test")
                setResult(null)
                try {
                  const sent = await sendTestEmail()
                  setResult({ ok: true, text: `Test sent to ${sent.to}.` })
                } catch (error) {
                  setResult({ ok: false, text: error instanceof Error ? error.message : "The test email didn’t go through." })
                } finally {
                  setBusy(null)
                  // How the test went is on the app's page too.
                  onTested()
                }
              }}
            >
              {busy === "test" ? "Sending…" : "Send a test email"}
            </Button>
            <Button variant="ghost" className="min-h-11" disabled={busy !== null} onClick={onChange}>
              {fromServer ? "Use a different key" : "Change"}
            </Button>
            {fromServer ? null : (
              <Button variant="ghost" className="min-h-11 text-destructive-text" disabled={busy !== null} onClick={() => setConfirming(true)}>
                Disconnect
              </Button>
            )}
          </div>
          {result ? (
            <p role={result.ok ? "status" : "alert"} className={cn("text-sm", result.ok ? "text-success-text" : "text-destructive-text")}>
              {result.text}
            </p>
          ) : null}
        </div>
      </SettingsSection>
      {fromServer ? (
        <p className="px-1 text-xs text-muted-foreground">
          This circle’s server was set up with its own email key. Using a different one here takes over from it, and disconnecting later goes back to it.
        </p>
      ) : null}
      <AlertDialog open={confirming} onOpenChange={(next) => busy === null && setConfirming(next)}>
        <AlertDialogContent className="w-[calc(100%-1.5rem)] max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect email?</AlertDialogTitle>
            <AlertDialogDescription>
              {state.serverHasEmail
                ? "The circle goes back to the email settings its server was set up with."
                : "Friends who forget their password will ask you for a reset link, and invites go back to links you copy and send yourself. The Resend key is forgotten here; it stays in your Resend account."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={async (event) => {
                event.preventDefault()
                setBusy("disconnect")
                try {
                  const next = await disconnectEmail()
                  notifySuccess("Email is disconnected.")
                  setConfirming(false)
                  onDisconnected(next)
                } catch (error) {
                  notifyFailure(error)
                } finally {
                  setBusy(null)
                }
              }}
            >
              {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

const Note = ({ children }: { children: ReactNode }) => <li className="text-sm text-muted-foreground">{children}</li>

export default function EmailPanel({ state: app, canManage, reload }: AppPanelProps) {
  const { state, set } = useEmailState(canManage)
  const [editing, setEditing] = useState(false)

  // Everyone but the owner sees whether the circle can send email, and nothing to change.
  if (!canManage) {
    return (
      <Panel>
        <p className="text-sm text-muted-foreground">
          {app.on ? "Email is set up for this circle." : "Email isn’t set up for this circle yet."} Only the circle’s owner can change this.
        </p>
      </Panel>
    )
  }

  if (state === undefined) return <div className="h-32 animate-pulse rounded-2xl bg-overlay/5" aria-hidden="true" />
  if (state === null) {
    return (
      <Panel>
        <p className="text-sm text-destructive-text" role="alert">
          Couldn’t check the circle’s email just now. Reload the page and try again.
        </p>
      </Panel>
    )
  }

  return (
    <div className="space-y-8">
      {state.unreadable ? (
        <Panel className="bg-destructive/10">
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive-text">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            The email key saved here can’t be read any more, because the circle’s secret (JWT_SECRET) changed. Paste the key again below to turn email back on.
          </p>
        </Panel>
      ) : null}

      {state.connected && !editing ? (
        <Connected
          state={state}
          onChange={() => setEditing(true)}
          onTested={reload}
          onDisconnected={(next) => {
            set(next)
            setEditing(false)
            reload()
          }}
        />
      ) : (
        <>
          <Panel className="space-y-3">
            <h3 className="font-serif text-xl font-medium">{state.connected ? "Use a different key" : "Turn on email"}</h3>
            <ul className="m-0 list-disc space-y-1 pl-5 marker:text-muted-foreground">
              <Note>Friends who forget their password get a reset link by email.</Note>
              <Note>You can email an invite instead of copying the link.</Note>
              <Note>Problems friends report reach your own inbox too.</Note>
              <Note>Apps that email people, like Email me, send through it.</Note>
            </ul>
            <p className="text-sm text-muted-foreground">
              Email is optional. Without it everything still works: invite links and reset links are shown for you to copy and send by text.
            </p>
            <p className="text-sm text-muted-foreground">
              Why Resend, and not Gmail or another mailbox? Railway’s trial, Free and Hobby plans block sending from a mailbox, so circles on Railway use Resend, which sends over the web instead and works on
              every plan.
            </p>
          </Panel>
          <Panel className="space-y-5">
            <SetupSteps steps={appDef("email").steps} who="owner" title="How to set up Resend" />
            <ConnectForm
              current={state}
              onSaved={(next) => {
                set(next)
                setEditing(false)
                reload()
              }}
              onCancel={state.connected ? () => setEditing(false) : undefined}
            />
          </Panel>
        </>
      )}
    </div>
  )
}
