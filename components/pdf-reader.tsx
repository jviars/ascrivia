"use client"

// A PDF from the Library, a page at a time as it was printed, in the e-reader's frame (its colors and
// controls). The page it's on stays on their device and, given `library`, on the server, as the
// e-reader's place does. Its pages turn as the e-reader's do (components/reader/page-turn.ts), once the
// next is drawn.

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { flushSync } from "react-dom"
import { ChevronLeft, ChevronRight, FileText, Type, X } from "lucide-react"
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist"
import { readLocalStorage } from "@/lib/brand"
import { openPdf } from "@/lib/pdf-view"
import { loadReaderPreferences, nextReaderCounter, READER_PAGE_TURNS, readerLocation, saveReaderPreferences, type ReaderPreferences } from "@/lib/reader-book"
import { cn } from "@/lib/utils"
import { remotePlace, type LibraryPlace } from "@/components/library/use-library-place"
import { turnPage } from "@/components/reader/page-turn"
import { ThemeRow } from "@/components/reader/theme-row"

const pageKey = (progressKey: string) => `ascrivia:pdf-page:${progressKey}`

const pageFrom = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null)

// The page as a number (as it used to be kept), or with when it was turned.
const savedPage = (progressKey: string): { page: number; at: string | null } => {
  const raw = readLocalStorage(pageKey(progressKey))
  try {
    const parsed = JSON.parse(raw ?? "") as unknown
    if (typeof parsed === "number") return { page: pageFrom(parsed) ?? 1, at: null }
    if (parsed && typeof parsed === "object") {
      const { page, at } = parsed as Record<string, unknown>
      return { page: pageFrom(page) ?? 1, at: typeof at === "string" ? at : null }
    }
  } catch {
    // Nothing kept yet.
  }
  return { page: 1, at: null }
}

/** Draws a page of the PDF into a canvas, as large as fits `size` and sharp on high-density screens. */
function drawPage(doc: PDFDocumentProxy, page: number, size: { width: number; height: number }, canvas: HTMLCanvasElement): { done: Promise<boolean>; cancel: () => void } {
  let task: RenderTask | null = null
  let cancelled = false
  const done = doc.getPage(page).then(async (pdfPage) => {
    if (cancelled) return false
    const natural = pdfPage.getViewport({ scale: 1 })
    const scale = Math.min(size.width / natural.width, size.height / natural.height)
    const ratio = window.devicePixelRatio || 1
    const viewport = pdfPage.getViewport({ scale: scale * ratio })
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    canvas.style.width = `${Math.floor(viewport.width / ratio)}px`
    canvas.style.height = `${Math.floor(viewport.height / ratio)}px`
    task = pdfPage.render({ canvas, viewport })
    await task.promise
    return !cancelled
  })
  return {
    done: done.catch(() => false),
    cancel: () => {
      cancelled = true
      task?.cancel()
    },
  }
}

