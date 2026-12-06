"use client"

// The series a book is in, at the top of its story bible: which book of the series this is, the
// series' books and their order, and a continuity check across them (lib/series-continuity.ts).

import { useEffect, useMemo, useState } from "react"
import { ArrowDown, ArrowUp, BookCopy, ScanSearch, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getProjectStore } from "@/lib/cloud/client"
import type { SeriesView } from "@/lib/cloud/series"
import { buildShareBook } from "@/lib/community/share-book"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { normalizeProject } from "@/lib/project-types"
import { checkSeriesContinuity, type ContinuityBook, type ContinuityReport } from "@/lib/series-continuity"
import { htmlToPlainText } from "@/lib/snapshot-utils"

interface SeriesPanelProps {
  projectId: string
  projectName: string
  series: SeriesView | null
  // The book's owner: only they gather books into a series.
  isOwner: boolean
  onChanged: () => void
}

function SeriesDialog({ open, onOpenChange, projectId, projectName, series, onChanged }: Omit<SeriesPanelProps, "isOwner"> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [mine, setMine] = useState<SeriesView[] | null>(null)
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([])
  const [choice, setChoice] = useState<string>("new")
  const [name, setName] = useState("")
  const [order, setOrder] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setMine(null)
    void Promise.all([getProjectStore().listSeries(), getProjectStore().list()])
      .then(([list, own]) => {
        setMine(list)
        setProjects(own.map((project) => ({ id: project.id, name: project.name })))
        setChoice(series ? series.id : (list[0]?.id ?? "new"))
        setName(series?.name ?? `${projectName} series`)
        setOrder(series?.projectIds ?? [])
      })
      .catch((caught: unknown) => notifyFailure(caught))
  }, [open, series, projectName])

  const inAnySeries = useMemo(() => new Set((mine ?? []).flatMap((entry) => entry.projectIds)), [mine])
  const names = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])
  const addable = projects.filter((project) => !inAnySeries.has(project.id) && !order.includes(project.id))

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await action()
      notifySuccess(done)
      onChanged()
      onOpenChange(false)
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }

  const move = (index: number, by: number) =>
    setOrder((current) => {
      const next = [...current]
      const [item] = next.splice(index, 1)
      next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item)
      return next
    })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg">
        <DialogHeader>
          <DialogTitle>{series ? series.name : "Add to a series"}</DialogTitle>
          <DialogDescription>Books in a series share one story bible, so a character or a place carries from one book to the next.</DialogDescription>
        </DialogHeader>
        {!mine ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Finding your series…</p>
        ) : series ? (
          <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
            <div className="space-y-1.5">
              <Label htmlFor="series-name">Name</Label>
              <Input id="series-name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Books, in reading order</Label>
              <ol className="m-0 list-none space-y-1 p-0">
                {order.map((id, index) => (
                  <li key={id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
                    <span className="w-6 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{names.get(id) ?? "A book"}{id === projectId ? " (this one)" : ""}</span>
                    <Button variant="ghost" size="icon" className="h-7 w-7" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Earlier">
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" disabled={index === order.length - 1} onClick={() => move(index, 1)} aria-label="Later">
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setOrder((current) => current.filter((entry) => entry !== id))} aria-label="Take out of the series">
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ol>
              {addable.length > 0 ? (
                <Select value="" onValueChange={(id) => setOrder((current) => [...current, id])}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Add another of your books" />
                  </SelectTrigger>
                  <SelectContent>
                    {addable.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive-text"
              disabled={busy}
              onClick={() => void run(() => getProjectStore().deleteSeries(series.id), `“${series.name}” is gone. Its books are as they were.`)}
            >
              Delete the series and its shared bible
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <RadioGroup value={choice} onValueChange={setChoice} className="gap-2">
              {mine.map((entry) => (
                <Label key={entry.id} className="flex items-center gap-2 font-normal">
                  <RadioGroupItem value={entry.id} />
                  {entry.name}
                  <span className="text-xs text-muted-foreground">
                    {entry.projectIds.length} {entry.projectIds.length === 1 ? "book" : "books"}
                  </span>
                </Label>
              ))}
              <Label className="flex items-center gap-2 font-normal">
                <RadioGroupItem value="new" />A new series
              </Label>
            </RadioGroup>
            {choice === "new" ? <Input value={name} maxLength={80} aria-label="The series' name" onChange={(event) => setName(event.target.value)} /> : null}
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {series ? (
            <Button disabled={busy || !mine} onClick={() => void run(() => getProjectStore().saveSeries({ id: series.id, name, projectIds: order }), "Saved.")}>
              Save
            </Button>
          ) : (
            <Button
              disabled={busy || !mine || (choice === "new" && !name.trim())}
              onClick={() => {
                const existing = mine?.find((entry) => entry.id === choice)
                void run(
                  () =>
                    getProjectStore().saveSeries(
                      existing ? { id: existing.id, name: existing.name, projectIds: [...existing.projectIds, projectId] } : { name, projectIds: [projectId] },
                    ),
                  `“${projectName}” is in ${existing ? `“${existing.name}”` : "its new series"}.`,
                )
              }}
            >
              Add this book
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// Reads every book in the series on this device, as last saved, and checks the series bible against them.
function ContinuityDialog({ open, onOpenChange, series }: { open: boolean; onOpenChange: (open: boolean) => void; series: SeriesView }) {
  const [report, setReport] = useState<ContinuityReport | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setReport(null)
    setFailed(null)
    const books = (series.books ?? []).filter((book) => !book.trashed)
    void Promise.all(
      books.map(async (book): Promise<ContinuityBook> => {
        const record = await getProjectStore().get(book.id)
        const project = normalizeProject(record.project)
        return {
          id: book.id,
          name: book.name,
          entities: project.entities ?? {},
          chapters: buildShareBook(project, null)
            .chapters.filter((chapter) => chapter.kind === "chapter")
            .map((chapter) => ({ id: chapter.id, title: chapter.title, text: htmlToPlainText(chapter.html) })),
        }
      }),
    )
      .then((loaded) => setReport(checkSeriesContinuity(series.entities, loaded)))
      .catch((caught: unknown) => setFailed(caught instanceof Error ? caught.message : "Couldn't read the books just now."))
  }, [open, series])

  const withFacts = report?.facts ?? []
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-2xl">
        <DialogHeader>
          <DialogTitle>Continuity across {series.name}</DialogTitle>
          <DialogDescription>
            Every book in the series as last saved, checked against the facts on the series bible's sheets. It reads the words, with no AI, so read what it finds
            yourself: a character's eyes can change in the dark.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[62vh] space-y-6 overflow-y-auto pr-1 text-sm">
          {failed ? <p className="text-destructive-text">{failed}</p> : null}
          {!report && !failed ? <p className="py-6 text-center text-muted-foreground">Reading the books…</p> : null}
          {report ? (
            <>
              <section className="space-y-3">
                <h3 className="font-serif text-lg font-medium">Facts</h3>
                {withFacts.length === 0 ? (
                  <p className="text-muted-foreground">No facts to check yet. Add some to the series bible's sheets, like Eyes: green or Born: 1842.</p>
                ) : (
                  withFacts.map((fact) => (
                    <div key={`${fact.entityId}:${fact.label}`} className="rounded-xl border border-border p-3">
                      <p className="font-semibold">
                        {fact.entityName}: {fact.label} {fact.value}
                      </p>
                      <p className="text-muted-foreground">
                        {fact.agreeing} {fact.agreeing === 1 ? "sentence agrees" : "sentences agree"}
                        {fact.toCheck.length > 0 ? `, ${fact.toCheck.length} to read again` : fact.agreeing === 0 ? "; none mention it yet" : ""}
                      </p>
                      {fact.toCheck.length > 0 ? (
                        <ul className="m-0 mt-2 list-none space-y-2 p-0">
                          {fact.toCheck.map((entry, index) => (
                            <li key={index} className="border-l-2 border-primary/40 pl-3">
                              <span className="block text-xs text-muted-foreground">
                                {entry.bookName} · {entry.chapterTitle}
                              </span>
                              {entry.sentence}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))
                )}
              </section>
              {report.duplicates.length > 0 ? (
                <section className="space-y-2">
                  <h3 className="font-serif text-lg font-medium">Two sheets for one name</h3>
                  {report.duplicates.map((entry, index) => (
                    <p key={index}>
                      <span className="font-semibold">{entry.bookName}</span> keeps its own sheet for {entry.name}
                      {entry.differences.length > 0 ? `, and it differs: ${entry.differences.join("; ")}.` : "."} Open that book and move its sheet into the series bible,
                      or delete one.
                    </p>
                  ))}
                </section>
              ) : null}
              <section className="space-y-2">
                <h3 className="font-serif text-lg font-medium">Where they appear</h3>
                {report.appearances.length === 0 ? (
                  <p className="text-muted-foreground">The series bible is empty.</p>
                ) : (
                  <ul className="m-0 list-none space-y-1 p-0">
                    {report.appearances.map((entry) => (
                      <li key={entry.entityId}>
                        <span className="font-semibold">{entry.name}</span>:{" "}
                        <span className="text-muted-foreground">{entry.books.map((book) => `${book.bookName} ${book.mentions}`).join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function SeriesPanel({ projectId, projectName, series, isOwner, onChanged }: SeriesPanelProps) {
  const [managing, setManaging] = useState(false)
  const [checking, setChecking] = useState(false)

  if (!series) {
    if (!isOwner) return null
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-overlay/20 px-3 py-2.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <BookCopy className="h-3.5 w-3.5" aria-hidden="true" />
          Part of a series?
        </span>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setManaging(true)}>
          Add to a series
        </Button>
        <SeriesDialog open={managing} onOpenChange={setManaging} projectId={projectId} projectName={projectName} series={null} onChanged={onChanged} />
      </div>
    )
  }

  const place = series.books ? series.books.findIndex((book) => book.id === projectId) : -1
  return (
    <div className="space-y-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-xs">
        <BookCopy className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        <span>
          {place >= 0 && series.books ? `Book ${place + 1} of ${series.books.length} in ` : "Part of "}
          <span className="font-semibold">{series.name}</span>. Sheets marked Series are shared by every book in it.
        </span>
      </p>
      {isOwner ? (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setManaging(true)}>
            The series
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setChecking(true)}>
            <ScanSearch className="mr-1 h-3.5 w-3.5" />
            Check continuity
          </Button>
        </div>
      ) : null}
      {isOwner ? (
        <>
          <SeriesDialog open={managing} onOpenChange={setManaging} projectId={projectId} projectName={projectName} series={series} onChanged={onChanged} />
          <ContinuityDialog open={checking} onOpenChange={setChecking} series={series} />
        </>
      ) : null}
    </div>
  )
}
