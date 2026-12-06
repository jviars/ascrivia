"use client"

// The submission tracker: every query and submission, what went with it, what came back, and how
// the replies add up. Lucy brings a reminder when a follow-up day comes (lib/community/forum-submissions.ts).

import { useEffect, useMemo, useState } from "react"
import { BellRing, ExternalLink, Pencil, Plus, Send, Trash2 } from "lucide-react"
import { EmptyNote, PageHeader, Panel } from "@/components/community/community-shell"
import { localToday, SubmissionDialog, type ProjectOption } from "@/components/submissions/submission-dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity, getProjectStore } from "@/lib/cloud/client"
import type { Submission, SubmissionStatus } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { formatDay } from "@/lib/pacing"
import {
  kindOf,
  RESPONDED,
  statusOf,
  SUBMISSION_MATERIALS,
  SUBMISSION_STATUSES,
  submissionStats,
  WAITING,
} from "@/lib/submissions"
import { cn } from "@/lib/utils"

const shortDay = (day: string) => formatDay(day, { month: "short", day: "numeric", year: "numeric" })

const TONES: Record<ReturnType<typeof statusOf>["tone"], string> = {
  waiting: "bg-overlay/10 text-foreground",
  hopeful: "bg-ribbon-revised/20 text-foreground",
  good: "bg-primary/15 text-primary",
  closed: "bg-transparent text-muted-foreground ring-1 ring-border",
}

type View = "all" | "waiting" | "heard" | "closed"
const VIEWS: { id: View; label: string }[] = [
  { id: "all", label: "All" },
  { id: "waiting", label: "Waiting" },
  { id: "heard", label: "Heard back" },
  { id: "closed", label: "Closed" },
]
const inView = (submission: Submission, view: View) =>
  view === "all" ||
  (view === "waiting" && submission.status === "sent") ||
  (view === "heard" && RESPONDED.has(submission.status) && submission.status !== "declined") ||
  (view === "closed" && !WAITING.has(submission.status) && !(RESPONDED.has(submission.status) && submission.status !== "declined"))

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <div className="font-serif text-[1.8rem] font-medium leading-none tabular-nums">{value}</div>
      <div className="mt-1.5 text-[13px] text-muted-foreground">{label}</div>
    </div>
  )
}

function SubmissionRow({
  submission,
  projectName,
  onEdit,
  onDelete,
  onChanged,
}: {
  submission: Submission
  projectName: string | null
  onEdit: () => void
  onDelete: () => void
  onChanged: () => void
}) {
  const status = statusOf(submission.status)
  const today = localToday()
  const due = WAITING.has(submission.status) && submission.followUpOn && submission.followUpOn <= today
  const setStatus = async (next: SubmissionStatus) => {
    try {
      await getCommunity().saveSubmission({ ...submission, status: next, respondedOn: null })
      onChanged()
    } catch (caught) {
      notifyFailure(caught)
    }
  }
  return (
    <li id={submission.id} className="scroll-mt-24 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-[1_1_320px]">
          <p className="font-serif text-lg font-medium leading-snug">
            {submission.recipient || submission.outlet}
            {submission.recipient && submission.outlet ? <span className="font-sans text-sm font-normal text-muted-foreground"> · {submission.outlet}</span> : null}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {kindOf(submission.kind).label} · “{submission.title}”{projectName && projectName !== submission.title ? ` from ${projectName}` : ""} · sent{" "}
            {shortDay(submission.sentOn)}
            {submission.materials.length > 0 ? ` with ${submission.materials.map((id) => SUBMISSION_MATERIALS.find((entry) => entry.id === id)?.label.toLowerCase()).join(", ")}` : ""}
          </p>
          {submission.followUpOn && WAITING.has(submission.status) ? (
            <p className={cn("mt-1 flex items-center gap-1.5 text-sm", due ? "font-semibold text-primary" : "text-muted-foreground")}>
              <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
              {due ? `Time to follow up (since ${shortDay(submission.followUpOn)})` : `Follow up on ${shortDay(submission.followUpOn)}`}
            </p>
          ) : null}
          {submission.notes ? <p className="mt-1.5 line-clamp-2 text-sm">{submission.notes}</p> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Select value={submission.status} onValueChange={(value) => void setStatus(value as SubmissionStatus)}>
            <SelectTrigger className={cn("h-8 w-auto gap-2 rounded-full border-0 px-3 text-xs font-semibold", TONES[status.tone])} aria-label="Where it stands">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUBMISSION_STATUSES.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {submission.link ? (
            <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
              <a href={submission.link} target="_blank" rel="noopener noreferrer" aria-label="Open the link">
                <ExternalLink className="h-4 w-4" />
              </a>
            </Button>
          ) : null}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onEdit} aria-label="Change">
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive-text" onClick={onDelete} aria-label="Delete">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </li>
  )
}

