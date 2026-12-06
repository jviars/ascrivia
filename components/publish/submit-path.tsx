"use client"

// Publish mode's path to agents, magazines and contests: the manuscript in standard manuscript format
// (lib/submission-manuscript.ts), the pieces that go with it (the submission package), and where
// this book has gone (the submission tracker, lib/submissions.ts).

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Check, Copy, Download, FileText, Plus, Send } from "lucide-react"
import { AlreadyPublicNote, SubmissionDialog } from "@/components/submissions/submission-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { PublishedWork } from "@/lib/community/types"
import { notifyFailure } from "@/lib/notify"
import { formatDay } from "@/lib/pacing"
import type { SubmissionPackage, SubmissionPackagePiece } from "@/lib/project-types"
import {
  EMPTY_CONTACT,
  loadSubmissionContact,
  MANUSCRIPT_PAPERS,
  roundedWordCount,
  saveSubmissionContact,
  type ManuscriptPaper,
  type SubmissionContact,
} from "@/lib/submission-manuscript"
import { kindOf, statusOf, submissionStats, WAITING } from "@/lib/submissions"
import { cn } from "@/lib/utils"

export interface SubmissionExportOptions {
  contact: SubmissionContact
  paper: ManuscriptPaper
  headerTitle: string
}

const PIECES: { id: SubmissionPackagePiece; title: string; hint: string; rows: number }[] = [
  {
    id: "query",
    title: "Query letter",
    hint: "About 250 to 350 words: the hook, the story in a paragraph or two, the title, genre and word count, two or three comparable titles, and a line about you.",
    rows: 10,
  },
  { id: "synopsisShort", title: "Synopsis, one page", hint: "The whole story, ending included, in about 500 words.", rows: 8 },
  { id: "synopsisLong", title: "Synopsis, longer", hint: "Two to five pages, for agents and editors who ask for more.", rows: 8 },
  { id: "bio", title: "Bio", hint: "A few sentences about you, in the third person.", rows: 4 },
  { id: "comps", title: "Comparable titles", hint: "Two or three recent books like yours, by title and author, and why.", rows: 4 },
]

const PAPER_KEY = "ascrivia:submission-paper"
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length
const shortDay = (day: string) => formatDay(day, { month: "short", day: "numeric", year: "numeric" })

const emptyPackage = (): SubmissionPackage => ({ headerTitle: "", query: "", synopsisShort: "", synopsisLong: "", bio: "", comps: "", updatedAt: new Date().toISOString() })

interface SubmitPathProps {
  projectId: string
  projectName: string
  published: PublishedWork | null
  manuscriptWords: number
  submissionPackage: SubmissionPackage | undefined
  onSubmissionPackageChange: (next: SubmissionPackage) => void
  onExportManuscript: (format: "docx" | "pdf", options: SubmissionExportOptions) => Promise<void>
  onExportPiece: (title: string, text: string) => Promise<void>
}

