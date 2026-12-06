"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ImagePlus, TriangleAlert, X } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { uploadImage } from "@/components/community/image-upload"
import { WorkCover } from "@/components/community/work-cover"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { WritingRecordPanel } from "@/components/writing-record-panel"
import { Textarea } from "@/components/ui/textarea"
import { getCommunity } from "@/lib/cloud/client"
import type { PublishInput } from "@/lib/community/api"
import type { PublishedWork } from "@/lib/community/types"
import { notifyError, notifySuccess } from "@/lib/notify"
import { UNPUBLISHED_KEEP_DAYS } from "@/lib/grace-periods"
import { WAITING } from "@/lib/submissions"
import { cn } from "@/lib/utils"
import type { ShareableChapter } from "@/lib/community/share-book"
import { hasWritingRecord, type WritingRecordSummary } from "@/lib/writing-record"

// Lamplight cover colors: bookcloth, night ink, ochre, plum, terracotta, harbor, moss and ash.
const COVER_COLORS = ["#1f3b35", "#2a2d45", "#9a6b1e", "#5a3550", "#7a3b2e", "#2f5e6b", "#4b5a2a", "#7c6e5e"]

interface PublishDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  projectName: string
  // The picture on the project's cover, which a first publish starts with.
  coverMediaId?: string | null
  beforePublish?: () => Promise<boolean>
  onPublished?: () => void
  // The project's writing record as it stands, to preview what the book page would show.
  writingRecord?: WritingRecordSummary | null
  // No longer used (there are no scheduled releases); callers that still pass it can stop.
  chapters?: ShareableChapter[]
}

const emptyInput = (title: string, coverMediaId: string | null = null): PublishInput => ({
  title,
  blurb: "",
  genres: [],
  contentNotes: "",
  coverColor: COVER_COLORS[2],
  coverMediaId,
  mode: "full",
  excerptChapters: 3,
  showWritingRecord: false,
})

