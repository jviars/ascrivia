"use client"

// Connecting Railway, from Settings → Usage. Railway runs the circle and bills its owner, so only Railway can
// say what it costs; this is how the owner lets the circle ask. Two ways in: Login with Railway (the owner
// is still signed in to Railway and presses Authorize on Railway's own screen) or, when Railway won't have
// that, a project token pasted here. Either way the circle keeps the access sealed on the server and only
// ever reads this one project's usage. Everyone else is told whom to ask.

import { useState, type FormEvent } from "react"
import { ArrowRight, Lock } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { RailwayLink } from "@/components/usage/usage-bits"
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
import { removeRailwayAccess, saveRailwayToken, startRailwayConnection } from "@/lib/auth/circle-settings"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import type { UsageReport } from "@/lib/usage"

/** What Railway's screen will ask, drawn small, so the real one looks familiar. */
function RailwaySketch({ project }: { project: string | null }) {
  return (
    <div aria-hidden="true" className="w-full max-w-[16rem] shrink-0 overflow-hidden rounded-2xl border border-border bg-background text-sm shadow-[0_1px_0_rgb(60_40_20/0.04)]">
      <div className="flex items-center gap-1.5 border-b border-border bg-overlay/5 px-3 py-2">
        <i className="h-2 w-2 rounded-full bg-overlay/25" />
        <i className="h-2 w-2 rounded-full bg-overlay/25" />
        <i className="h-2 w-2 rounded-full bg-overlay/25" />
        <span className="ml-2 text-xs text-muted-foreground">On Railway</span>
      </div>
      <div className="space-y-3 p-3.5">
        <p className="flex items-center gap-2">
          <b className="flex h-5 w-5 items-center justify-center rounded-full bg-overlay/10 text-xs tabular-nums">1</b>
          <span className="shrink-0">Projects</span>
          <span className="min-w-0 truncate rounded-md border border-border bg-card px-2 py-0.5 text-xs">{project ?? "your project"} ▾</span>
        </p>
        <p className="flex items-center gap-2">
          <b className="flex h-5 w-5 items-center justify-center rounded-full bg-overlay/10 text-xs tabular-nums">2</b>
          <span>Press</span>
          <span className="rounded-md bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">Authorize</span>
        </p>
      </div>
    </div>
  )
}

/** The project token form, for when logging in with Railway won't do. */
function TokenForm({ tokensUrl, project, onSaved }: { tokensUrl: string | null; project: string | null; onSaved: () => void }) {
  const [token, setToken] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!token.trim() || busy) return
    setBusy(true)
    setProblem(null)
    try {
      await saveRailwayToken(token.trim())
      setToken("")
      notifySuccess("Railway is connected.")
      onSaved()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Railway didn’t accept that token.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="w-full space-y-4" onSubmit={(event) => void submit(event)}>
      <p className="text-sm text-muted-foreground">With a project token the circle shows what it costs and warns you the same way. It only reaches {project ? <b>{project}</b> : "this project"}.</p>
      <ol className="m-0 list-none space-y-3 p-0" aria-label="How to make a project token">
        {[
          { text: "In your Railway project, open Settings, then Tokens.", link: tokensUrl ? { href: tokensUrl, label: "Open Tokens" } : null },
          { text: "Make a new token. Any name works, like Ascrivia. Pick the environment the circle runs in (usually production).", link: null },
          { text: "Copy the token and paste it below.", link: null },
        ].map((step, index) => (
          <li key={step.text} className="flex gap-3">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-overlay/10 text-sm font-semibold tabular-nums" aria-hidden="true">
              {index + 1}
            </span>
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm">
                <span className="sr-only">Step {index + 1}: </span>
                {step.text}
              </p>
              {step.link ? <RailwayLink href={step.link.href} size="sm">{step.link.label}</RailwayLink> : null}
            </div>
          </li>
        ))}
      </ol>
      <div className="space-y-1.5">
        <Label htmlFor="railway-token">Project token</Label>
        <Input
          id="railway-token"
          type="password"
          value={token}
          autoComplete="off"
          spellCheck={false}
          maxLength={400}
          className="min-h-11 font-mono"
          onChange={(event) => {
            setToken(event.target.value)
            setProblem(null)
          }}
        />
      </div>
      {problem ? (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2.5 text-sm text-destructive-text">
          {problem}
        </p>
      ) : null}
      <Button type="submit" variant="outline" className="min-h-11" disabled={!token.trim() || busy}>
        {busy ? "Checking the token…" : "Connect with this token"}
      </Button>
    </form>
  )
}

