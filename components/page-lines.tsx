"use client"

import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react"
import type { Editor } from "@tiptap/react"
import type { Transaction } from "@tiptap/pm/state"
import type { Mappable } from "@tiptap/pm/transform"
import type { EditorView } from "@tiptap/pm/view"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import type { ManuscriptPagination } from "@/hooks/use-manuscript-pagination"
import { PDF_PAGE_DESCRIPTION, type PdfDocumentPages } from "@/lib/pdf-layout"
import {
  pageAtPosition,
  pageStartsForEditor,
  positionForPage,
  readEditorBlocks,
  type EditorPageStart,
} from "@/lib/page-positions"

export interface PageLinesContextValue {
  pagination: ManuscriptPagination | null
  failed: boolean
  showPageLines: boolean
  onShowPageLinesChange: (show: boolean) => void
  onPreviewPages: (target: { documentId: string; page: number }) => void
  // Print layout: each document on the PDF's own sheets (components/page-view.tsx).
  pageView: boolean
  onPageViewChange: (on: boolean) => void
}

export const PageLinesContext = createContext<PageLinesContextValue | null>(null)

export const usePageLinesContext = () => useContext(PageLinesContext)

// Page starts for one editor. They follow edits between layouts so the lines move with the text.
export class PageStartStore {
  starts: EditorPageStart[] = []
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  replace(starts: EditorPageStart[]) {
    this.starts = starts
    this.emit()
  }

  map(mapping: Mappable) {
    if (this.starts.length === 0) return
    this.starts = this.starts.map((start) => ({
      ...start,
      pos: mapping.map(start.pos),
      previousEnd: start.previousEnd === null ? null : mapping.map(start.previousEnd),
    }))
    this.emit()
  }

  private emit() {
    this.listeners.forEach((listener) => listener())
  }
}

const syncWithLayout = (editor: Editor, pages: PdfDocumentPages | null, store: PageStartStore) => {
  if (editor.isDestroyed) return
  if (!pages || !pages.textIncluded) {
    if (store.starts.length > 0) store.replace([])
    return
  }
  // A stale layout leaves the mapped starts alone until the next one arrives.
  const starts = pageStartsForEditor(readEditorBlocks(editor.state.doc), pages)
  if (starts) store.replace(starts)
}

// Rechecks against the last layout once typing pauses, which also recovers from whole-document replacements.
const RECHECK_DELAY_MS = 200

export function usePageStarts(editor: Editor | null, pages: PdfDocumentPages | null): PageStartStore {
  const store = useMemo(() => new PageStartStore(), [])
  const pagesRef = useRef(pages)

  useEffect(() => {
    pagesRef.current = pages
    if (editor) syncWithLayout(editor, pages, store)
  }, [editor, pages, store])

  useEffect(() => {
    if (!editor) return
    let timer = 0
    const handleTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return
      store.map(transaction.mapping)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => syncWithLayout(editor, pagesRef.current, store), RECHECK_DELAY_MS)
    }
    editor.on("transaction", handleTransaction)
    return () => {
      editor.off("transaction", handleTransaction)
      window.clearTimeout(timer)
    }
  }, [editor, store])

  return store
}

interface PageMarker {
  // A label alone sits beside a manual page break, which draws its own rule.
  kind: "line" | "label"
  page: number
  y: number
}

interface MarkerLayout {
  markers: PageMarker[]
  labels: boolean
  firstLabelTop: number
}

// Labels sit in the right margin, so they only show when the sheet has one.
const LABEL_MARGIN_PX = 52

const clampPosition = (view: EditorView, pos: number) => Math.max(0, Math.min(pos, view.state.doc.content.size))

