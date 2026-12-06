"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { ChevronDown, ChevronUp, Download, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  layoutPdf,
  loadPdfLayoutFonts,
  missingCharactersMessage,
  PDF_PAGE,
  PDF_PAGE_DESCRIPTION,
  type PdfLayout,
  type PdfLayoutSource,
} from "@/lib/pdf-layout"
import { cn } from "@/lib/utils"

export interface PagePreviewRequest {
  presetId: string
  presetName: string
  source: PdfLayoutSource
  documentId?: string | null
  page?: number | null
}

interface PagePreviewDialogProps {
  request: PagePreviewRequest | null
  onClose: () => void
  onExport: (request: PagePreviewRequest) => void | Promise<void>
}

// Declared in globals.css from the same font files the PDF embeds.
const PREVIEW_FONT_FAMILY = "Ascrivia PDF Serif"

const loadPreviewFonts = async () => {
  if (typeof document === "undefined" || !document.fonts?.load) return
  await Promise.all([
    document.fonts.load(`400 12px "${PREVIEW_FONT_FAMILY}"`),
    document.fonts.load(`700 12px "${PREVIEW_FONT_FAMILY}"`),
  ])
}

// Shows the pages exactly as PDF export lays them out, before anything is saved.
export function PagePreviewDialog({ request, onClose, onExport }: PagePreviewDialogProps) {
  const [layout, setLayout] = useState<PdfLayout | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageDraft, setPageDraft] = useState("1")
  const [exporting, setExporting] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollFrameRef = useRef(0)

  useEffect(() => {
    if (!request) return
    let cancelled = false
    setLayout(null)
    setError(null)

    Promise.all([loadPdfLayoutFonts(), loadPreviewFonts().catch(() => undefined)])
      .then(([fonts]) => {
        if (cancelled) return
        setLayout(layoutPdf(request.source, fonts, { keepLines: true, checkGlyphs: true }))
      })
      .catch((reason) => {
        if (cancelled) return
        console.error("Could not lay out the page preview:", reason)
        setError(reason instanceof Error ? reason.message : "Could not lay out the pages.")
      })

    return () => {
      cancelled = true
    }
  }, [request])

  const focus = request?.documentId && layout ? layout.documents[request.documentId] : undefined
  const pageCount = layout?.pageCount ?? 0

  // Page turns jump straight to the page, the way PDF viewers do.
  const scrollToPage = useCallback((page: number) => {
    const container = scrollRef.current
    const target = container?.querySelector<HTMLElement>(`[data-preview-page="${page}"]`)
    if (!container || !target) return
    container.scrollTo({ top: Math.max(0, target.offsetTop - 16), behavior: "instant" })
    setCurrentPage(page)
    setPageDraft(String(page))
  }, [])

  // Opens on the page that was asked for, or where the document starts.
  useEffect(() => {
    if (!layout || !request) return
    const documentPages = request.documentId ? layout.documents[request.documentId] : undefined
    const target = Math.min(Math.max(request.page ?? documentPages?.firstPage ?? 1, 1), layout.pageCount)
    const frame = window.requestAnimationFrame(() => scrollToPage(target))
    return () => window.cancelAnimationFrame(frame)
  }, [layout, request, scrollToPage])

  const trackCurrentPage = () => {
    if (scrollFrameRef.current) return
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = 0
      const container = scrollRef.current
      if (!container) return
      const pages = container.querySelectorAll<HTMLElement>("[data-preview-page]")
      const probe = container.scrollTop + container.clientHeight * 0.35
      let low = 0
      let high = pages.length - 1
      let found = 0
      while (low <= high) {
        const middle = (low + high) >> 1
        if (pages[middle].offsetTop <= probe) {
          found = middle
          low = middle + 1
        } else {
          high = middle - 1
        }
      }
      setCurrentPage(found + 1)
      setPageDraft(String(found + 1))
    })
  }

  const goToDraftPage = (event: FormEvent) => {
    event.preventDefault()
    const page = Number.parseInt(pageDraft, 10)
    if (!Number.isFinite(page) || pageCount === 0) return
    scrollToPage(Math.min(Math.max(page, 1), pageCount))
  }

  const handleExport = async () => {
    if (!request) return
    setExporting(true)
    try {
      await onExport(request)
    } finally {
      setExporting(false)
    }
  }

  const missing = layout?.missingCharacters ?? []
  const summary = layout
    ? `${pageCount} ${pageCount === 1 ? "page" : "pages"} · ${request?.presetName ?? "Compile"} · ${PDF_PAGE_DESCRIPTION}`
    : "Laying out the manuscript the way PDF export will."

  return (
    <Dialog open={request !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="page-preview-dialog flex h-[calc(100dvh-1.5rem)] max-h-[1000px] w-[calc(100%-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0"
        data-page-preview="true"
      >
        <DialogHeader className="space-y-1 border-b border-overlay/10 px-5 py-4 pr-12 text-left">
          <DialogTitle>Page preview</DialogTitle>
          <DialogDescription>{summary}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-overlay/10 px-5 py-2">
          <form className="flex items-center gap-1.5" onSubmit={goToDraftPage}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => scrollToPage(Math.max(1, currentPage - 1))}
              disabled={!layout || currentPage <= 1}
              aria-label="Previous page"
            >
              <ChevronUp className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => scrollToPage(Math.min(pageCount, currentPage + 1))}
              disabled={!layout || currentPage >= pageCount}
              aria-label="Next page"
            >
              <ChevronDown className="h-4 w-4" />
            </Button>
            <span className="text-sm text-muted-foreground">Page</span>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={Math.max(pageCount, 1)}
              value={pageDraft}
              onChange={(event) => setPageDraft(event.target.value)}
              className="h-8 w-16 text-center"
              aria-label="Page number"
              disabled={!layout}
            />
            <span className="text-sm text-muted-foreground">of {pageCount || "…"}</span>
          </form>
          <Button type="button" size="sm" onClick={() => void handleExport()} disabled={!layout || missing.length > 0 || exporting}>
            {exporting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
            Export PDF
          </Button>
        </div>

        {missing.length > 0 ? (
          <p className="border-b border-warning/30 bg-warning/10 px-5 py-2 text-xs text-warning-text" role="alert">
            {missingCharactersMessage(missing)}. Replace them to export.
          </p>
        ) : null}

        <div ref={scrollRef} className="page-preview-scroll relative min-h-0 flex-1" onScroll={trackCurrentPage}>
          {error ? (
            <p className="mx-auto max-w-md py-16 text-center text-sm text-muted-foreground" role="alert">
              {error}
            </p>
          ) : !layout ? (
            <p className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" />
              Laying out pages…
            </p>
          ) : (
            layout.pages.map((page, index) => {
              const number = index + 1
              const highlighted = Boolean(focus && number >= focus.firstPage && number <= focus.lastPage)
              return (
                <figure key={number} className={cn("page-preview-page", highlighted && "is-focus")} data-preview-page={number}>
                  <div className="page-preview-sheet">
                    <svg viewBox={`0 0 ${PDF_PAGE.width} ${PDF_PAGE.height}`} role="img" aria-label={`Page ${number}`}>
                      {page.lines.map((line, lineIndex) => (
                        <text
                          key={lineIndex}
                          x={line.x}
                          y={PDF_PAGE.height - line.y}
                          fontSize={line.size}
                          fontWeight={line.weight === "bold" ? 700 : 400}
                        >
                          {line.text}
                        </text>
                      ))}
                    </svg>
                  </div>
                  <figcaption>{number}</figcaption>
                </figure>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
