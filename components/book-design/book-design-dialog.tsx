"use client"

// Book design: how the finished book looks in print and as an ebook. Settings on one side, and
// on the other the book itself, typeset exactly as the PDF will print it, two facing pages at a time.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react"
import { BookPageSvg } from "@/components/book-design/book-page-svg"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  CHAPTER_NUMBERING_OPTIONS,
  CHAPTER_STYLE_OPTIONS,
  cloneBookDesign,
  DEFAULT_BOOK_DESIGN,
  ORNAMENT_OPTIONS,
  type BookDesign,
  type ChapterNumbering,
  type OrnamentId,
} from "@/lib/book-design"
import { ORNAMENT_BOX, ORNAMENT_SHAPES } from "@/lib/book-ornaments"
import { settleBook, type BookLayout } from "@/lib/book-typeset"
import { bookFonts, bookTypesetInput } from "@/lib/compile-book-pdf"
import { bookPageSpec, PDF_TRIMS, pdfTrimOf, type PdfTrimId } from "@/lib/compile-pdf"
import type { CompileBundle } from "@/lib/compile-pipeline"
import { loadBookLayoutFonts, missingCharactersMessage, type PdfPageSpec } from "@/lib/pdf-layout"
import { cn } from "@/lib/utils"

const PRINT_TRIMS = PDF_TRIMS.filter((trim) => trim.print)

interface BookDesignDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  design: BookDesign | undefined
  onSave: (design: BookDesign) => void
  // The book as compiled now: its title, preset and sections.
  getBundle: () => Pick<CompileBundle, "title" | "preset" | "segments">
  // Whose name goes on the book when the design doesn't give one.
  fallbackAuthor: string
  trim: PdfTrimId
  onTrimChange: (trim: PdfTrimId) => void
}