// The manual page break that ends the page before `pos`, if one sits directly above its block.
const breakRuleAbove = (view: EditorView, pos: number): DOMRect | null => {
  const $pos = view.state.doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const index = $pos.index(depth - 1)
    if (index === 0) continue
    const previous = $pos.node(depth - 1).child(index - 1)
    if (previous.type.name !== "pageBreak") return null
    const dom = view.nodeDOM($pos.before(depth) - previous.nodeSize)
    return dom instanceof HTMLElement ? dom.getBoundingClientRect() : null
  }
  return null
}

// Half the leading around a line, so a boundary inside a paragraph lands between lines of text.
const halfLeading = (view: EditorView, pos: number, rect: { top: number; bottom: number }) => {
  const { node } = view.domAtPos(pos)
  const element = node instanceof HTMLElement ? node : node.parentElement
  const lineHeight = element ? Number.parseFloat(getComputedStyle(element).lineHeight) : Number.NaN
  if (!Number.isFinite(lineHeight)) return 3
  return Math.max(2, (lineHeight - (rect.bottom - rect.top)) / 2)
}

const measureMarkers = (editor: Editor, starts: EditorPageStart[], container: HTMLElement): MarkerLayout => {
  const view = editor.view
  const box = container.getBoundingClientRect()
  const sheet = view.dom.parentElement
  const sheetStyle = sheet ? getComputedStyle(sheet) : null
  const labels = sheetStyle ? Number.parseFloat(sheetStyle.paddingRight) >= LABEL_MARGIN_PX : false
  const firstLabelTop = sheet && sheetStyle ? sheet.getBoundingClientRect().top - box.top + Number.parseFloat(sheetStyle.paddingTop) / 2 : 0
  const markers: PageMarker[] = []

  for (const start of starts) {
    try {
      const pos = clampPosition(view, start.pos)
      const after = view.coordsAtPos(pos, 1)

      if (start.afterBreak) {
        const rule = breakRuleAbove(view, pos)
        const y = rule ? rule.top + rule.height / 2 : after.top - 8
        markers.push({ kind: "label", page: start.page, y: y - box.top })
        continue
      }

      if (start.blockStart) {
        // The very top of the document already shows its first page.
        if (start.previousEnd === null) continue
        const before = view.coordsAtPos(clampPosition(view, start.previousEnd), -1)
        markers.push({ kind: "line", page: start.page, y: (before.bottom + after.top) / 2 - box.top })
        continue
      }

      const before = view.coordsAtPos(pos, -1)
      if (before.bottom <= after.top + 1) {
        markers.push({ kind: "line", page: start.page, y: (before.bottom + after.top) / 2 - box.top })
        continue
      }

      // The editor wraps lines differently from the PDF, so the page can start partway along this line.
      // The rule goes above or below it, whichever leaves fewer words on the wrong side.
      const leading = halfLeading(view, pos, after)
      const column = view.dom.getBoundingClientRect()
      const share = (after.left - column.left) / Math.max(1, column.width)
      const y = share < 0.5 ? after.top - leading : after.bottom + leading
      markers.push({ kind: "line", page: start.page, y: y - box.top })
    } catch {
      // Positions can briefly point past the end while a document is being replaced.
    }
  }

  return { markers, labels, firstLabelTop }
}

interface PageLinesOverlayProps {
  editor: Editor
  store: PageStartStore
  firstPage: number
  containerRef: RefObject<HTMLDivElement | null>
}