export function SubmitPath({
  projectId,
  projectName,
  published,
  manuscriptWords,
  submissionPackage,
  onSubmissionPackageChange,
  onExportManuscript,
  onExportPiece,
}: SubmitPathProps) {
  const pkg = submissionPackage ?? emptyPackage()
  const [contact, setContact] = useState<SubmissionContact>(EMPTY_CONTACT)
  const [paper, setPaper] = useState<ManuscriptPaper>("letter")
  const [busy, setBusy] = useState<"docx" | "pdf" | null>(null)
  const [logging, setLogging] = useState(false)
  const [copied, setCopied] = useState<SubmissionPackagePiece | null>(null)

  // The contact details and paper live on this device, never on the circle's server.
  useEffect(() => {
    setContact(loadSubmissionContact())
    try {
      const saved = window.localStorage.getItem(PAPER_KEY)
      if (saved === "letter" || saved === "a4") setPaper(saved)
    } catch {
      // Private browsing: US Letter it is.
    }
  }, [])
  const changeContact = (patch: Partial<SubmissionContact>) =>
    setContact((current) => {
      const next = { ...current, ...patch }
      saveSubmissionContact(next)
      return next
    })
  const changePaper = (next: ManuscriptPaper) => {
    setPaper(next)
    try {
      window.localStorage.setItem(PAPER_KEY, next)
    } catch {
      // Remembered for this visit only.
    }
  }
  const changePackage = (patch: Partial<SubmissionPackage>) => onSubmissionPackageChange({ ...pkg, ...patch, updatedAt: new Date().toISOString() })

  const exportManuscript = async (format: "docx" | "pdf") => {
    setBusy(format)
    try {
      await onExportManuscript(format, { contact, paper, headerTitle: pkg.headerTitle })
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(null)
    }
  }

  const copyPiece = async (piece: SubmissionPackagePiece) => {
    try {
      await navigator.clipboard.writeText(pkg[piece])
      setCopied(piece)
      window.setTimeout(() => setCopied((current) => (current === piece ? null : current)), 1600)
    } catch {
      notifyFailure(new Error("Couldn't copy. Select the text and copy it instead."))
    }
  }

  // Where this book has gone.
  const { data: submissions, reload } = useCloudQuery(() => getCommunity().listSubmissions(), [], { collections: ["submissions"] })
  const mine = useMemo(() => (submissions ?? []).filter((submission) => submission.projectId === projectId), [submissions, projectId])
  const stats = useMemo(() => submissionStats(mine), [mine])

  const publicInLibrary = published && published.mode !== "unlisted"
  const field = "h-10"
  return (
    <div className="flex flex-col gap-5">
      {publicInLibrary ? <AlreadyPublicNote mode={published.mode === "excerpt" ? "excerpt" : "full"} /> : null}

      <section aria-label="The manuscript" className="flex flex-col gap-4 rounded-[18px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-6">
        <div>
          <h3 className="flex items-center gap-2 font-serif text-xl font-medium">
            <FileText className="h-5 w-5 text-primary" aria-hidden="true" />
            The manuscript
          </h3>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            In standard manuscript format, the way agents and magazines ask for it: your contact details and a rounded word count on the first page,
            double-spaced Times at 12 points, chapters on fresh pages, and your surname, the title and the page number at the top of every page after the
            first. Notes, research, front and back matter stay out.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="contact-name">Your name</Label>
            <Input id="contact-name" className={field} value={contact.name} autoComplete="name" onChange={(event) => changeContact({ name: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="contact-byline">Byline, if it isn't your name</Label>
            <Input id="contact-byline" className={field} value={contact.byline} placeholder="A pen name" onChange={(event) => changeContact({ byline: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="contact-email">Email</Label>
            <Input id="contact-email" type="email" className={field} value={contact.email} autoComplete="email" onChange={(event) => changeContact({ email: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="contact-phone">Phone (optional)</Label>
            <Input id="contact-phone" type="tel" className={field} value={contact.phone} autoComplete="tel" onChange={(event) => changeContact({ phone: event.target.value })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="contact-address">Address (optional)</Label>
            <Textarea id="contact-address" rows={2} value={contact.address} autoComplete="street-address" onChange={(event) => changeContact({ address: event.target.value })} />
            <p className="text-xs text-muted-foreground">Your contact details stay on this device, for the files you make here. The circle’s server doesn’t keep them.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="header-title">Title for page headers</Label>
            <Input
              id="header-title"
              className={field}
              value={pkg.headerTitle}
              maxLength={60}
              placeholder={projectName.split(/\s+/).slice(0, 3).join(" ").toUpperCase()}
              onChange={(event) => changePackage({ headerTitle: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Paper</Label>
            <Select value={paper} onValueChange={(value) => changePaper(value as ManuscriptPaper)}>
              <SelectTrigger className={field}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MANUSCRIPT_PAPERS.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <span className="text-[13px] text-muted-foreground">{roundedWordCount(manuscriptWords)}, as the first page says</span>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy !== null} onClick={() => void exportManuscript("pdf")}>
              <Download />
              {busy === "pdf" ? "Making the PDF…" : "PDF"}
            </Button>
            <Button variant="bookcloth" disabled={busy !== null} onClick={() => void exportManuscript("docx")}>
              <Download />
              {busy === "docx" ? "Making the file…" : "Word manuscript"}
            </Button>
          </div>
        </div>
      </section>

      <section aria-label="Submission package" className="flex flex-col gap-4 rounded-[18px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-6">
        <div>
          <h3 className="font-serif text-xl font-medium">What goes with it</h3>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Agents and magazines ask for some of these beside the pages. They're kept with the book, so they're here when the next one asks.
          </p>
        </div>
        {PIECES.map((piece) => {
          const text = pkg[piece.id]
          const words = countWords(text)
          return (
            <div key={piece.id} className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Label htmlFor={`piece-${piece.id}`} className="text-[14px] font-semibold">
                  {piece.title}
                </Label>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {words.toLocaleString()} {words === 1 ? "word" : "words"}
                </span>
              </div>
              <Textarea
                id={`piece-${piece.id}`}
                rows={piece.rows}
                value={text}
                placeholder={piece.hint}
                onChange={(event) => changePackage({ [piece.id]: event.target.value })}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{text.trim() ? piece.hint : ""}</p>
                <div className="flex gap-1.5">
                  <Button variant="ghost" size="sm" className="h-8" disabled={!text.trim()} onClick={() => void copyPiece(piece.id)}>
                    {copied === piece.id ? <Check /> : <Copy />}
                    {copied === piece.id ? "Copied" : "Copy"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8"
                    disabled={!text.trim()}
                    onClick={() => void onExportPiece(`${projectName} – ${piece.title}`, text).catch((caught: unknown) => notifyFailure(caught))}
                  >
                    <Download />
                    Word
                  </Button>
                </div>
              </div>
            </div>
          )
        })}
      </section>

      <section aria-label="Where it's gone" className="flex flex-col gap-4 rounded-[18px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 font-serif text-xl font-medium">
              <Send className="h-5 w-5 text-primary" aria-hidden="true" />
              Where it's gone
            </h3>
            <p className="mt-1 text-[13.5px] text-muted-foreground">Log each query or submission, and Lucy reminds you when it's time to follow up.</p>
          </div>
          <Button size="sm" onClick={() => setLogging(true)}>
            <Plus />
            Log a submission
          </Button>
        </div>
        {mine.length > 0 ? (
          <>
            <p className="text-sm">
              Sent to {stats.sent} {stats.sent === 1 ? "place" : "places"}
              {stats.waiting > 0 ? `, ${stats.waiting} still waiting` : ""}
              {stats.responseRate !== null ? `. Heard back from ${stats.responseRate}%` : ""}
              {stats.requests > 0 ? `, ${stats.requests} asked for more` : ""}
              {stats.offers > 0 ? `, ${stats.offers} ${stats.offers === 1 ? "offer" : "offers"}` : ""}.
            </p>
            <ul className="m-0 list-none divide-y divide-border/70 p-0">
              {mine.slice(0, 6).map((submission) => {
                const due = WAITING.has(submission.status) && submission.followUpOn !== null && submission.followUpOn <= new Date().toISOString().slice(0, 10)
                return (
                  <li key={submission.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <Link href={`/submissions#${submission.id}`} className="min-w-0 font-medium hover:underline">
                      {submission.recipient || submission.outlet}
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        · {kindOf(submission.kind).label.toLowerCase()} · sent {shortDay(submission.sentOn)}
                      </span>
                    </Link>
                    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", due ? "bg-primary/15 text-primary" : "bg-overlay/10")}>
                      {due ? "Time to follow up" : statusOf(submission.status).label}
                    </span>
                  </li>
                )
              })}
            </ul>
            <Link href="/submissions" className="text-sm font-semibold underline-offset-2 hover:underline">
              Every submission, for all your books
            </Link>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing sent yet.</p>
        )}
      </section>

      <SubmissionDialog
        open={logging}
        onOpenChange={setLogging}
        editing={null}
        projects={[{ id: projectId, name: projectName }]}
        defaultProjectId={projectId}
        onSaved={reload}
      />
    </div>
  )
}