export function PdfReader({
  title,
  load,
  progressKey,
  library,
  onClose,
}: {
  title: string
  load: () => Promise<ArrayBuffer>
  progressKey: string
  library?: LibraryPlace
  onClose: () => void
}) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [page, setPage] = useState(() => savedPage(progressKey).page)
  // Set once the reader turns a page, so a late place from the server doesn't move them.
  const touchedRef = useRef(false)
  const libraryRef = useRef(library)
  libraryRef.current = library
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [preferences, setPreferences] = useState<ReaderPreferences>(() => loadReaderPreferences())
  const [chrome, setChrome] = useState(true)
  const [panel, setPanel] = useState(false)
  const theme = preferences.theme
  const update = (change: Partial<ReaderPreferences>) => {
    setPreferences((current) => ({ ...current, ...change }))
    saveReaderPreferences({ ...loadReaderPreferences(), ...change })
  }
  // Which page the canvas shows, at which size: a turned page is drawn before it turns, not again after.
  const drawnRef = useRef<string | null>(null)
  const busyRef = useRef(false)
  const pointerRef = useRef<{ id: number; x: number; y: number; t: number } | null>(null)

  // The file, opened once.
  useEffect(() => {
    let open: PDFDocumentProxy | null = null
    let cancelled = false
    load()
      .then((data) =>
        openPdf(data).catch(() => {
          throw new Error("That PDF couldn’t be opened. It may be damaged, or locked with a password.")
        }),
      )
      .then((loaded) => {
        if (cancelled) return void loaded.loadingTask.destroy()
        open = loaded
        setDoc(loaded)
        setPage((current) => Math.min(current, loaded.numPages))
      })
      .catch((error: unknown) => {
        if (!cancelled) setProblem(error instanceof Error && error.message ? error.message : "That PDF couldn’t be opened.")
      })
    return () => {
      cancelled = true
      void open?.loadingTask.destroy()
    }
  }, [load])

  // Focus and scrolling stay in the reader while it's open, as in the e-reader.
  useEffect(() => {
    overlayRef.current?.focus()
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  // A newer page from another device wins, once the Library has answered.
  const remoteEntry = library?.entry
  useEffect(() => {
    if (touchedRef.current) return
    const remote = remotePlace(remoteEntry, (value) => {
      const remotePage = pageFrom(value.page)
      return remotePage ? { page: remotePage } : null
    })
    const local = savedPage(progressKey)
    if (remote && !(local.at && local.at >= remote.at)) setPage(remote.page)
  }, [progressKey, remoteEntry])

  const pages = doc?.numPages ?? 0
  useEffect(() => {
    if (!touchedRef.current) return
    try {
      window.localStorage.setItem(pageKey(progressKey), JSON.stringify({ page, at: new Date().toISOString() }))
    } catch {
      // Private browsing can block localStorage.
    }
    if (pages > 0) libraryRef.current?.report({ fraction: Math.min(1, page / pages), place: JSON.stringify({ page }) })
  }, [page, pages, progressKey])

  // The page, as large as fits, drawn sharp on high-density screens.
  const drawnAs = (at: number) => `${at}:${size.width}x${size.height}`
  useEffect(() => {
    const canvas = canvasRef.current
    if (!doc || !canvas || size.width === 0 || size.height === 0) return
    const key = `${page}:${size.width}x${size.height}`
    if (drawnRef.current === key) return
    drawnRef.current = null
    const job = drawPage(doc, page, size, canvas)
    void job.done.then((drawn) => {
      if (drawn) drawnRef.current = key
    })
    return () => job.cancel()
  }, [doc, page, size])

  // A page turned as the reader chose (curling, sliding, or not at all): the next page is drawn first,
  // out of sight, so what it turns to is there.
  const go = async (delta: number) => {
    const target = Math.min(Math.max(1, page + delta), Math.max(1, pages))
    if (target === page || busyRef.current) return
    touchedRef.current = true
    const host = overlayRef.current
    if (preferences.pageTurn === "none" || !host || !doc || size.width === 0) return setPage(target)
    busyRef.current = true
    const ahead = document.createElement("canvas")
    const job = drawPage(doc, target, size, ahead)
    const drawn = await Promise.race([job.done, new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 1500))])
    busyRef.current = false
    if (!drawn) {
      job.cancel()
      return setPage(target)
    }
    void turnPage({
      host,
      // The page itself turns, not the room around it.
      page: () => canvasRef.current,
      style: preferences.pageTurn,
      forward: delta > 0,
      change: () => {
        drawnRef.current = drawnAs(target)
        flushSync(() => setPage(target))
        const canvas = canvasRef.current
        if (!canvas) return
        canvas.width = ahead.width
        canvas.height = ahead.height
        canvas.style.width = ahead.style.width
        canvas.style.height = ahead.style.height
        canvas.getContext("2d")?.drawImage(ahead, 0, 0)
      },
    })
  }

  // As in the e-reader: a swipe or a tap at either side turns the page, a tap in the middle shows or hides the bars.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button, input, header, footer, [data-reader-chrome]")) return
    pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, t: Date.now() }
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointerRef.current
    pointerRef.current = null
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.15) return void go(dx < 0 ? 1 : -1)
    const bounds = overlayRef.current?.getBoundingClientRect()
    if (!bounds || Math.abs(dx) > 14 || Math.abs(dy) > 14 || Date.now() - start.t > 450) return
    // An open panel just closes, as in the other readers.
    if (panel) return setPanel(false)
    const x = (event.clientX - bounds.left) / bounds.width
    if (x >= 0.28 && x <= 0.72) return setChrome((shown) => !shown)
    setChrome(false)
    void go(x < 0.28 ? -1 : 1)
  }

  const place = readerLocation({ counter: preferences.counter, page: page - 1, pages })
  const cycleCounter = () => {
    const counter = nextReaderCounter(preferences.counter, false)
    setPreferences((current) => ({ ...current, counter }))
    saveReaderPreferences({ ...loadReaderPreferences(), counter })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input")) return
    if (event.key === "Escape") {
      event.preventDefault()
      // Focus stays in the reader, so a second Escape closes it.
      if (panel) {
        setPanel(false)
        overlayRef.current?.focus()
      } else onClose()
    } else if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") {
      event.preventDefault()
      void go(1)
    } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
      event.preventDefault()
      void go(-1)
    }
  }

  return (
    <div
      ref={overlayRef}
      className={cn("e-reader", `e-reader-${theme}`)}
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${title}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        pointerRef.current = null
      }}
    >
      <header className={cn("e-reader-chrome e-reader-chrome-top", chrome && "is-visible")}>
        <button type="button" className="e-reader-icon-btn" onClick={onClose} aria-label="Close reader">
          <X className="h-5 w-5" />
        </button>
        <div className="e-reader-chrome-title">
          <FileText className="h-4 w-4 opacity-70" />
          <span>{title}</span>
        </div>
        <button type="button" className={cn("e-reader-icon-btn", panel && "is-active")} onClick={() => setPanel((open) => !open)} aria-label="Reader appearance" aria-expanded={panel}>
          <Type className="h-5 w-5" />
        </button>
      </header>

      <div ref={stageRef} className="absolute inset-x-3 bottom-[7.5rem] top-[4.5rem] flex items-center justify-center">
        {problem ? (
          <p className="e-reader-empty">{problem}</p>
        ) : doc ? (
          <canvas ref={canvasRef} className="e-reader-pdf-page bg-white shadow-[0_8px_30px_rgba(0,0,0,0.18)]" aria-label={`Page ${page} of ${pages}`} role="img" />
        ) : (
          <p className="e-reader-empty">Opening…</p>
        )}
      </div>

      <footer className={cn("e-reader-chrome e-reader-chrome-bottom", chrome && "is-visible")}>
        <div className="e-reader-nav-row">
          <button type="button" className="e-reader-icon-btn" onClick={() => void go(-1)} aria-label="Previous page" disabled={page <= 1}>
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" className="e-reader-location" onClick={cycleCounter} disabled={pages === 0} title="Show the page, or the pages left">
            <span>{place}</span>
          </button>
          <button type="button" className="e-reader-icon-btn" onClick={() => void go(1)} aria-label="Next page" disabled={page >= pages}>
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        <label className="e-reader-scrubber">
          <span className="sr-only">Page</span>
          <input
            type="range"
            min={1}
            max={Math.max(1, pages)}
            value={page}
            disabled={pages === 0}
            onChange={(event) => {
              touchedRef.current = true
              setPage(Number(event.target.value))
            }}
            aria-valuetext={`Page ${page} of ${pages}`}
          />
        </label>
      </footer>

      {panel && chrome ? (
        <div data-reader-chrome="true" className="e-reader-panel e-reader-appearance" aria-label="Reader appearance">
          <h2>Appearance</h2>
          <ThemeRow theme={theme} onChange={(next) => update({ theme: next })} />
          <p className="e-reader-option-label" id="pdf-reader-turns">
            Page turns
          </p>
          <div className="e-reader-font-row" role="group" aria-labelledby="pdf-reader-turns">
            {READER_PAGE_TURNS.map((option) => (
              <button key={option.id} type="button" className={cn(preferences.pageTurn === option.id && "is-active")} aria-pressed={preferences.pageTurn === option.id} onClick={() => update({ pageTurn: option.id })}>
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <button type="button" data-reader-chrome="true" className="e-reader-folio" hidden={chrome || pages === 0} onClick={cycleCounter} aria-label={`${place}. Show it another way`}>
        {place}
      </button>
    </div>
  )
}