function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-semibold">
        {label}
      </label>
      {children}
      {hint ? <p className="text-[12px] text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1">
      <label htmlFor={id} className="min-w-0">
        <span className="block text-[13.5px] font-medium">{label}</span>
        {hint ? <span className="block text-[12px] text-muted-foreground">{hint}</span> : null}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

function OrnamentSwatch({ id }: { id: OrnamentId }) {
  if (id === "space") return <span className="inline-block w-10 text-center text-xs text-muted-foreground">—</span>
  return (
    <svg viewBox={`0 0 ${ORNAMENT_BOX.width} ${ORNAMENT_BOX.height}`} className="h-3.5 w-14 text-foreground" aria-hidden="true">
      {ORNAMENT_SHAPES[id].map((shape, index) =>
        shape.fill ? (
          <path key={index} d={shape.d} fill="currentColor" />
        ) : (
          <path key={index} d={shape.d} fill="none" stroke="currentColor" strokeWidth={shape.stroke ?? 1} strokeLinecap="round" />
        ),
      )}
    </svg>
  )
}

export function BookDesignDialog({ open, onOpenChange, design, onSave, getBundle, fallbackAuthor, trim, onTrimChange }: BookDesignDialogProps) {
  const [draft, setDraft] = useState<BookDesign>(() => cloneBookDesign(design ?? DEFAULT_BOOK_DESIGN))
  const [layout, setLayout] = useState<{ layout: BookLayout; spec: PdfPageSpec } | null>(null)
  const [laying, setLaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [spread, setSpread] = useState(0)
  const getBundleRef = useRef(getBundle)
  getBundleRef.current = getBundle
  const previewTrim = pdfTrimOf(trim).print ? trim : "6x9"

  // Opening starts from the saved design, or the default the first time.
  useEffect(() => {
    if (!open) return
    setDraft(cloneBookDesign(design ?? DEFAULT_BOOK_DESIGN))
    setSpread(0)
  }, [open, design])

  const bundle = useMemo(() => (open ? getBundleRef.current() : null), [open])
  const author = draft.author.trim() || fallbackAuthor.trim()

  // Typesets the whole book a moment after the last change.
  useEffect(() => {
    if (!open || !bundle) return
    let cancelled = false
    setLaying(true)
    const timer = window.setTimeout(() => {
      Promise.all([
        loadBookLayoutFonts(),
        typeof document !== "undefined" && document.fonts?.load
          ? Promise.all(
              ['400 12px "Ascrivia PDF Serif"', '700 12px "Ascrivia PDF Serif"', 'italic 400 12px "Ascrivia PDF Serif"', 'italic 700 12px "Ascrivia PDF Serif"'].map((font) => document.fonts.load(font)),
            ).catch(() => undefined)
          : Promise.resolve(),
      ])
        .then(([fonts]) => {
          if (cancelled) return
          const trimSize = pdfTrimOf(previewTrim)
          const result = settleBook(bookTypesetInput(bundle, { ...draft, enabled: true }, author), bookFonts(fonts), (pageCount) => bookPageSpec(trimSize, pageCount))
          setLayout(result)
          setError(result.layout.missingCharacters.length > 0 ? missingCharactersMessage(result.layout.missingCharacters) : null)
        })
        .catch((reason: unknown) => {
          if (!cancelled) setError(reason instanceof Error ? reason.message : "Couldn't set the pages.")
        })
        .finally(() => {
          if (!cancelled) setLaying(false)
        })
    }, 220)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, bundle, draft, author, previewTrim])

  const pages = useMemo(() => layout?.layout.pages ?? [], [layout])
  // Facing pages: the first page stands alone on the right, as in a printed book.
  const spreadCount = Math.floor(pages.length / 2) + 1
  const shownSpread = Math.min(spread, Math.max(0, spreadCount - 1))
  const leftPage = shownSpread === 0 ? null : (pages[shownSpread * 2 - 1] ?? null)
  const rightPage = pages[shownSpread * 2] ?? null
  const spreadOf = (pageNumber: number) => Math.floor(pageNumber / 2)

  const jumps = useMemo(() => {
    const list: { label: string; page: number }[] = []
    if (pages.length === 0) return list
    list.push({ label: "Title", page: 1 })
    const contents = layout?.layout.contents ?? []
    const contentsPage = layout?.layout.contentsPage
    if (contentsPage) list.push({ label: "Contents", page: contentsPage })
    if (contents[0]) list.push({ label: "First chapter", page: contents[0].page })
    const sceneBreak = pages.find((entry) => entry.role === "body" && entry.ops.some((op) => op.kind === "ornament"))
    if (sceneBreak) list.push({ label: "Scene break", page: sceneBreak.number })
    list.push({ label: "End", page: pages.length })
    return list
  }, [pages, layout])

  const update = (patch: Partial<BookDesign>) => setDraft((current) => ({ ...current, ...patch }))
  const updateFront = (patch: Partial<BookDesign["front"]>) => setDraft((current) => ({ ...current, front: { ...current.front, ...patch } }))
  const updateBack = (patch: Partial<BookDesign["back"]>) => setDraft((current) => ({ ...current, back: { ...current.back, ...patch } }))

  const spec = layout?.spec ?? bookPageSpec(pdfTrimOf(previewTrim), 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(92dvh,860px)] w-[calc(100%-1rem)] max-w-[1180px] flex-col gap-0 overflow-y-auto p-0 sm:flex-row sm:overflow-hidden">
        <div className="flex w-full flex-col border-b border-border sm:min-h-0 sm:w-[400px] sm:shrink-0 sm:border-b-0 sm:border-r">
          <DialogHeader className="px-5 pb-3 pt-5 text-left">
            <DialogTitle className="font-serif text-[1.5rem] font-medium">Book design</DialogTitle>
            <DialogDescription>How the finished book looks, in a print-ready PDF and as an EPUB. The preview is the PDF, page for page.</DialogDescription>
          </DialogHeader>
          <div className="px-5 pb-5 sm:min-h-0 sm:flex-1 sm:overflow-y-auto">
            <Toggle id="design-enabled" label="Use this design when exporting" hint="Off: book sizes and EPUBs come out plain." checked={draft.enabled} onChange={(enabled) => update({ enabled })} />
            <Tabs defaultValue="look" className="mt-3">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="look">Look</TabsTrigger>
                <TabsTrigger value="front">Front</TabsTrigger>
                <TabsTrigger value="back">Back</TabsTrigger>
              </TabsList>

              <TabsContent value="look" className="mt-4 flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Author" htmlFor="design-author">
                    <Input id="design-author" value={draft.author} placeholder={fallbackAuthor || "Your name"} onChange={(event) => update({ author: event.target.value })} />
                  </Field>
                  <Field label="Subtitle" htmlFor="design-subtitle">
                    <Input id="design-subtitle" value={draft.subtitle} placeholder="A Novel" onChange={(event) => update({ subtitle: event.target.value })} />
                  </Field>
                </div>
                <fieldset className="m-0 border-0 p-0">
                  <legend className="mb-2 text-[13px] font-semibold">Chapter openings</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {CHAPTER_STYLE_OPTIONS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={draft.chapterStyle === option.id}
                        onClick={() => update({ chapterStyle: option.id })}
                        className={cn(
                          "flex flex-col items-start gap-0.5 rounded-xl px-3 py-2.5 text-left transition-shadow",
                          draft.chapterStyle === option.id ? "bg-card shadow-[0_0_0_1.5px_hsl(var(--spine))] dark:shadow-[0_0_0_1.5px_hsl(var(--ribbon-final))]" : "bg-secondary hover:bg-secondary/70",
                        )}
                      >
                        <span className="text-[13.5px] font-semibold">{option.label}</span>
                        <span className="text-[11.5px] leading-snug text-muted-foreground">{option.hint}</span>
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div className="grid grid-cols-2 gap-3">
                  <Field label="Chapter numbers" htmlFor="design-numbering">
                    <Select value={draft.chapterNumbering} onValueChange={(value) => update({ chapterNumbering: value as ChapterNumbering })}>
                      <SelectTrigger id="design-numbering">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CHAPTER_NUMBERING_OPTIONS.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Scene breaks" htmlFor="design-ornament">
                    <Select value={draft.ornament} onValueChange={(value) => update({ ornament: value as OrnamentId })}>
                      <SelectTrigger id="design-ornament">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ORNAMENT_OPTIONS.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            <span className="flex items-center gap-2">
                              <OrnamentSwatch id={option.id} />
                              {option.label}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                <Field label="Paragraphs" htmlFor="design-paragraphs">
                  <Select value={draft.paragraphs} onValueChange={(value) => update({ paragraphs: value as BookDesign["paragraphs"] })}>
                    <SelectTrigger id="design-paragraphs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="indented">Indented, as novels are</SelectItem>
                      <SelectItem value="spaced">A space between, no indent</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>

                <div className="flex flex-col divide-y divide-border/60">
                  <Toggle id="design-drop" label="Drop caps" hint="A large first letter, three lines deep" checked={draft.dropCaps} onChange={(dropCaps) => update({ dropCaps })} />
                  <Toggle id="design-leadin" label="First words in small capitals" checked={draft.leadIn} onChange={(leadIn) => update({ leadIn })} />
                  <Toggle id="design-justify" label="Justified" hint="Lines meet both margins" checked={draft.justify} onChange={(justify) => update({ justify })} />
                  <Toggle id="design-heads" label="Running heads" hint="Your name over left pages, the title over right ones" checked={draft.runningHeads} onChange={(runningHeads) => update({ runningHeads })} />
                  <Toggle id="design-recto" label="Chapters open on right-hand pages" hint="Print only" checked={draft.chaptersOnRight} onChange={(chaptersOnRight) => update({ chaptersOnRight })} />
                  <Toggle id="design-scenes" label="Scene titles" hint="Print each scene's binder title above it" checked={draft.sceneTitles} onChange={(sceneTitles) => update({ sceneTitles })} />
                  <Toggle id="design-smart" label="Curly quotes and dashes" hint={'"--" prints as an em dash, "..." as an ellipsis'} checked={draft.smartPunctuation} onChange={(smartPunctuation) => update({ smartPunctuation })} />
                </div>
              </TabsContent>

              <TabsContent value="front" className="mt-4 flex flex-col gap-4">
                <Toggle id="design-title-page" label="Title page" hint="The title, subtitle, your name and the publisher" checked={draft.front.titlePage} onChange={(titlePage) => updateFront({ titlePage })} />
                <Field label="Publisher or imprint" htmlFor="design-publisher">
                  <Input id="design-publisher" value={draft.front.publisher} placeholder="Optional" onChange={(event) => updateFront({ publisher: event.target.value })} />
                </Field>
                <Toggle id="design-copyright" label="Copyright page" hint="On the back of the title page" checked={draft.front.copyright} onChange={(copyright) => updateFront({ copyright })} />
                {draft.front.copyright ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Year" htmlFor="design-year">
                      <Input id="design-year" inputMode="numeric" value={draft.front.copyrightYear} placeholder={String(new Date().getFullYear())} onChange={(event) => updateFront({ copyrightYear: event.target.value })} />
                    </Field>
                    <Field label="Copyright holder" htmlFor="design-holder">
                      <Input id="design-holder" value={draft.front.copyrightHolder} placeholder={author || "The author"} onChange={(event) => updateFront({ copyrightHolder: event.target.value })} />
                    </Field>
                    <Field label="ISBN, print" htmlFor="design-isbn-print">
                      <Input id="design-isbn-print" value={draft.front.isbnPrint} placeholder="978-…" onChange={(event) => updateFront({ isbnPrint: event.target.value })} />
                    </Field>
                    <Field label="ISBN, ebook" htmlFor="design-isbn-ebook">
                      <Input id="design-isbn-ebook" value={draft.front.isbnEbook} placeholder="978-…" onChange={(event) => updateFront({ isbnEbook: event.target.value })} />
                    </Field>
                    <div className="col-span-2">
                      <Field label="Edition" htmlFor="design-edition">
                        <Input id="design-edition" value={draft.front.edition} placeholder="First edition, 2026" onChange={(event) => updateFront({ edition: event.target.value })} />
                      </Field>
                    </div>
                    <div className="col-span-2">
                      <Field label="More for the copyright page" hint="Credits, a disclaimer, permissions. One line each." htmlFor="design-notes">
                        <Textarea id="design-notes" rows={3} value={draft.front.copyrightNotes} placeholder="This is a work of fiction. Names, characters, places and incidents are products of the author's imagination." onChange={(event) => updateFront({ copyrightNotes: event.target.value })} />
                      </Field>
                    </div>
                  </div>
                ) : null}
                <Field label="Dedication" htmlFor="design-dedication">
                  <Textarea id="design-dedication" rows={2} value={draft.front.dedication} placeholder="For…" onChange={(event) => updateFront({ dedication: event.target.value })} />
                </Field>
                <Field label="Epigraph" htmlFor="design-epigraph">
                  <Textarea id="design-epigraph" rows={3} value={draft.front.epigraph} placeholder="A quotation to open the book" onChange={(event) => updateFront({ epigraph: event.target.value })} />
                </Field>
                {draft.front.epigraph.trim() ? (
                  <Field label="Epigraph from" htmlFor="design-epigraph-source">
                    <Input id="design-epigraph-source" value={draft.front.epigraphSource} placeholder="Who said it, and where" onChange={(event) => updateFront({ epigraphSource: event.target.value })} />
                  </Field>
                ) : null}
                <Toggle id="design-contents" label="Contents" hint="With page numbers in print; e-readers link each chapter" checked={draft.front.contents} onChange={(contents) => updateFront({ contents })} />
                <p className="text-[12px] text-muted-foreground">Front matter pages in your binder (a foreword, a map, a note) print after these, in binder order.</p>
              </TabsContent>

              <TabsContent value="back" className="mt-4 flex flex-col gap-4">
                <Field label="Acknowledgments" htmlFor="design-thanks">
                  <Textarea id="design-thanks" rows={4} value={draft.back.acknowledgments} onChange={(event) => updateBack({ acknowledgments: event.target.value })} />
                </Field>
                <Field label="About the author" htmlFor="design-about">
                  <Textarea id="design-about" rows={4} value={draft.back.aboutAuthor} onChange={(event) => updateBack({ aboutAuthor: event.target.value })} />
                </Field>
                <Field label="Also by you" hint="One title on each line." htmlFor="design-also">
                  <Textarea id="design-also" rows={3} value={draft.back.alsoBy} onChange={(event) => updateBack({ alsoBy: event.target.value })} />
                </Field>
                <p className="text-[12px] text-muted-foreground">Back matter pages in your binder print before these.</p>
              </TabsContent>
            </Tabs>
          </div>
          <div className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t border-border bg-card px-5 py-3 sm:static">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                onSave(draft)
                onOpenChange(false)
              }}
            >
              Save design
            </Button>
          </div>
        </div>

        <div className="flex min-h-[420px] min-w-0 flex-1 flex-col bg-desk sm:min-h-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 py-2.5 pl-4 pr-12">
            <Select value={previewTrim} onValueChange={(value) => onTrimChange(value as PdfTrimId)}>
              <SelectTrigger className="h-9 w-[190px]" aria-label="Book size">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRINT_TRIMS.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label.replace(/^Book, /, "")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex flex-wrap gap-1">
              {jumps.map((jump) => (
                <button
                  key={jump.label}
                  type="button"
                  onClick={() => setSpread(spreadOf(jump.page))}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors",
                    spreadOf(jump.page) === shownSpread ? "bg-card shadow-[0_0_0_1px_hsl(var(--border))]" : "text-muted-foreground hover:bg-card/70 hover:text-foreground",
                  )}
                >
                  {jump.label}
                </button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-1 text-[12.5px] tabular-nums text-muted-foreground">
              {laying ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-label="Setting the pages" /> : null}
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Previous pages" disabled={shownSpread === 0} onClick={() => setSpread(shownSpread - 1)}>
                <ChevronLeft />
              </Button>
              <span aria-live="polite">
                {pages.length === 0 ? "…" : leftPage && rightPage ? `${leftPage.number}–${rightPage.number}` : `${(rightPage ?? leftPage)?.number ?? ""}`} of {pages.length}
              </span>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Next pages" disabled={shownSpread >= spreadCount - 1} onClick={() => setSpread(shownSpread + 1)}>
                <ChevronRight />
              </Button>
            </div>
          </div>
          {error ? <p className="mx-4 mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-[13px] text-destructive-text">{error}</p> : null}
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-8">
            <div className="grid w-full max-w-[760px] grid-cols-2 gap-0">
              <div className={cn(!leftPage && "invisible")}>
                <BookPageSvg page={leftPage} spec={spec} className="rounded-l-[3px]" />
              </div>
              <div className={cn(!rightPage && "invisible")}>
                <BookPageSvg page={rightPage} spec={spec} className="rounded-r-[3px]" />
              </div>
            </div>
          </div>
          <p className="px-4 pb-3 text-center text-[12px] text-muted-foreground">The EPUB follows the same design. E-readers choose their own type and page size, so its pages break wherever the reader&rsquo;s screen ends.</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
