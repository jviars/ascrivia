"use client"

// The parts of Settings → Usage that are about room rather than money, measured by the app itself so they
// are true on Railway, docker compose and a plain server alike, and before Railway is connected: how big the
// database is and what's in it, how much memory the app holds, how full Railway's disk is when Railway has
// said, and each writer's share. The owner and co-owners also see everyone's.

import { useState } from "react"
import { Panel } from "@/components/community/community-shell"
import { count, formatBytes, gigabytes, plural } from "@/components/usage/format"
import { Bar, Figure } from "@/components/usage/usage-bits"
import { Button } from "@/components/ui/button"
import { makeFileBucket } from "@/lib/auth/circle-settings"
import { diskName } from "@/lib/hosting"
import { notifyFailure } from "@/lib/notify"
import type { MemberShare, UsageReport } from "@/lib/usage"
import { cn } from "@/lib/utils"

const fullness = (fraction: number) => (fraction >= 0.95 ? "urgent" : fraction >= 0.85 ? "warning" : "calm")

/** Where images and books are kept: the circle's bucket, or the database until there is one, with the owner's button. */
function FilesNote({ report, onChanged }: { report: UsageReport; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const storage = report.storage
  const files = storage?.files
  if (!storage || !files) return null
  const owner = report.role === "owner"
  const stillToMove = storage.imageBytes + storage.bookBytes - storage.bucketBytes
  const make = async () => {
    setBusy(true)
    try {
      await makeFileBucket()
      onChanged()
    } catch (error) {
      notifyFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const connected = report.railway?.state === "connected"
  if (files.where === "bucket") {
    return (
      <div className="space-y-2 border-t border-border/70 pt-4 text-sm">
        <p>
          Images and books are kept in {files.source === "railway" ? "the circle’s bucket on Railway" : "the bucket the server is set up with"}
          {files.bucket ? <> (“{files.bucket}”)</> : null}: <b className="tabular-nums">{formatBytes(storage.bucketBytes)}</b>, not counted in the database above.
          {stillToMove > 0 ? ` ${formatBytes(stillToMove)} more moves there from the database, a little every five minutes.` : ""}
        </p>
        {owner && files.problem ? (
          <p role="status" className="text-warning-text">
            {files.problem}
          </p>
        ) : null}
        {/* The bucket's keys can be reset on Railway: this checks it, and asks Railway for them again if they changed. */}
        {owner && files.source === "railway" && connected ? (
          <Button variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => void make()}>
            {busy ? "Checking the bucket…" : "Check the bucket"}
          </Button>
        ) : null}
      </div>
    )
  }
  return (
    <div className="space-y-2 border-t border-border/70 pt-4 text-sm">
      <p>
        Images and books are kept in the database for now.
        {report.platform === "railway"
          ? connected
            ? " Ascrivia is making the circle a bucket for them on Railway: it costs a tenth of what the database’s disk does, and keeps that disk from filling up."
            : owner
              ? " Connect Railway above and Ascrivia makes the circle a bucket for them: it costs a tenth of what the database’s disk does, and keeps that disk from filling up."
              : ""
          : owner
            ? " To keep them in S3-compatible storage instead, set the FILES_ variables on the server (the deploying guide says how)."
            : ""}
      </p>
      {owner && files.problem ? (
        <p role="status" className="text-warning-text">
          {files.problem}
        </p>
      ) : null}
      {owner && report.platform === "railway" && connected ? (
        <Button variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => void make()}>
          {busy ? "Making the bucket…" : files.problem ? "Try again" : "Make it now"}
        </Button>
      ) : null}
    </div>
  )
}

/** How much room the circle takes: Railway's disk when it's said, and what the database holds. */
export function StoragePanel({ report, onChanged }: { report: UsageReport; onChanged: () => void }) {
  const { storage, hosting } = report
  const disks = hosting?.disks ?? []
  const parts = storage
    ? [
        { key: "writing", label: "Your writing", detail: "Every project with its pages and history, and the books on the circle’s shelf.", bytes: storage.writingBytes },
        { key: "images", label: "Images", detail: plural(storage.images, "picture"), bytes: storage.imageBytes },
        ...(storage.books > 0 ? [{ key: "books", label: "Books to read", detail: `${plural(storage.books, "book")} uploaded to the Library`, bytes: storage.bookBytes }] : []),
        ...(storage.roomBytes !== null ? [{ key: "rooms", label: "Writing rooms", detail: "What the rooms keep between sessions.", bytes: storage.roomBytes }] : []),
        { key: "other", label: "Everything else", detail: "Sign-ins, the circle’s board and settings, and the database’s own upkeep.", bytes: storage.otherBytes },
      ]
    : []
  const biggest = Math.max(1, ...parts.map((part) => part.bytes))
  return (
    <Panel className="space-y-5">
      <div>
        <h3 className="font-serif text-xl font-medium">Storage</h3>
        <p className="text-sm text-muted-foreground">
          How much room {report.circle.name} takes. Ascrivia measures this itself{report.platform === "railway" ? ", so it’s right even before Railway is connected" : ""}.
        </p>
      </div>

      {disks.map((disk) => {
        const full = disk.sizeGb > 0 ? disk.usedGb / disk.sizeGb : 0
        const tone = fullness(full)
        return (
          <div key={disk.service} className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="text-sm font-semibold">{diskName(disk.service)} on Railway</p>
              <p className={cn("text-sm tabular-nums", tone === "urgent" ? "text-destructive-text" : tone === "warning" ? "text-warning-text" : "text-muted-foreground")}>
                {gigabytes(disk.usedGb)} of {gigabytes(disk.sizeGb)}
                {tone === "urgent" ? ", almost full" : tone === "warning" ? ", getting full" : ""}
              </p>
            </div>
            <div role="img" aria-label={`${diskName(disk.service)} is ${Math.round(full * 100)}% full: ${gigabytes(disk.usedGb)} of ${gigabytes(disk.sizeGb)}.`}>
              <Bar fraction={full} tone={tone} />
            </div>
          </div>
        )
      })}

      {storage ? (
        <div className="space-y-3">
          <p className="text-sm">
            The database takes <b className="tabular-nums">{formatBytes(storage.databaseBytes)}</b> in all.
          </p>
          <ul className="m-0 list-none divide-y divide-border/70 p-0">
            {parts.map((part) => (
              <li key={part.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{part.label}</span>
                  <span className="block text-xs text-muted-foreground">{part.detail}</span>
                </span>
                <span className="text-sm tabular-nums">{formatBytes(part.bytes)}</span>
                <Bar fraction={part.bytes / biggest} className="col-span-2" />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Couldn’t measure the database just now. Check again in a moment.</p>
      )}

      <FilesNote report={report} onChanged={onChanged} />

      <p className="border-t border-border/70 pt-4 text-sm">
        The app is using about <b className="tabular-nums">{formatBytes(report.app.memoryBytes)}</b> of memory right now.
      </p>
    </Panel>
  )
}

/** The share one writer takes, as four figures. */
function ShareFigures({ share, circleBytes }: { share: MemberShare; circleBytes: number }) {
  const percent = circleBytes > 0 ? Math.round((share.totalBytes / circleBytes) * 100) : 0
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure label="Projects" value={count(share.projects)} />
        <Figure label="Words" value={count(share.words)} />
        <Figure label="Images" value={count(share.images)} hint={share.images > 0 ? formatBytes(share.imageBytes) : undefined} />
        <Figure label="Stored" value={formatBytes(share.totalBytes)} hint={share.books > 0 ? `Writing, images and ${plural(share.books, "book")}` : "Writing and images"} />
      </div>
      {share.totalBytes > 0 && circleBytes > 0 ? (
        <p className="text-sm text-muted-foreground">
          That’s {percent < 1 ? "less than 1" : `about ${percent}`}% of everything the circle stores.
        </p>
      ) : null}
    </>
  )
}

/** Your own share of the room, for every writer. */
export function SharePanel({ report }: { report: UsageReport }) {
  const circleBytes = report.storage ? report.storage.writingBytes + report.storage.imageBytes + report.storage.bookBytes : 0
  return (
    <Panel className="space-y-4">
      <div>
        <h3 className="font-serif text-xl font-medium">Your share</h3>
        <p className="text-sm text-muted-foreground">What you have in {report.circle.name}. Only you see this one.</p>
      </div>
      <ShareFigures share={report.you} circleBytes={circleBytes} />
    </Panel>
  )
}

/** Everyone's share, for the owner and co-owners. */
export function MembersPanel({ report }: { report: UsageReport }) {
  const members = report.members
  if (!members) return null
  const circleBytes = report.storage ? report.storage.writingBytes + report.storage.imageBytes + report.storage.bookBytes : members.reduce((sum, member) => sum + member.totalBytes, 0)
  const most = Math.max(1, ...members.map((member) => member.totalBytes))
  return (
    <Panel className="space-y-3">
      <div>
        <h3 className="font-serif text-xl font-medium">Everyone’s share</h3>
        <p className="text-sm text-muted-foreground">Only the owner and co-owners see this. It counts projects, words and pictures, never what anyone wrote.</p>
      </div>
      <ul className="m-0 list-none divide-y divide-border/70 p-0">
        {members.map((member) => (
          <li key={member.userId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3 first:pt-0 last:pb-0">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">
                {member.displayName}
                {member.handle ? <span className="ml-1.5 font-normal text-muted-foreground">@{member.handle}</span> : null}
              </span>
              <span className="block text-xs text-muted-foreground">
                {plural(member.projects, "project")} · {plural(member.words, "word")} · {plural(member.images, "image")}
                {member.books > 0 ? ` · ${plural(member.books, "book")}` : ""}
              </span>
            </span>
            <span className="text-sm tabular-nums">{formatBytes(member.totalBytes)}</span>
            <Bar fraction={member.totalBytes / most} className="col-span-2" />
          </li>
        ))}
      </ul>
      {circleBytes > 0 ? <p className="text-xs text-muted-foreground">Together they store {formatBytes(circleBytes)} of writing and images.</p> : null}
    </Panel>
  )
}
