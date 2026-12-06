"use client"

// Backups, on its page in Settings → Apps. The owner's form, Test and turning on and off are the shared ones
// (<DefaultControls />); this adds what is its own: the plain warning about the passphrase, Back up now, the
// last backup and the list of what's stored. Members see only the read-only line every circle app has.
// The server side is lib/server/apps/backups.ts and the routes under app/api/apps/backups/.

import { useCallback, useEffect, useRef, useState } from "react"
import { KeyRound, Loader2, RefreshCw } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { LogoTile } from "@/components/settings/apps/app-icon"
import { STORAGE_SERVICES } from "@/components/settings/apps/app-logos"
import { DefaultControls, Problem } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"
import { Button } from "@/components/ui/button"
import { formatSize, NIGHTLY, PHASE_WORDS, type BackupsExtra } from "@/lib/apps/backups"
import { getBackupStatus, startBackup } from "@/lib/apps/backups-client"
import { formatRelativeTime } from "@/lib/community/text"
import { notifyFailure, notifySuccess } from "@/lib/notify"

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

/** The nightly time in the reader's own clock, so "03:30 UTC" means something. */
function nightlyHere(): string {
  const now = new Date()
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), NIGHTLY.hour, NIGHTLY.minute))
  return at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
}

function PassphraseNote() {
  return (
    <Panel className="flex items-start gap-3 bg-warning/10">
      <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
      <div className="min-w-0 space-y-1.5">
        <h3 className="font-serif text-xl font-medium">Keep your passphrase somewhere else too</h3>
        <p className="text-sm leading-relaxed">
          The copy Ascrivia keeps lives in this circle’s database, so if the database were ever lost, it would be lost with it, and without the passphrase no backup can be opened. Write it down in a password manager or on paper, away from this circle.
        </p>
      </div>
    </Panel>
  )
}

// The storage services Backups is known to work with, by their logos. Any S3-compatible service does.
function WorksWith() {
  return (
    <Panel className="space-y-3">
      <h3 className="text-sm font-semibold">Works with these, and any other S3-compatible storage</h3>
      <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-3 p-0">
        {STORAGE_SERVICES.map((service) => (
          <li key={service.logo} className="flex items-center gap-2 text-sm">
            <LogoTile logo={service.logo} size="sm" />
            {service.label}
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function StoredBackups({ state, reload }: Pick<AppPanelProps, "state" | "reload">) {
  const [extra, setExtra] = useState<BackupsExtra | null>((state.extra as BackupsExtra | null) ?? null)
  const [busy, setBusy] = useState<"start" | "list" | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const watching = useRef(false)

  // The page's copy follows the app's when it's read again (after a save or a test).
  useEffect(() => {
    if (state.extra) setExtra(state.extra as unknown as BackupsExtra)
  }, [state.extra])

  const running = extra?.running ?? null

  // While a backup is running, ask how it is going until it isn't.
  const watch = useCallback(async () => {
    if (watching.current) return
    watching.current = true
    try {
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 2500))
        const reply = await getBackupStatus()
        setExtra(reply.extra)
        if (!reply.extra.running) {
          if (reply.extra.outcome?.ok === false) setProblem(reply.extra.outcome.message)
          else notifySuccess(reply.extra.outcome?.message ?? "Backed up.")
          reload()
          return
        }
      }
    } catch (error) {
      notifyFailure(error, "Couldn’t check how the backup is going.")
    } finally {
      watching.current = false
    }
  }, [reload])

  useEffect(() => {
    if (running) void watch()
  }, [running, watch])

  const backUpNow = async () => {
    setBusy("start")
    setProblem(null)
    try {
      const started = await startBackup()
      if (!started.started) notifySuccess("A backup is already running.")
      setExtra((current) => (current ? { ...current, running: current.running ?? { phase: "starting", startedAt: new Date().toISOString() } } : current))
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn’t start the backup.")
    } finally {
      setBusy(null)
    }
  }

  const refresh = async () => {
    setBusy("list")
    setProblem(null)
    try {
      setExtra((await getBackupStatus(true)).extra)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn’t read the list from your storage.")
    } finally {
      setBusy(null)
    }
  }

  if (!extra) return null
  return (
    <Panel className="space-y-5">
      <div>
        <h3 className="font-serif text-xl font-medium">Your backups</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          A new one every night at {nightlyHere()} your time (03:30 UTC). The newest {extra.keep} are kept in the folder <span className="break-all font-mono text-xs">{extra.folder}</span> of your bucket.
        </p>
      </div>

      {extra.last ? (
        <p className="text-sm">
          <span className="font-semibold">Last backup:</span> {when(extra.last.at)} · {formatSize(extra.last.bytes)}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">No backup yet. Press Back up now to make the first one.</p>
      )}
      {extra.warning ? <p className="rounded-xl bg-warning/12 px-3 py-2.5 text-sm text-warning-text">{extra.warning}</p> : null}
      {problem ? <Problem>{problem}</Problem> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="min-h-11" disabled={busy !== null || running !== null} onClick={() => void backUpNow()}>
          {running ? "Backing up…" : busy === "start" ? "Starting…" : "Back up now"}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null || running !== null} onClick={() => void refresh()}>
          <RefreshCw className={busy === "list" ? "animate-spin" : undefined} aria-hidden="true" />
          {busy === "list" ? "Reading…" : "Refresh the list"}
        </Button>
      </div>
      {running ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {PHASE_WORDS[running.phase]} You can leave this page; it carries on.
        </p>
      ) : null}

      {extra.stored.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">In your storage</h4>
          <ul className="m-0 list-none divide-y divide-border rounded-xl border border-border p-0">
            {extra.stored.map((backup) => (
              <li key={backup.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2.5 text-sm">
                <span>{when(backup.at)}</span>
                <span className="tabular-nums text-muted-foreground">{formatSize(backup.bytes)}</span>
              </li>
            ))}
          </ul>
          {extra.listedAt ? <p className="text-xs text-muted-foreground">List read {formatRelativeTime(extra.listedAt)}.</p> : null}
        </div>
      ) : extra.listedAt ? (
        <p className="text-sm text-muted-foreground">Nothing is stored yet.</p>
      ) : null}

      <p className="text-xs text-muted-foreground">
        To open a backup, download it from your storage and use the backup tool on your computer. The steps are in{" "}
        <a href="https://github.com/jviars/ascrivia/blob/main/docs/deploying.md#backups-and-restoring" target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
          Backups and restoring
        </a>
        .
      </p>
    </Panel>
  )
}

export default function BackupsPanel(props: AppPanelProps) {
  return (
    <div className="space-y-6">
      {props.canManage ? <PassphraseNote /> : null}
      {props.canManage ? <WorksWith /> : null}
      <DefaultControls {...props} />
      {props.canManage && props.state.on ? <StoredBackups state={props.state} reload={props.reload} /> : null}
    </div>
  )
}
