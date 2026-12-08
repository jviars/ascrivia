"use client"

// A PDF from the Library, a page at a time as it was printed, in the e-reader's frame (its colors and
// controls). The page it's on stays on their device and, given `library`, on the server, as the
// e-reader's place does.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react"
import { ChevronLeft, ChevronRight, FileText, Moon, X } from "lucide-react"
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist"
import { readLocalStorage } from "@/lib/brand"
import { openPdf } from "@/lib/pdf-view"
import { loadReaderPreferences, saveReaderPreferences, toggledReaderTheme, type ReaderTheme } from "@/lib/reader-book"
import { cn } from "@/lib/utils"
import { remotePlace, type LibraryPlace } from "@/components/library/use-library-place"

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
  const [theme, setTheme] = useState(() => loadReaderPreferences().theme)
  // The light page to go back to from night; at night the pages are shown dark too.
  const lastLight = useRef<ReaderTheme>(theme === "night" ? "paper" : theme)
  const night = theme === "night"
  const toggleNight = () => {
    if (!night) lastLight.current = theme
    const next = toggledReaderTheme(theme, lastLight.current)
    setTheme(next)
    saveReaderPreferences({ ...loadReaderPreferences(), theme: next })
  }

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
  useEffect(() => {
    const canvas = canvasRef.current
    if (!doc || !canvas || size.width === 0 || size.height === 0) return
    let task: RenderTask | null = null
    let cancelled = false
    void doc.getPage(page).then((pdfPage) => {
      if (cancelled) return
      const natural = pdfPage.getViewport({ scale: 1 })
      const scale = Math.min(size.width / natural.width, size.height / natural.height)
      const ratio = window.devicePixelRatio || 1
      const viewport = pdfPage.getViewport({ scale: scale * ratio })
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.style.width = `${Math.floor(viewport.width / ratio)}px`
      canvas.style.height = `${Math.floor(viewport.height / ratio)}px`
      task = pdfPage.render({ canvas, viewport })
      task.promise.catch(() => undefined)
    })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [doc, page, size])

  const go = useCallback(
    (delta: number) => {
      touchedRef.current = true
      setPage((current) => Math.min(Math.max(1, current + delta), Math.max(1, pages)))
    },
    [pages],
  )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input")) return
    if (event.key === "Escape") {
      event.preventDefault()
      onClose()
    } else if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") {
      event.preventDefault()
      go(1)
    } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
      event.preventDefault()
      go(-1)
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
    >
      <header className="e-reader-chrome e-reader-chrome-top is-visible">
        <button type="button" className="e-reader-icon-btn" onClick={onClose} aria-label="Close reader">
          <X className="h-5 w-5" />
        </button>
        <div className="e-reader-chrome-title">
          <FileText className="h-4 w-4 opacity-70" />
          <span>{title}</span>
        </div>
        <button type="button" className={cn("e-reader-icon-btn", night && "is-active")} onClick={toggleNight} aria-label="Dark mode" aria-pressed={night} title="Dark mode">
          <Moon className="h-5 w-5" />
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

      <footer className="e-reader-chrome e-reader-chrome-bottom is-visible">
        <div className="e-reader-nav-row">
          <button type="button" className="e-reader-icon-btn" onClick={() => go(-1)} aria-label="Previous page" disabled={page <= 1}>
            <ChevronLeft className="h-5 w-5" />
          </button>
          <p className="e-reader-location">{pages > 0 ? `Page ${page} of ${pages}` : ""}</p>
          <button type="button" className="e-reader-icon-btn" onClick={() => go(1)} aria-label="Next page" disabled={page >= pages}>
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
    </div>
  )
}