export default function SubmissionsPage() {
  const { data: submissions, reload } = useCloudQuery(() => getCommunity().listSubmissions(), [], { collections: ["submissions"] })
  const { data: projectList } = useCloudQuery(() => getProjectStore().list(), [], { collections: ["projects"] })
  const [view, setView] = useState<View>("all")
  const [projectFilter, setProjectFilter] = useState<string>("all")
  const [dialog, setDialog] = useState<{ open: boolean; editing: Submission | null }>({ open: false, editing: null })
  const [deleting, setDeleting] = useState<Submission | null>(null)

  const projects = useMemo<ProjectOption[]>(() => (projectList ?? []).map((project) => ({ id: project.id, name: project.name })), [projectList])
  const names = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])
  const mine = useMemo(() => submissions ?? [], [submissions])
  const forProject = useMemo(() => (projectFilter === "all" ? mine : mine.filter((submission) => (submission.projectId ?? "other") === projectFilter)), [mine, projectFilter])
  const stats = useMemo(() => submissionStats(forProject), [forProject])
  const shown = forProject.filter((submission) => inView(submission, view))
  const usedProjects = useMemo(() => Array.from(new Set(mine.map((submission) => submission.projectId ?? "other"))), [mine])

  // A reminder from Lucy links straight to its submission.
  useEffect(() => {
    if (!submissions || typeof window === "undefined" || !window.location.hash) return
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "center" })
  }, [submissions])

  const remove = async () => {
    if (!deleting) return
    try {
      await getCommunity().deleteSubmission(deleting.id)
      notifySuccess("Deleted.")
      reload()
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setDeleting(null)
    }
  }

  const percent = (value: number | null) => (value === null ? "–" : `${value}%`)
  return (
    <div className="mx-auto flex max-w-[1080px] flex-col gap-6">
      <PageHeader
        title="Submissions"
        description="Every query and submission, what went with it, and what came back. Lucy reminds you when it's time to follow up."
        actions={
          <Button onClick={() => setDialog({ open: true, editing: null })}>
            <Plus />
            Log a submission
          </Button>
        }
      />

      {mine.length > 0 ? (
        <Panel>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
            <Figure value={stats.sent.toLocaleString()} label="Sent" />
            <Figure value={stats.waiting.toLocaleString()} label="Waiting to hear" />
            <Figure value={percent(stats.responseRate)} label="Heard back" />
            <Figure value={percent(stats.requestRate)} label="Asked for more" />
            <Figure value={stats.offers.toLocaleString()} label={stats.offers === 1 ? "Offer" : "Offers"} />
            <Figure value={stats.averageReplyDays === null ? "–" : `${stats.averageReplyDays}d`} label="Average reply" />
          </div>
        </Panel>
      ) : null}

      {mine.length === 0 ? (
        <EmptyNote icon={<Send className="h-6 w-6" />} title="Nothing sent yet">
          When your book or a story goes out to an agent, a magazine, a contest or a press, log it here. You'll see what's waiting, how often you hear
          back, and Lucy will remind you to follow up.
        </EmptyNote>
      ) : (
        <Panel>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Show">
              {VIEWS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={view === entry.id}
                  className={cn("rounded-full px-3 py-1.5 text-sm", view === entry.id ? "bg-primary/15 font-semibold text-foreground" : "text-muted-foreground hover:bg-overlay/5")}
                  onClick={() => setView(entry.id)}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            {usedProjects.length > 1 ? (
              <Select value={projectFilter} onValueChange={setProjectFilter}>
                <SelectTrigger className="h-9 w-[14rem]" aria-label="Which manuscript">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Every manuscript</SelectItem>
                  {usedProjects.map((id) => (
                    <SelectItem key={id} value={id}>
                      {id === "other" ? "Other work" : (names.get(id) ?? "A manuscript")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing here right now.</p>
          ) : (
            <ul className="m-0 list-none divide-y divide-border/70 p-0">
              {shown.map((submission) => (
                <SubmissionRow
                  key={submission.id}
                  submission={submission}
                  projectName={submission.projectId ? (names.get(submission.projectId) ?? null) : null}
                  onEdit={() => setDialog({ open: true, editing: submission })}
                  onDelete={() => setDeleting(submission)}
                  onChanged={reload}
                />
              ))}
            </ul>
          )}
        </Panel>
      )}

      <SubmissionDialog open={dialog.open} editing={dialog.editing} projects={projects} onOpenChange={(open) => setDialog((current) => ({ ...current, open }))} onSaved={reload} />

      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => (open ? null : setDeleting(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this submission?</AlertDialogTitle>
            <AlertDialogDescription>It goes from your tracker and your reply rates. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