export function PageLinesOverlay({ editor, store, firstPage, containerRef }: PageLinesOverlayProps) {
  const [layout, setLayout] = useState<MarkerLayout>({ markers: [], labels: false, firstLabelTop: 0 })

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let frame = 0
    const measure = () => {
      frame = 0
      if (editor.isDestroyed) return
      setLayout(measureMarkers(editor, store.starts, container))
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }

    schedule()
    const unsubscribe = store.subscribe(schedule)
    editor.on("update", schedule)
    const observer = new ResizeObserver(schedule)
    observer.observe(container)
    observer.observe(editor.view.dom)
    window.addEventListener("resize", schedule)

    return () => {
      window.cancelAnimationFrame(frame)
      unsubscribe()
      editor.off("update", schedule)
      observer.disconnect()
      window.removeEventListener("resize", schedule)
    }
  }, [editor, store, containerRef])

  return (
    <div className="page-lines" aria-hidden="true" data-page-lines="true">
      {layout.labels ? (
        <span className="page-line-label" style={{ top: layout.firstLabelTop }}>
          Page {firstPage}
        </span>
      ) : null}
      {layout.markers.map((marker, index) => (
        <Fragment key={`${marker.page}-${index}`}>
          {marker.kind === "line" ? <div className="page-line" style={{ top: marker.y }} data-page-line={marker.page} /> : null}
          {layout.labels ? (
            <span className="page-line-label" style={{ top: marker.y }}>
              Page {marker.page}
            </span>
          ) : null}
        </Fragment>
      ))}
    </div>
  )
}

interface PageStatusProps {
  editor: Editor | null
  store: PageStartStore
  documentId: string
  pages: PdfDocumentPages | null
  estimatedPages: number
  scrollContainerRef: RefObject<HTMLDivElement | null>
  onGoToPosition: (pos: number | "start") => void
  // Whether this editor can show Print layout (not on a phone), and whether it does now. In it
  // `pages` gives the sheets' page numbers and `pageCount` the manuscript's.
  pageViewAvailable?: boolean
  pageViewActive?: boolean
  pageCount?: number
}

// The page count in the status bar, and the page options behind it.
export function PageStatus({
  editor,
  store,
  documentId,
  pages,
  estimatedPages,
  scrollContainerRef,
  onGoToPosition,
  pageViewAvailable = false,
  pageViewActive = false,
  pageCount,
}: PageStatusProps) {
  const context = usePageLinesContext()
  const estimate = <span>~{estimatedPages} {estimatedPages === 1 ? "page" : "pages"}</span>

  if (!context || (context.failed && !context.pagination)) return estimate
  if (!context.pagination) return <span data-page-status="counting">Counting pages…</span>
  if (!pages || !pages.textIncluded) {
    return (
      <span data-page-status="excluded" title="This document's text is left out of the compile, so it has no PDF pages.">
        Not in compile
      </span>
    )
  }
  if (!editor) return null

  return (
    <PageIndicator
      editor={editor}
      store={store}
      documentId={documentId}
      pages={pages}
      context={context}
      pagination={context.pagination}
      pageCount={pageCount ?? context.pagination.pageCount}
      scrollContainerRef={scrollContainerRef}
      onGoToPosition={onGoToPosition}
      pageViewAvailable={pageViewAvailable}
      pageViewActive={pageViewActive}
    />
  )
}

interface PageIndicatorProps {
  editor: Editor
  store: PageStartStore
  documentId: string
  pages: PdfDocumentPages
  context: PageLinesContextValue
  pagination: ManuscriptPagination
  pageCount: number
  scrollContainerRef: RefObject<HTMLDivElement | null>
  onGoToPosition: (pos: number | "start") => void
  pageViewAvailable: boolean
  pageViewActive: boolean
}

// The page being worked on: the caret's page while the caret is on screen, otherwise the page in view.
const currentPosition = (editor: Editor, container: HTMLElement | null): number => {
  const view = editor.view
  const head = editor.state.selection.head
  if (!container) return head
  try {
    // Flow mode scrolls an outer pane, so what counts is the part of the editor inside the window.
    const box = container.getBoundingClientRect()
    const visibleTop = Math.max(box.top, 0)
    const visibleBottom = Math.min(box.bottom, window.innerHeight)
    if (visibleBottom <= visibleTop) return head

    const caret = view.coordsAtPos(head)
    if (caret.bottom > visibleTop && caret.top < visibleBottom) return head

    const text = view.dom.getBoundingClientRect()
    const top = Math.min(Math.max(visibleTop + (visibleBottom - visibleTop) * 0.3, text.top + 1), text.bottom - 1)
    return view.posAtCoords({ left: text.left + 8, top })?.pos ?? head
  } catch {
    return head
  }
}