/**
 * What the Usage page says where there's no Railway numbers: to the owner, how to connect (or connect again
 * after Railway stopped accepting the sign-in); to everyone else, whom to ask.
 */
export function ConnectRailway({ report, onChanged }: { report: UsageReport; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const railway = report.railway
  if (!railway) return null
  const lost = railway.state === "lost"
  const project = railway.projectName ?? null
  const owner = report.circle.owner

  if (report.role !== "owner") {
    return (
      <Panel className="space-y-2">
        <h3 className="font-serif text-xl font-medium">{lost ? "Railway needs connecting again" : "Railway isn’t connected yet"}</h3>
        <p className="text-sm text-muted-foreground">
          Ask {owner ?? "the circle’s owner"} to {lost ? "connect Railway again" : "connect Railway"} so everyone can see what {report.circle.name} costs. It takes them a minute, in Settings → Usage.
        </p>
      </Panel>
    )
  }

  const connect = async () => {
    setBusy(true)
    try {
      const { authorizationUrl } = await startRailwayConnection()
      window.location.assign(authorizationUrl)
    } catch (error) {
      notifyFailure(error)
      setBusy(false)
      // Railway may have turned the circle's registration down: the page then offers the token instead.
      onChanged()
    }
  }

  const tokensUrl = report.pages?.tokens ?? null
  return (
    <Panel className="space-y-5">
      <div className="space-y-1">
        <h3 className="font-serif text-xl font-medium">{lost ? "Connect Railway again" : "Connect Railway"}</h3>
        <p className="text-sm text-muted-foreground">Railway runs {report.circle.name} and bills you for it.</p>
      </div>
      {railway.error && !lost ? (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2.5 text-sm text-destructive-text">
          {railway.error}
        </p>
      ) : null}
      {railway.oauthRefused ? (
        <TokenForm tokensUrl={tokensUrl} project={project} onSaved={onChanged} />
      ) : (
        <>
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-3">
              <p className="text-sm">
                Log in with Railway and this page shows what the circle really costs, and Lucy warns you before your trial runs out or the bill goes over your plan.
              </p>
              <Button className="min-h-11" disabled={busy} onClick={() => void connect()}>
                {busy ? "Opening Railway…" : lost ? "Connect Railway again" : "Connect Railway"}
                <ArrowRight aria-hidden="true" />
              </Button>
              <p className="text-xs text-muted-foreground">
                On Railway’s screen, press Authorize. To give Ascrivia only {project ? <b>{project}</b> : "this project"}, choose Change, then Selected projects, first.
              </p>
            </div>
            <RailwaySketch project={project} />
          </div>
          <details className="rounded-2xl border border-border/80 bg-background px-4 py-1 text-sm">
            <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Can’t log in with Railway?</summary>
            <div className="pb-4 pt-1">
              <TokenForm tokensUrl={tokensUrl} project={project} onSaved={onChanged} />
            </div>
          </details>
        </>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Ascrivia only uses {project ? <b>{project}</b> : "its own Railway project"}, and never sees your card or billing. You can take the access back any time with Remove access, at the bottom of this page.
        </span>
      </p>
    </Panel>
  )
}

/** "Remove access", for the owner once Railway is connected: forgets the sign-in here and removes the circle's client at Railway. */
export function RemoveAccess({ onRemoved }: { onRemoved: () => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <Button variant="ghost" size="sm" className="min-h-11 text-destructive-text" onClick={() => setAsking(true)}>
        Remove access
      </Button>
      <AlertDialog open={asking} onOpenChange={(next) => !busy && setAsking(next)}>
        <AlertDialogContent className="w-[calc(100%-1.5rem)] max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Ascrivia’s Railway access?</AlertDialogTitle>
            <AlertDialogDescription>
              This page keeps showing how much room the circle takes, but the cost, the trial and Lucy’s warnings about them stop. Nothing on Railway changes, and you can connect again any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={async (event) => {
                event.preventDefault()
                setBusy(true)
                try {
                  await removeRailwayAccess()
                  notifySuccess("Railway access removed.")
                  setAsking(false)
                  onRemoved()
                } catch (error) {
                  notifyFailure(error)
                } finally {
                  setBusy(false)
                }
              }}
            >
              {busy ? "Removing…" : "Remove access"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
