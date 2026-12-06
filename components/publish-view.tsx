"use client"

// Publish mode: everything that sends the book out of the writing room, in one calm place. It asks first
// where the book is going, and remembers the answer for the book: here, on the circle's shelf; to agents,
// magazines or contests (components/publish/submit-path.tsx); published by the writer themselves; or just
// a file. Drafts can go to a few friends from any of them.

import { useState, type ReactNode } from "react"
import { ArrowLeft, Download, Library, Mail, Printer, Send, TriangleAlert } from "lucide-react"
import { BookCover } from "@/components/lamplight"
import { SendToKindle } from "@/components/publish/send-to-kindle"
import { SubmitPath, type SubmissionExportOptions } from "@/components/publish/submit-path"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { useMediaUrl } from "@/hooks/use-media-url"
import { getCommunity } from "@/lib/cloud/client"
import { CHAPTER_STYLE_OPTIONS, ORNAMENT_OPTIONS, type BookDesign } from "@/lib/book-design"
import { PDF_TRIMS, pdfTrimOf, type PdfTrimId } from "@/lib/compile-pdf"
import { formatRelativeTime } from "@/lib/community/text"
import { COMPILE_OUTPUT_FORMATS, type CompileOutputFormat, type CompilePreset, type PublishPath, type SubmissionPackage } from "@/lib/project-types"
import { UNPUBLISHED_KEEP_DAYS } from "@/lib/grace-periods"
import { WAITING } from "@/lib/submissions"
import { cn } from "@/lib/utils"

const FORMAT_INFO: Record<CompileOutputFormat, { name: string; hint: string }> = {
  docx: { name: "Word", hint: ".docx for editors" },
  pdf: { name: "PDF", hint: "Manuscript or book pages" },
  epub: { name: "EPUB", hint: "For e-readers" },
  markdown: { name: "Markdown", hint: "Plain and portable" },
  html: { name: "Web page", hint: "One .html file" },
  txt: { name: "Plain text", hint: "Just the words" },
}

const MODE_LABELS = {
  full: "the whole book",
  excerpt: "an excerpt",
  unlisted: "an unlisted link",
} as const

interface PublishViewProps {
  projectId: string
  projectName: string
  authorName: string
  coverColor: string
  // The picture on the project's cover, which a first publish starts with.
  coverMediaId: string | null
  wordCount: number
  presets: CompilePreset[]
  presetId: string
  format: CompileOutputFormat
  onPresetChange: (presetId: string) => void
  onFormatChange: (format: CompileOutputFormat) => void
  // A US Letter manuscript, or a print-ready book size (lib/compile-pdf.ts).
  pdfTrim: PdfTrimId
  onPdfTrimChange: (trim: PdfTrimId) => void
  // The project's book design, for book-size PDFs and EPUBs.
  bookDesign: BookDesign | undefined
  onOpenBookDesign: () => void
  onExport: () => void
  // Saves the book before Send to Kindle emails it, since the EPUB is made from the saved copy. False if it couldn't.
  onBeforeSend?: () => Promise<boolean>
  onPreviewPages: () => void
  onEditPresets: () => void
  onOpenLibraryPublish: () => void
  onShare: () => void
  // Where the book is going, remembered with it; undefined asks again.
  publishPath: PublishPath | undefined
  onPublishPathChange: (path: PublishPath | undefined) => void
  // The book's own words, without notes and research, for the manuscript's word count.
  manuscriptWords: number
  submissionPackage: SubmissionPackage | undefined
  onSubmissionPackageChange: (next: SubmissionPackage) => void
  onExportManuscript: (format: "docx" | "pdf", options: SubmissionExportOptions) => Promise<void>
  onExportPiece: (title: string, text: string) => Promise<void>
}

const pathInfo = (circle: string): Record<PublishPath, { title: string; body: string }> => ({
  library: { title: `On ${circle}’s shelf`, body: "Everyone in the circle can find it, follow it and leave notes. They read a copy that changes only when you publish an update." },
  submit: { title: "To agents, magazines and contests", body: "A manuscript in the format they ask for, what goes with it, and a record of where it's gone." },
  self: {
    title: "Publishing it yourself",
    body: "Files for KDP, IngramSpark, Apple Books, Kobo and the rest: a print-ready PDF in a book size and a designed EPUB.",
  },
  file: { title: "Export a file", body: "Word, PDF, EPUB, Markdown, a web page or plain text, for a backup, a printout or a friend." },
})