function PageIndicator({
  editor,
  store,
  documentId,
  pages,
  context,
  pagination,
  pageCount,
  scrollContainerRef,
  onGoToPosition,
  pageViewAvailable,
  pageViewActive,
}: PageIndicatorProps) {
  const { firstPage, lastPage } = pages
  const [page, setPage] = useState(firstPage)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState("")
  const inputId = useId()
  const switchId = useId()
  const pageViewSwitchId = useId()

  useEffect(() => {
    const container = scrollContainerRef.current
    let frame = 0
    const measure = () => {
      frame = 0
      if (editor.isDestroyed) return
      setPage(pageAtPosition(store.starts, firstPage, currentPosition(editor, container)))
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }

    measure()
    const unsubscribe = store.subscribe(schedule)
    editor.on("selectionUpdate", schedule)
    editor.on("transaction", schedule)
    // Captured, so scrolling the editor or any pane around it counts.
    window.addEventListener("scroll", schedule, { capture: true, passive: true })
    window.addEventListener("resize", schedule)
    return () => {
      window.cancelAnimationFrame(frame)
      unsubscribe()
      editor.off("selectionUpdate", schedule)
      editor.off("transaction", schedule)
      window.removeEventListener("scroll", schedule, { capture: true })
      window.removeEventListener("resize", schedule)
    }
  }, [editor, store, firstPage, scrollContainerRef])

  const requested = Number.parseInt(draft, 10)
  const canGo = Number.isFinite(requested) && requested >= firstPage && requested <= lastPage
  const range = firstPage === lastPage ? `This document is on page ${firstPage}.` : `This document runs from page ${firstPage} to ${lastPage}.`

  const goToPage = (event: FormEvent) => {
    event.preventDefault()
    if (!canGo) return
    const pos = positionForPage(store.starts, requested)
    if (pos === null && requested !== firstPage) return
    setOpen(false)
    onGoToPosition(pos ?? "start")
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setDraft(String(page))
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="page-indicator"
          aria-label={`Page ${page} of ${pageCount}. Page options`}
          data-page-indicator="true"
        >
          Page {page} of {pageCount}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-72 space-y-4" data-page-options="true">
        <div>
          <p className="text-sm font-semibold">
            Page {page} of {pageCount}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {range} Pages follow the {pagination.presetName} compile: {PDF_PAGE_DESCRIPTION}.
          </p>
        </div>
        <form className="flex items-end gap-2" onSubmit={goToPage}>
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor={inputId} className="text-xs font-medium">
              Go to page
            </Label>
            <Input
              id={inputId}
              type="number"
              inputMode="numeric"
              min={firstPage}
              max={lastPage}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className="h-8"
            />
          </div>
          <Button type="submit" size="sm" variant="secondary" className="h-8" disabled={!canGo}>
            Go
          </Button>
        </form>
        {pageViewAvailable ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={pageViewSwitchId} className="text-sm font-normal">
                Print layout
              </Label>
              <Switch
                id={pageViewSwitchId}
                checked={context.pageView}
                onCheckedChange={context.onPageViewChange}
                data-page-view-toggle="popover"
              />
            </div>
            {context.pageView && !pageViewActive ? (
              <p className="text-xs text-muted-foreground">The sheets show in a wider window.</p>
            ) : null}
          </div>
        ) : null}
        {pageViewActive ? null : (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={switchId} className="text-sm font-normal">
              Show page lines
            </Label>
            <Switch
              id={switchId}
              checked={context.showPageLines}
              onCheckedChange={context.onShowPageLinesChange}
              data-page-lines-toggle="true"
            />
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => {
            setOpen(false)
            context.onPreviewPages({ documentId, page })
          }}
        >
          Preview pages
        </Button>
      </PopoverContent>
    </Popover>
  )
}
