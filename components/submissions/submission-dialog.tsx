"use client"

// Logging a query or submission (lib/submissions.ts), from the Submissions page or a book's own Publish
// screen. The follow-up day follows the kind of place and the day sent until the writer picks one.

import { useEffect, useState } from "react"
import { TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { SubmissionInput } from "@/lib/community/api"
import type { Submission, SubmissionKind, SubmissionMaterial, SubmissionStatus } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { defaultFollowUp, kindOf, RESPONDED, SUBMISSION_KINDS, SUBMISSION_MATERIALS, SUBMISSION_STATUSES } from "@/lib/submissions"

const pad = (value: number) => String(value).padStart(2, "0")
// The writer's own calendar day.
export const localToday = () => {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

// A book on the circle's shelf has been read by others, which some places count as already published.
export function AlreadyPublicNote({ mode, className }: { mode: "full" | "excerpt"; className?: string }) {
  return (
    <p className={["flex items-start gap-2 rounded-xl bg-ribbon-draft/15 px-3 py-2.5 text-sm", className].filter(Boolean).join(" ")}>
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        {mode === "excerpt" ? "An excerpt of this book is" : "This book is"} on the circle’s shelf. Some magazines, contests and agents want work nobody has
        read yet, so check each one’s guidelines. An unlisted link keeps it to the people you send it to.
      </span>
    </p>
  )
}

export interface ProjectOption {
  id: string
  name: string
}

// Adding or changing one. The follow-up day follows the kind of place and the day sent until the writer
// picks one themselves.
export function SubmissionDialog({
  open,
  onOpenChange,
  editing,
  projects,
  onSaved,
  defaultProjectId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: Submission | null
  projects: ProjectOption[]
  onSaved: () => void
  // The book it's logged from, in its Publish screen.
  defaultProjectId?: string | null
}) {
  const blank = (): SubmissionInput & { followUpPicked: boolean } => ({
    kind: "agent",
    projectId: defaultProjectId ?? projects[0]?.id ?? null,
    title: "",
    recipient: "",
    outlet: "",
    link: "",
    materials: ["query"],
    sentOn: localToday(),
    followUpOn: defaultFollowUp("agent", localToday()),
    status: "sent",
    respondedOn: null,
    notes: "",
    followUpPicked: false,
  })
  const [draft, setDraft] = useState(blank)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setDraft(
      editing
        ? {
            id: editing.id,
            kind: editing.kind,
            projectId: editing.projectId,
            title: editing.title,
            recipient: editing.recipient,
            outlet: editing.outlet,
            link: editing.link ?? "",
            materials: editing.materials,
            sentOn: editing.sentOn,
            followUpOn: editing.followUpOn,
            status: editing.status,
            respondedOn: editing.respondedOn,
            notes: editing.notes,
            followUpPicked: true,
          }
        : blank(),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset each time the dialog opens
  }, [open, editing])

  const kind = kindOf(draft.kind)
  const set = (patch: Partial<typeof draft>) =>
    setDraft((current) => {
      const next = { ...current, ...patch }
      if (!next.followUpPicked && (patch.kind || patch.sentOn)) next.followUpOn = defaultFollowUp(next.kind, next.sentOn)
      return next
    })
  const toggleMaterial = (material: SubmissionMaterial, on: boolean) =>
    set({ materials: on ? [...(draft.materials ?? []), material] : (draft.materials ?? []).filter((entry) => entry !== material) })

  const save = async () => {
    setSaving(true)
    try {
      const { followUpPicked: _picked, ...input } = draft
      await getCommunity().saveSubmission({ ...input, followUpOn: input.followUpOn || null, respondedOn: input.respondedOn || null })
      notifySuccess(editing ? "Saved." : "Logged. Lucy will remind you when it's time to follow up.")
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setSaving(false)
    }
  }

  const otherWork = draft.projectId === null
  // Some places want work nobody has read yet, and a book on the shelf has been read.
  const { data: published } = useCloudQuery(
    () => (draft.projectId ? getCommunity().getPublishedForProject(draft.projectId) : Promise.resolve(null)),
    [draft.projectId],
    { collections: ["published"], enabled: open },
  )
  const publicInLibrary = Boolean(published && !published.unpublishedAt && published.mode !== "unlisted")
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Change this submission" : "Log a submission"}</DialogTitle>
          <DialogDescription>Where it went, what went with it, and when to follow up if you don't hear back.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1">
          {publicInLibrary ? <AlreadyPublicNote mode={published?.mode === "excerpt" ? "excerpt" : "full"} /> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Where it went</Label>
              <Select value={draft.kind} onValueChange={(value) => set({ kind: value as SubmissionKind })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUBMISSION_KINDS.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>What it's for</Label>
              <Select
                value={draft.projectId ?? "other"}
                onValueChange={(value) => set({ projectId: value === "other" ? null : value, title: value === "other" ? draft.title : "" })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="other">Something else</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {otherWork || draft.kind === "magazine" || draft.kind === "contest" ? (
            <div className="space-y-1.5">
              <Label htmlFor="submission-title">{otherWork ? "Title" : "Title, if it isn't the whole book"}</Label>
              <Input id="submission-title" value={draft.title ?? ""} maxLength={200} placeholder="The story or poem you sent" onChange={(event) => set({ title: event.target.value })} />
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="submission-recipient">{kind.recipient}</Label>
              <Input id="submission-recipient" value={draft.recipient ?? ""} maxLength={120} onChange={(event) => set({ recipient: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="submission-outlet">{kind.outlet}</Label>
              <Input id="submission-outlet" value={draft.outlet ?? ""} maxLength={120} onChange={(event) => set({ outlet: event.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>What you sent</Label>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {SUBMISSION_MATERIALS.map((material) => {
                const id = `material-${material.id}`
                return (
                  <Label key={material.id} htmlFor={id} className="flex items-center gap-2 font-normal">
                    <Checkbox id={id} checked={draft.materials?.includes(material.id) ?? false} onCheckedChange={(value) => toggleMaterial(material.id, value === true)} />
                    {material.label}
                  </Label>
                )
              })}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="submission-sent">Sent on</Label>
              <Input id="submission-sent" type="date" value={draft.sentOn} max={localToday()} onChange={(event) => set({ sentOn: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="submission-follow-up">Follow up on</Label>
              <Input
                id="submission-follow-up"
                type="date"
                value={draft.followUpOn ?? ""}
                min={draft.sentOn}
                onChange={(event) => set({ followUpOn: event.target.value || null, followUpPicked: true })}
              />
              <p className="text-xs text-muted-foreground">{draft.followUpOn ? "Lucy brings a reminder that day if you haven't heard." : "No reminder."}</p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Where it stands</Label>
              <Select value={draft.status ?? "sent"} onValueChange={(value) => set({ status: value as SubmissionStatus })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUBMISSION_STATUSES.map((status) => (
                    <SelectItem key={status.id} value={status.id}>
                      {status.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {draft.status && RESPONDED.has(draft.status) ? (
              <div className="space-y-1.5">
                <Label htmlFor="submission-heard">First heard back on</Label>
                <Input
                  id="submission-heard"
                  type="date"
                  value={draft.respondedOn ?? ""}
                  min={draft.sentOn}
                  max={localToday()}
                  onChange={(event) => set({ respondedOn: event.target.value || null })}
                />
              </div>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="submission-link">Link (guidelines, the listing, the agent's page)</Label>
            <Input id="submission-link" type="url" value={draft.link ?? ""} placeholder="https://" onChange={(event) => set({ link: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="submission-notes">Notes</Label>
            <Textarea
              id="submission-notes"
              value={draft.notes ?? ""}
              maxLength={4000}
              placeholder="What they asked for, what you changed, what they said"
              onChange={(event) => set({ notes: event.target.value })}
            />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : editing ? "Save" : "Log it"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
