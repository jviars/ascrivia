"use client"

import { useState } from "react"
import Link from "next/link"
import { Bug, Check, ChevronDown, Copy, ExternalLink, LifeBuoy, Mail, RotateCcw } from "lucide-react"
import { EmptyNote } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { Pills } from "@/components/settings/pills"
import { Button } from "@/components/ui/button"
import { usePagedQuery } from "@/hooks/use-paged-query"
import { getCommunity } from "@/lib/cloud/client"
import type { FeedbackView } from "@/lib/community/api"
import { formatRelativeTime } from "@/lib/community/text"
import type { FeedbackInboxKind } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { describeBrowser, describeSightings, feedbackPath, feedbackSections } from "@/lib/support/feedback-email"
import { githubIssueUrl } from "@/lib/support/github-issue"
import { cn } from "@/lib/utils"

const asText = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)

const errorsBefore = (details: Record<string, unknown>) => (Array.isArray(details.recentProblems) ? details.recentProblems.length : 0)

function FeedbackCard({ view }: { view: FeedbackView }) {
  const { feedback, writer } = view
  const [showDetails, setShowDetails] = useState(false)
  const [busy, setBusy] = useState(false)
  const account = feedback.account
  const name = writer?.displayName ?? asText(account.displayName)
  const handle = writer?.handle ?? asText(account.handle)
  const path = feedbackPath(feedback)
  const errors = errorsBefore(feedback.details)
  const done = feedback.status === "done"
  // An error the app hit on its own, counted across every time it happened; the rest a writer sent.
  const isError = feedback.kind === "error"
  const seenAt = isError ? (feedback.lastSeenAt ?? feedback.createdAt) : feedback.createdAt

  const setStatus = async (status: "open" | "done") => {
    setBusy(true)
    try {
      await getCommunity().setFeedbackStatus(feedback.id, status)
      notifySuccess(status === "done" ? (isError ? "Marked done. It opens again if it happens again." : "Marked done.") : "Opened again.")
    } catch (error) {
      notifyFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(feedback, null, 2))
      notifySuccess("Copied everything it carried.")
    } catch {
      notifyFailure(null, "Couldn't copy. Your browser may not allow it here.")
    }
  }

  const replySubject = "Re: your report"
  const replyBody = `\n\n${feedback.message
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")}`

  return (
    <li className="rounded-[18px] bg-card p-4 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span title={new Date(seenAt).toLocaleString()}>
          {isError ? "Last seen " : ""}
          {formatRelativeTime(seenAt)}
        </span>
        {isError ? (
          <>
            <span>·</span>
            <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-semibold text-destructive-text">{describeSightings(feedback)}</span>
            <span>·</span>
            <span title={new Date(feedback.createdAt).toLocaleString()}>first {formatRelativeTime(feedback.createdAt)}</span>
          </>
        ) : null}
        {path ? (
          <>
            <span>·</span>
            {path.startsWith("/") ? (
              <Link href={path} className="max-w-[16rem] truncate font-medium text-foreground hover:underline">
                {path}
              </Link>
            ) : (
              <span className="max-w-[16rem] truncate">{path}</span>
            )}
          </>
        ) : null}
        <span>·</span>
        <span>{describeBrowser(feedback.details)}</span>
        {errors > 0 && feedback.kind === "problem" ? (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-semibold text-destructive-text">
            {errors} {errors === 1 ? "error" : "errors"} before this
          </span>
        ) : null}
        {done ? (
          <span className="font-semibold">· Done{feedback.doneAt ? ` ${formatRelativeTime(feedback.doneAt)}` : ""}</span>
        ) : null}
      </div>

      <blockquote
        className={cn(
          "mt-2 whitespace-pre-wrap border-l-2 pl-3 leading-snug",
          isError ? "break-words border-destructive/50 font-mono text-[13px]" : "border-primary/50 font-serif text-[16px]",
        )}
      >
        {feedback.message}
      </blockquote>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {isError && (writer || name) ? <span>Last seen by</span> : null}
        {writer ? (
          <Link href={`/u/${writer.handle}`} className="inline-flex items-center gap-1.5 hover:underline">
            <UserAvatar user={writer} size="xs" />
            {writer.displayName} <span className="text-muted-foreground">@{writer.handle}</span>
          </Link>
        ) : (
          <span>{name ? `${name}${handle ? ` @${handle}` : ""} (sign-in not checked)` : "Not signed in"}</span>
        )}
        {feedback.replyTo ? <span>{feedback.replyTo}</span> : isError ? null : <span>No email to reply to</span>}
        {feedback.emailed ? <span>Emailed to the owner</span> : null}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {feedback.replyTo ? (
          <Button size="sm" variant="outline" asChild>
            <a href={`mailto:${feedback.replyTo}?subject=${encodeURIComponent(replySubject)}&body=${encodeURIComponent(replyBody)}`}>
              <Mail />
              Reply
            </a>
          </Button>
        ) : null}
        {done ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setStatus("open")}>
            <RotateCcw />
            Open again
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void setStatus("done")}>
            <Check />
            Done
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-expanded={showDetails} onClick={() => setShowDetails((open) => !open)}>
          <ChevronDown className={cn("transition-transform", showDetails && "rotate-180")} />
          {showDetails ? "Hide details" : "Details"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void copyDetails()}>
          <Copy />
          Copy all
        </Button>
        <Button size="sm" variant="ghost" asChild>
          <a href={githubIssueUrl(feedback)} target="_blank" rel="noopener noreferrer">
            <ExternalLink />
            Post on GitHub
          </a>
        </Button>
        {path?.startsWith("/") ? (
          <Button size="sm" variant="ghost" asChild>
            <Link href={path}>
              <ExternalLink />
              Open the page
            </Link>
          </Button>
        ) : null}
      </div>

      {showDetails ? (
        <div className="mt-4 space-y-4 border-t border-border/70 pt-4">
          {feedbackSections(feedback).map((section) => (
            <section key={section.key}>
              <h3 className="mb-1.5 text-[13px] font-semibold">{section.title}</h3>
              <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-[minmax(9rem,13rem)_1fr]">
                {section.rows.map(([label, value], index) => (
                  <div key={`${label}-${index}`} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="m-0 mb-1.5 whitespace-pre-wrap break-words sm:mb-0">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <p className="text-xs text-muted-foreground">Id {feedback.id}</p>
        </div>
      ) : null}
    </li>
  )
}

const EMPTY: Record<FeedbackInboxKind, Record<"open" | "done", { title: string; body: string }>> = {
  problem: {
    open: { title: "No problems waiting", body: "When someone in the circle uses Report a problem in their account menu, it lands here with where they were and what their browser saw." },
    done: { title: "Nothing marked done yet", body: "Problems you mark done are kept here." },
  },
  error: {
    open: {
      title: "No errors waiting",
      body: "When the app breaks in someone’s browser, or a save doesn’t reach their account, it lands here on its own, counted each time it happens.",
    },
    done: { title: "Nothing marked done yet", body: "Errors you mark done are kept here, and open again if they happen again." },
  },
}

// Settings → Inbox: problem reports from the account menu, newest first, and errors the app ran into in
// the circle's browsers, most recently seen first. Only the owner and co-owners see it. Post on GitHub
// opens a public issue on Ascrivia's project, filled in without who or where (lib/support/github-issue.ts),
// for the owner to check and submit themselves.
export function FeedbackInbox({
  kind,
  onKindChange,
  counts,
}: {
  kind: FeedbackInboxKind
  onKindChange: (kind: FeedbackInboxKind) => void
  counts?: { problems: number; errors: number }
}) {
  const [status, setStatus] = useState<"open" | "done">("open")
  const list = usePagedQuery((cursor) => getCommunity().listFeedback({ kind, status, cursor }), [kind, status], {
    collections: ["feedback", "users"],
    keyOf: (view: FeedbackView) => view.feedback.id,
  })
  const count = (value: number | undefined) => (value ? ` (${value})` : "")
  const empty = EMPTY[kind][status]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Pills
          label="Which feedback"
          value={kind}
          onChange={onKindChange}
          options={[
            { value: "problem", label: `Problems${count(counts?.problems)}` },
            { value: "error", label: `Errors${count(counts?.errors)}` },
          ]}
        />
        <Pills
          label="Open or done"
          value={status}
          onChange={setStatus}
          options={[
            { value: "open", label: "Open" },
            { value: "done", label: "Done" },
          ]}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        A problem in Ascrivia itself? <span className="font-medium text-foreground">Post on GitHub</span> opens a public issue for Ascrivia’s makers with the words, the
        version, the browser and the errors filled in, without names, emails or the circle’s address. Anyone can read it, so check it before you submit.
      </p>
      {list.error ? <p className="text-sm text-destructive-text">{list.error.message}</p> : null}
      {list.loaded && list.items.length === 0 ? (
        <EmptyNote
          icon={kind === "error" ? <Bug className="h-6 w-6" /> : <LifeBuoy className="h-6 w-6" />}
          title={empty.title}
        >
          {empty.body}
        </EmptyNote>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {list.items.map((view) => (
            <FeedbackCard key={view.feedback.id} view={view} />
          ))}
        </ul>
      )}
      {list.hasMore ? (
        <Button variant="outline" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
          Load more
        </Button>
      ) : null}
    </div>
  )
}