export function PublishView({
  projectId,
  projectName,
  authorName,
  coverColor,
  coverMediaId,
  wordCount,
  presets,
  presetId,
  format,
  onPresetChange,
  onFormatChange,
  pdfTrim,
  onPdfTrimChange,
  bookDesign,
  onOpenBookDesign,
  onExport,
  onBeforeSend,
  onPreviewPages,
  onEditPresets,
  onOpenLibraryPublish,
  onShare,
  publishPath,
  onPublishPathChange,
  manuscriptWords,
  submissionPackage,
  onSubmissionPackageChange,
  onExportManuscript,
  onExportPiece,
}: PublishViewProps) {
  const path = publishPath
  const circle = useCircleName()
  const PATHS = pathInfo(circle)
  // "Somewhere else" asks a second question: getting published, or publishing it yourself.
  const [elsewhere, setElsewhere] = useState(false)
  // Books out on submission are warned before they go on the shelf.
  const { data: submissions } = useCloudQuery(() => getCommunity().listSubmissions(), [], { collections: ["submissions"], enabled: path === "library" })
  const waiting = (submissions ?? []).filter((submission) => submission.projectId === projectId && WAITING.has(submission.status)).length
  const { data: found } = useCloudQuery(() => getCommunity().getPublishedForProject(projectId), [projectId], { collections: ["published", "unpublished"] })
  // A book unpublished lately can come back with its hearts, notes and followers; it isn't out now.
  const unpublished = found?.unpublishedAt ? found : null
  const published = found && !found.unpublishedAt ? found : null
  const libraryCoverUrl = useMediaUrl(published ? published.coverMediaId : coverMediaId)
  const preset = presets.find((entry) => entry.id === presetId)
  const pages = Math.max(1, Math.round(wordCount / 250))

  const choice = (selected: boolean, onChoose: () => void, icon: ReactNode, title: string, body: string) => (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onChoose}
      className={cn(
        "flex flex-col items-start gap-2 rounded-2xl p-[18px] text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "bg-card shadow-[0_0_0_2px_hsl(var(--spine)),0_10px_24px_-16px_rgb(40_25_10/0.5)] dark:shadow-[0_0_0_2px_hsl(var(--ribbon-final))]" : "bg-secondary shadow-[0_0_0_1px_hsl(var(--border))]",
      )}
    >
      {icon}
      <span className="text-[15px] font-semibold">{title}</span>
      <span className="text-[13px] text-muted-foreground">{body}</span>
    </button>
  )

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-desk">
      <div className="mx-auto flex max-w-[1080px] flex-wrap items-start justify-center gap-8 px-6 pb-16 pt-10">
        <div className="flex min-w-0 flex-[1_1_520px] flex-col gap-6">
          {!path ? (
            <>
              <div>
                <h2 className="font-serif text-[2.1rem] font-medium leading-tight tracking-[-0.01em]">Where should it go?</h2>
                <p className="mt-1.5 max-w-xl text-[15px] text-muted-foreground">
                  Choose where this book is going, and this page gets ready for it. You can change it any time, and nothing leaves your desk until you
                  press the button.
                </p>
              </div>
              <div role="group" aria-label="Where it's going" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {choice(false, () => onPublishPathChange("library"), <Library className="h-[22px] w-[22px]" strokeWidth={1.6} />, `On ${circle}’s shelf`, "Everyone in the circle can find it, follow it and leave notes.")}
                {choice(elsewhere, () => setElsewhere(true), <Send className="h-[22px] w-[22px]" strokeWidth={1.6} />, "Somewhere else", "To agents, magazines or contests, or publishing it yourself.")}
              </div>
              {elsewhere ? (
                <div role="group" aria-label="Where else" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {choice(false, () => onPublishPathChange("submit"), <Mail className="h-[22px] w-[22px]" strokeWidth={1.6} />, "To agents, magazines or contests", "A standard manuscript, your query and synopsis, and where it's gone.")}
                  {choice(false, () => onPublishPathChange("self"), <Printer className="h-[22px] w-[22px]" strokeWidth={1.6} />, "Publishing it myself", "Print-ready files for KDP, IngramSpark, Apple Books and Kobo.")}
                </div>
              ) : null}
              <p className="text-sm text-muted-foreground">
                Just need a file?{" "}
                <button type="button" onClick={() => onPublishPathChange("file")} className="font-semibold text-foreground underline-offset-2 hover:underline">
                  Export it
                </button>
              </p>
            </>
          ) : (
            <div>
              <button
                type="button"
                onClick={() => {
                  setElsewhere(path === "submit" || path === "self")
                  onPublishPathChange(undefined)
                }}
                className="mb-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Change where it's going
              </button>
              <h2 className="font-serif text-[2.1rem] font-medium leading-tight tracking-[-0.01em]">{PATHS[path].title}</h2>
              <p className="mt-1.5 max-w-xl text-[15px] text-muted-foreground">{PATHS[path].body}</p>
            </div>
          )}

          {path === "submit" ? (
            <SubmitPath
              projectId={projectId}
              projectName={projectName}
              published={published ?? null}
              manuscriptWords={manuscriptWords}
              submissionPackage={submissionPackage}
              onSubmissionPackageChange={onSubmissionPackageChange}
              onExportManuscript={onExportManuscript}
              onExportPiece={onExportPiece}
            />
          ) : null}

          {path === "file" || path === "self" ? (
            <section aria-label="Export a file" className="flex flex-col gap-5 rounded-[18px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-6">
              <fieldset className="m-0 border-0 p-0">
                <legend className="mb-2.5 text-[13.5px] font-semibold">Format</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {COMPILE_OUTPUT_FORMATS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={format === option}
                      onClick={() => onFormatChange(option)}
                      className={cn(
                        "flex min-h-[60px] flex-col items-start justify-center gap-0.5 rounded-xl px-3 py-2 text-left transition-shadow",
                        format === option ? "bg-card shadow-[0_0_0_1.5px_hsl(var(--spine))] dark:shadow-[0_0_0_1.5px_hsl(var(--ribbon-final))]" : "bg-secondary hover:bg-secondary/70",
                      )}
                    >
                      <span className="font-semibold">{FORMAT_INFO[option].name}</span>
                      <span className="text-xs text-muted-foreground">{FORMAT_INFO[option].hint}</span>
                    </button>
                  ))}
                </div>
              </fieldset>

              {format === "pdf" ? (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="publish-page-size" className="text-[13.5px] font-semibold">
                    Page size
                  </label>
                  <Select value={pdfTrim} onValueChange={(value) => onPdfTrimChange(value as PdfTrimId)}>
                    <SelectTrigger id="publish-page-size" className="h-11">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PDF_TRIMS.map((trim) => (
                        <SelectItem key={trim.id} value={trim.id}>
                          {trim.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[13px] text-muted-foreground">
                    Book sizes are print-ready for KDP and IngramSpark: mirrored margins with the wider one at the spine, page numbers, and chapters on right-hand pages.
                  </p>
                </div>
              ) : null}

              {format === "epub" || (format === "pdf" && pdfTrimOf(pdfTrim).print) ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-secondary/70 px-3.5 py-3">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-semibold">Book design</p>
                    <p className="text-[13px] text-muted-foreground">
                      {bookDesign?.enabled
                        ? `${CHAPTER_STYLE_OPTIONS.find((option) => option.id === bookDesign.chapterStyle)?.label ?? "Classic"} chapters, ${(ORNAMENT_OPTIONS.find((option) => option.id === bookDesign.ornament)?.label ?? "an ornament").toLowerCase()} between scenes${bookDesign.dropCaps ? ", drop caps" : ""}${bookDesign.front.titlePage ? ", a title page" : ""}.`
                        : "Chapter openings, scene ornaments, drop caps, a title page, copyright, dedication and contents."}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={onOpenBookDesign}>
                    {bookDesign ? "Edit the design" : "Design the book"}
                  </Button>
                </div>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <label htmlFor="publish-preset" className="text-[13.5px] font-semibold">
                  Preset
                </label>
                <Select value={presetId} onValueChange={onPresetChange}>
                  <SelectTrigger id="publish-preset" className="h-11">
                    <SelectValue placeholder="Choose a preset" />
                  </SelectTrigger>
                  <SelectContent>
                    {presets.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[13px] text-muted-foreground">
                  {preset?.description ? `${preset.description} ` : ""}
                  <button type="button" onClick={onEditPresets} className="font-semibold text-foreground underline-offset-2 hover:underline">
                    Edit presets and section layouts
                  </button>
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <span className="text-[13px] text-muted-foreground">
                  {wordCount.toLocaleString()} words · about {pages.toLocaleString()} {pages === 1 ? "page" : "pages"}
                </span>
                <div className="flex flex-wrap gap-2">
                  {format === "pdf" ? (
                    <Button variant="outline" onClick={onPreviewPages}>
                      Preview pages
                    </Button>
                  ) : null}
                  {format === "epub" ? <SendToKindle projectId={projectId} bookTitle={projectName} beforeSend={onBeforeSend} /> : null}
                  <Button variant="bookcloth" onClick={onExport}>
                    <Download />
                    Download {FORMAT_INFO[format].name}
                  </Button>
                </div>
              </div>
            </section>
          ) : null}

          {path === "library" && waiting > 0 ? (
            <p className="flex items-start gap-2 rounded-xl bg-ribbon-draft/15 px-3.5 py-3 text-sm">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                This book is out with {waiting} {waiting === 1 ? "agent or magazine" : "agents or magazines"} right now. Some magazines, contests and agents
                want work nobody has read yet. While it’s out, an unlisted link is the safer way to share it here.
              </span>
            </p>
          ) : null}

          {path === "library" ? (
            <section aria-label="Publish to the shelf" className="flex flex-col gap-4 rounded-[18px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-6">
              {published ? (
                <>
                  <p className="text-[15px]">
                    <span className="font-semibold">{published.title}</span> is on the shelf as {MODE_LABELS[published.mode]}, published{" "}
                    {formatRelativeTime(published.publishedAt)}
                    {published.updateCount > 0 ? ` and updated ${published.updateCount === 1 ? "once" : `${published.updateCount} times`}` : ""}.
                  </p>
                  <p className="text-[13.5px] text-muted-foreground">
                    Readers see a frozen copy. Your edits stay private until you publish an update, and your followers hear about it.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={onOpenLibraryPublish}>Publish an update</Button>
                    <Button variant="outline" asChild>
                      <a href={`/books/${published.id}`}>See the book page</a>
                    </Button>
                  </div>
                </>
              ) : unpublished ? (
                <>
                  <p className="text-[15px]">
                    <span className="font-semibold">{unpublished.title}</span> came off the shelf {formatRelativeTime(unpublished.unpublishedAt!)}.
                  </p>
                  <p className="text-[13.5px] text-muted-foreground">
                    Publish it again by {new Date(Date.parse(unpublished.unpublishedAt!) + UNPUBLISHED_KEEP_DAYS * 86_400_000).toLocaleDateString(undefined, { month: "long", day: "numeric" })}{" "}
                    and it comes back with its {unpublished.hearts.length} {unpublished.hearts.length === 1 ? "heart" : "hearts"}, reader notes and followers. After that,
                    they&apos;re gone for good and publishing starts a new book page.
                  </p>
                  <div>
                    <Button onClick={onOpenLibraryPublish}>Publish it again</Button>
                  </div>
                </>
              ) : (
                <>
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {[
                      ["The whole book", "On the shelf for everyone in the circle to read."],
                      ["As you write", "Add chapters to a book that’s out, whenever you like. Your followers hear about each update."],
                      ["An excerpt", "Only the first chapters, so the rest stays yours."],
                      ["Unlisted", "Not on the shelf; only people in the circle with the link can read it."],
                    ].map(([title, body]) => (
                      <li key={title} className="rounded-xl px-3.5 py-3 shadow-[0_0_0_1px_hsl(var(--border))]">
                        <span className="block font-semibold">{title}</span>
                        <span className="block text-[13px] text-muted-foreground">{body}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="rounded-xl bg-secondary px-3.5 py-3 text-[13px] text-muted-foreground">
                    You can unpublish at any time. Your drafts, notes and snapshots never leave your desk; only the chapters you publish do.
                  </p>
                  <div>
                    <Button onClick={onOpenLibraryPublish}>Set up the book page</Button>
                  </div>
                </>
              )}
            </section>
          ) : null}

          <button
            type="button"
            onClick={onShare}
            className="flex items-center gap-3.5 rounded-[18px] px-5 py-4 text-left shadow-[inset_0_0_0_1px_hsl(var(--border))] transition-colors hover:bg-card"
          >
            <Send className="h-5 w-5 shrink-0 text-primary" strokeWidth={1.7} />
            <span>
              <span className="block font-semibold">Not ready for everyone?</span>
              <span className="block text-[13.5px] text-muted-foreground">Share drafts with a few people in the circle and let them leave notes.</span>
            </span>
          </button>
        </div>

        <aside aria-label="Preview" className="flex w-full max-w-[340px] flex-col items-center gap-4 rounded-[20px] bg-secondary px-6 py-7">
          <div className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {path === "library" ? "How it appears on the shelf" : "Title page"}
          </div>
          <BookCover
            size="lg"
            color={published?.coverColor ?? coverColor}
            imageUrl={path === "library" ? libraryCoverUrl : null}
            title={published?.title ?? projectName}
            author={authorName}
            kicker="A book"
            className="w-[230px] !h-[340px]"
          />
          {published ? (
            <p className="text-center text-[13px] text-muted-foreground">Change the cover, blurb and genres from “Publish an update”.</p>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