export function PublishDialog({ open, onOpenChange, projectId, projectName, coverMediaId = null, beforePublish, onPublished, writingRecord }: PublishDialogProps) {
  const circle = useCircleName()
  // A book out on submission is warned before it goes public: many places won't take work published online.
  const { data: submissions } = useCloudQuery(() => getCommunity().listSubmissions(), [], { collections: ["submissions"], enabled: open })
  const waitingSubmissions = (submissions ?? []).filter((submission) => submission.projectId === projectId && WAITING.has(submission.status)).length
  const { user } = useSession()
  const [existing, setExisting] = useState<(PublishedWork & { unpublishedAt?: string }) | null>(null)
  const [input, setInput] = useState<PublishInput>(emptyInput(projectName))
  const [genreText, setGenreText] = useState("")
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmUnpublish, setConfirmUnpublish] = useState(false)
  const coverInputRef = useRef<HTMLInputElement>(null)
  // Unpublished lately: publishing again brings it back as it was.
  const returning = Boolean(existing?.unpublishedAt)

  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    setConfirmUnpublish(false)
    getCommunity()
      .getPublishedForProject(projectId)
      .then((work) => {
        if (!alive) return
        setExisting(work)
        const next = work
          ? {
              title: work.title,
              blurb: work.blurb,
              genres: work.genres,
              contentNotes: work.contentNotes,
              coverColor: work.coverColor,
              coverMediaId: work.coverMediaId,
              mode: work.mode,
              excerptChapters: work.excerptChapters,
              showWritingRecord: Boolean(work.writingRecord),
            }
          : emptyInput(projectName, coverMediaId)
        setInput(next)
        setGenreText(next.genres.join(", "))
      })
      .catch((error: unknown) => notifyError(error instanceof Error ? error.message : "Couldn’t load publishing. Close this and try again."))
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open, projectId, projectName, coverMediaId])

  const update = (patch: Partial<PublishInput>) => setInput((current) => ({ ...current, ...patch }))

  const handleCover = async (file: File | undefined) => {
    if (!file) return
    try {
      update({ coverMediaId: await uploadImage(file, "cover") })
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Could not use that image.")
    }
  }

  const handlePublish = async () => {
    setBusy(true)
    try {
      if (beforePublish && !(await beforePublish())) {
        notifyError("Save your latest changes before publishing.")
        return
      }
      const genres = genreText
        .split(",")
        .map((genre) => genre.trim())
        .filter(Boolean)
      const work = await getCommunity().publish(projectId, { ...input, genres })
      notifySuccess(
        returning
          ? `“${work.title}” is back on the shelf.`
          : existing
            ? "Published the update. Your followers hear about it."
            : `“${work.title}” is on ${circle}’s shelf.`,
      )
      onPublished?.()
      onOpenChange(false)
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Couldn’t publish. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  const handleUnpublish = async () => {
    if (!existing) return
    setBusy(true)
    try {
      await getCommunity().unpublish(existing.id)
      notifySuccess(`“${existing.title}” is off the shelf. Publish it again within ${UNPUBLISHED_KEEP_DAYS} days to keep its hearts, notes and followers.`)
      onOpenChange(false)
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Couldn’t take it off the shelf. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-2xl">
        <DialogHeader>
          <DialogTitle>{returning ? "Publish it again" : existing ? "Update your published book" : `Publish to ${circle}’s shelf`}</DialogTitle>
          <DialogDescription>
            {returning
              ? "It comes back to the shelf with its hearts, reader notes and followers, as the book is now."
              : existing
                ? "Your followers hear about new chapters and updates. Edits you make later stay private until you publish another update."
                : "Publishing puts a copy of your book on the shelf for everyone in the circle to read. Edits you make later stay private until you publish an update."}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="grid max-h-[65vh] gap-5 overflow-y-auto pr-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <div className="space-y-3">
              <WorkCover title={input.title || projectName} authorName={user?.displayName ?? ""} coverColor={input.coverColor} coverMediaId={input.coverMediaId} />
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cover color">
                {COVER_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={input.coverColor === color && !input.coverMediaId}
                    aria-label={`Cover color ${color}`}
                    className={cn("h-6 w-6 rounded-full ring-offset-2 ring-offset-background", input.coverColor === color && "ring-2 ring-foreground")}
                    style={{ backgroundColor: color }}
                    onClick={() => update({ coverColor: color, coverMediaId: null })}
                  />
                ))}
              </div>
              <div className="flex gap-1">
                <Button type="button" variant="outline" size="sm" className="flex-1" onClick={() => coverInputRef.current?.click()}>
                  <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                  Image
                </Button>
                {input.coverMediaId ? (
                  <Button type="button" variant="ghost" size="sm" aria-label="Remove cover image" onClick={() => update({ coverMediaId: null })}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
              <input
                ref={coverInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(event) => {
                  void handleCover(event.target.files?.[0])
                  event.target.value = ""
                }}
              />
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="publish-title">Title</Label>
                <Input id="publish-title" value={input.title} maxLength={120} onChange={(event) => update({ title: event.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="publish-blurb">Blurb</Label>
                <Textarea
                  id="publish-blurb"
                  value={input.blurb}
                  maxLength={600}
                  rows={3}
                  placeholder="What would make a reader open this?"
                  onChange={(event) => update({ blurb: event.target.value })}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="publish-genres">Genres</Label>
                  <Input id="publish-genres" value={genreText} placeholder="Fantasy, Romance" onChange={(event) => setGenreText(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="publish-notes">Content notes</Label>
                  <Input
                    id="publish-notes"
                    value={input.contentNotes}
                    maxLength={300}
                    placeholder="Optional, e.g. grief, violence"
                    onChange={(event) => update({ contentNotes: event.target.value })}
                  />
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">What to publish</legend>
                <RadioGroup value={input.mode} onValueChange={(value) => update({ mode: value as PublishInput["mode"] })} className="gap-2">
                  <Label className="flex items-start gap-2 font-normal">
                    <RadioGroupItem value="full" className="mt-0.5" />
                    <span>
                      <span className="font-medium">The whole book</span>
                      <span className="block text-xs text-muted-foreground">On the shelf for everyone in the circle to read.</span>
                    </span>
                  </Label>
                  <Label className="flex items-start gap-2 font-normal">
                    <RadioGroupItem value="excerpt" className="mt-0.5" />
                    <span className="flex-1">
                      <span className="font-medium">An excerpt</span>
                      <span className="block text-xs text-muted-foreground">Only the first chapters, so the rest stays yours.</span>
                      {input.mode === "excerpt" ? (
                        <span className="mt-1.5 flex items-center gap-2 text-xs">
                          First
                          <Input
                            type="number"
                            min={1}
                            max={50}
                            value={input.excerptChapters}
                            className="h-7 w-16"
                            aria-label="Number of chapters"
                            onChange={(event) => update({ excerptChapters: Number(event.target.value) || 1 })}
                          />
                          chapters
                        </span>
                      ) : null}
                    </span>
                  </Label>
                  <Label className="flex items-start gap-2 font-normal">
                    <RadioGroupItem value="unlisted" className="mt-0.5" />
                    <span>
                      <span className="font-medium">Unlisted</span>
                      <span className="block text-xs text-muted-foreground">Not on the shelf; only people in the circle with the link can read it.</span>
                    </span>
                  </Label>
                </RadioGroup>
              </fieldset>

              {waitingSubmissions > 0 && input.mode !== "unlisted" ? (
                <p className="flex items-start gap-2 rounded-xl bg-ribbon-draft/15 px-3 py-2.5 text-xs leading-relaxed">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    This book is out with {waitingSubmissions} {waitingSubmissions === 1 ? "agent or magazine" : "agents or magazines"} (Submissions). Some
                    magazines, contests and agents want work nobody has read yet. Unlisted keeps it off the shelf, for the people you send the link to.
                  </span>
                </p>
              ) : null}

              <div className="space-y-3">
                <Label className="flex items-start gap-2.5 font-normal">
                  <Checkbox
                    checked={Boolean(input.showWritingRecord)}
                    disabled={!hasWritingRecord(writingRecord)}
                    onCheckedChange={(checked) => update({ showWritingRecord: checked === true })}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">Show how this book was written</span>
                    <span className="block text-xs text-muted-foreground">
                      {hasWritingRecord(writingRecord)
                        ? "Days, sittings, hours, and how much you typed here. Never any of the text."
                        : "Ascrivia keeps this record as you write. It starts with the next words you add."}
                    </span>
                  </span>
                </Label>
                {input.showWritingRecord && hasWritingRecord(writingRecord) ? <WritingRecordPanel summary={writingRecord} /> : null}
              </div>

              <p className="rounded-md bg-overlay/5 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                Thinking about selling this book later? Some publishers and magazines want work nobody has read yet. An excerpt keeps those doors open,
                and you can take the book off the shelf any time.
              </p>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          {existing && !returning ? (
            <div className="flex items-center gap-2 sm:mr-auto">
              {confirmUnpublish ? (
                <>
                  <span className="text-xs text-muted-foreground">Take it off the shelf? For {UNPUBLISHED_KEEP_DAYS} days you can publish it again and keep its hearts, notes and followers.</span>
                  <Button variant="destructive" size="sm" className="min-h-11" disabled={busy} onClick={() => void handleUnpublish()}>
                    Unpublish
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirmUnpublish(true)}>
                    Unpublish…
                  </Button>
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/books/${existing.id}`}>View book</Link>
                  </Button>
                </>
              )}
            </div>
          ) : null}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || loading || !input.title.trim()} onClick={() => void handlePublish()}>
            {busy ? "Publishing…" : returning ? "Publish again" : existing ? "Publish update" : "Publish"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
