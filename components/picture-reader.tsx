"use client"

// A book that is all pictures (a comic, a manga, a picture book: a CBZ, or an EPUB of pages that are each a
// picture) from the Library, a page at a time, each as large as the screen allows. On a wide screen held
// sideways the pages lie side by side as in an open book, the first alone as a cover is. A manga turns
// right to left (the book says so, or the reader chooses, for this book). Pages turn as in the e-reader
// (components/reader/page-turn.ts), and the place is kept on this device and, given `library`, on the
// server, as the other readers keep theirs.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { flushSync } from "react-dom"
import { ChevronLeft, ChevronRight, Images, Moon, Settings2, X } from "lucide-react"
import { readLocalStorage } from "@/lib/brand"
import {
  bookPictureUrl,
  chapterPictures,
  loadReaderPreferences,
  nextReaderCounter,
  READER_PAGE_TURNS,
  readerLocation,
  sanitizeReaderHtml,
  saveReaderPreferences,
  toggledReaderTheme,
  type ReaderBook,
  type ReaderPreferences,
  type ReaderTheme,
} from "@/lib/reader-book"
import { cn } from "@/lib/utils"
import { remotePlace, type LibraryPlace } from "@/components/library/use-library-place"
import { startTurn, turnPage, type PageTurn } from "@/components/reader/page-turn"

const placeKey = (progressKey: string) => `ascrivia:picture-page:${progressKey}`
const directionKey = (progressKey: string) => `ascrivia:picture-direction:${progressKey}`

const pageFrom = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null)

// The page they were on (from 1), and when they turned to it.
const savedPage = (progressKey: string): { page: number; at: string | null } => {
  try {
    const parsed = JSON.parse(readLocalStorage(placeKey(progressKey)) ?? "") as Record<string, unknown> | null
    return { page: pageFrom(parsed?.page) ?? 1, at: typeof parsed?.at === "string" ? parsed.at : null }
  } catch {
    return { page: 1, at: null }
  }
}

// Wide enough, and held sideways, for two pages side by side.
const twoUp = (width: number, height: number) => width >= 820 && width > height * 1.15

/** The pages shown together: one at a time, or side by side after the cover, as a printed book opens. */
const viewsOf = (pages: number, spread: boolean): number[][] => {
  if (!spread) return Array.from({ length: pages }, (_, index) => [index])
  const views: number[][] = pages > 0 ? [[0]] : []
  for (let index = 1; index < pages; index += 2) views.push(index + 1 < pages ? [index, index + 1] : [index])
  return views
}

// Waits for pictures to be ready to show, but not long: a slow one shouldn't hold a page turn back.
const ready = (urls: string[]) =>
  Promise.race([
    Promise.all(
      urls.map((url) => {
        const image = new Image()
        image.src = url
        return image.decode().catch(() => undefined)
      }),
    ),
    new Promise((resolve) => window.setTimeout(resolve, 350)),
  ])

export function PictureReader({ book, progressKey, library, onClose }: { book: ReaderBook; progressKey: string; library?: LibraryPlace; onClose: () => void }) {
  const overlayRef = useRef<HTMLDivElement>(null)
  // The room the pages have, and the pages themselves (what turns): exactly as big as the pages show.
  const areaRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pointerRef = useRef<{ id: number; x: number; y: number; t: number } | null>(null)
  const dragRef = useRef<{ turn: PageTurn; forward: boolean; sign: number; width: number; x: number; t: number; speed: number; undo: () => void } | null>(null)
  const touchedRef = useRef(false)
  const libraryRef = useRef(library)
  libraryRef.current = library

  const pages = useMemo(
    () =>
      book.chapters
        .filter((chapter) => chapter.kind === "chapter")
        .flatMap((chapter) => chapterPictures(sanitizeReaderHtml(chapter.html)))
        .map((picture) => ({ ...picture, url: bookPictureUrl(book, picture.index) ?? "" }))
        .filter((picture) => picture.url),
    [book],
  )
  const [page, setPage] = useState(() => savedPage(progressKey).page - 1)
  const [size, setSize] = useState({ width: 0, height: 0 })
  // Each page's shape (width over height), once its picture has arrived, for pictures whose size wasn't known.
  const [shapes, setShapes] = useState<Record<number, number>>({})
  const [chrome, setChrome] = useState(true)
  const [panel, setPanel] = useState(false)
  const [preferences, setPreferences] = useState<ReaderPreferences>(() => loadReaderPreferences())
  const [rtl, setRtl] = useState(() => {
    const chosen = readLocalStorage(directionKey(progressKey))
    return chosen ? chosen === "rtl" : book.direction === "rtl"
  })
  const busyRef = useRef(false)

  const spread = twoUp(size.width, size.height)
  const views = useMemo(() => viewsOf(pages.length, spread), [pages.length, spread])
  const at = Math.max(0, Math.min(page, pages.length - 1))
  const viewIndex = Math.max(0, views.findIndex((view) => view.includes(at)))
  const view = views[viewIndex] ?? []
  const first = view[0] ?? at
  const last = view[view.length - 1] ?? first

  const night = preferences.theme === "night"
  const lastLight = useRef<ReaderTheme>(night ? "paper" : preferences.theme)
  const update = (change: Partial<ReaderPreferences>) => {
    setPreferences((current) => ({ ...current, ...change }))
    saveReaderPreferences({ ...loadReaderPreferences(), ...change })
  }
  const toggleNight = () => {
    if (!night) lastLight.current = preferences.theme
    update({ theme: toggledReaderTheme(preferences.theme, lastLight.current) })
  }
  const chooseDirection = (next: boolean) => {
    setRtl(next)
    try {
      window.localStorage.setItem(directionKey(progressKey), next ? "rtl" : "ltr")
    } catch {
      // Private browsing can block localStorage.
    }
  }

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
    const stage = areaRef.current
    if (!stage) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  // A newer place from another device wins, once the Library has answered.
  const remoteEntry = library?.entry
  useEffect(() => {
    if (touchedRef.current) return
    const remote = remotePlace(remoteEntry, (value) => {
      const remotePage = pageFrom(value.page)
      return remotePage ? { page: remotePage } : null
    })
    const local = savedPage(progressKey)
    if (remote && !(local.at && local.at >= remote.at)) setPage(remote.page - 1)
  }, [progressKey, remoteEntry])

  useEffect(() => {
    if (!touchedRef.current || pages.length === 0) return
    try {
      window.localStorage.setItem(placeKey(progressKey), JSON.stringify({ page: at + 1, at: new Date().toISOString() }))
    } catch {
      // Private browsing can block localStorage.
    }
    libraryRef.current?.report({ fraction: Math.min(1, (last + 1) / pages.length), place: JSON.stringify({ page: at + 1 }) })
  }, [at, last, pages.length, progressKey])

  // The pages either side are fetched ahead, so a turn shows them at once.
  useEffect(() => {
    for (const neighbour of [views[viewIndex + 1], views[viewIndex - 1]]) {
      for (const index of neighbour ?? []) {
        const image = new Image()
        image.src = pages[index]?.url ?? ""
      }
    }
  }, [pages, viewIndex, views])

  const canNext = viewIndex < views.length - 1
  const canPrev = viewIndex > 0
  const stepTo = (target: number) => {
    touchedRef.current = true
    setPage(views[target]?.[0] ?? 0)
  }

  const turn = async (forward: boolean) => {
    const target = viewIndex + (forward ? 1 : -1)
    const host = overlayRef.current
    if (target < 0 || target >= views.length || busyRef.current || dragRef.current) return
    if (preferences.pageTurn === "none" || !host) return stepTo(target)
    busyRef.current = true
    await ready(views[target].map((index) => pages[index]?.url ?? ""))
    busyRef.current = false
    void turnPage({ host, page: () => stageRef.current, style: preferences.pageTurn, forward, rtl, spread, change: () => flushSync(() => stepTo(target)) })
  }
  // Left and right as the pages lie: in a book read right to left, the next page is to the left.
  const goLeft = () => void turn(rtl)
  const goRight = () => void turn(!rtl)

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("[data-reader-chrome]")) return
    pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, t: Date.now() }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointerRef.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const drag = dragRef.current
    if (drag) {
      const now = performance.now()
      drag.speed = drag.speed * 0.6 + ((drag.sign * (event.clientX - drag.x)) / Math.max(1, now - drag.t)) * 0.4
      drag.x = event.clientX
      drag.t = now
      drag.turn.set((drag.sign * dx) / (drag.width * 0.8))
      return
    }
    const host = overlayRef.current
    if (!host || preferences.pageTurn === "none" || busyRef.current) return
    if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(event.clientY - start.y) * 1.15) return
    // Dragging to the left turns to the page on the right's side: the next one, unless the book reads right to left.
    const forward = dx < 0 !== rtl
    const target = viewIndex + (forward ? 1 : -1)
    if (target < 0 || target >= views.length) return
    const was = page
    const bounds = host.getBoundingClientRect()
    try {
      // Keeps the drag when the finger leaves the page.
      host.setPointerCapture(event.pointerId)
    } catch {
      // A pointer the browser no longer has can't be held; the drag still ends on its own.
    }
    const turning = startTurn({
      host,
      page: () => stageRef.current,
      style: preferences.pageTurn,
      forward,
      rtl,
      spread,
      lead: start.y - bounds.top < bounds.height / 2 ? "top" : "bottom",
      change: () => flushSync(() => stepTo(target)),
    })
    const sign = dx < 0 ? -1 : 1
    dragRef.current = { turn: turning, forward, sign, width: bounds.width, x: event.clientX, t: performance.now(), speed: 0, undo: () => setPage(was) }
    turning.set((sign * dx) / (bounds.width * 0.8))
  }

  const letGo = (drag: NonNullable<typeof dragRef.current>, cancelled = false) => {
    dragRef.current = null
    const done = !cancelled && (drag.speed > 0.35 || (drag.speed > -0.15 && drag.turn.progress > 0.3))
    void drag.turn.finish(done ? 1 : 0).then(() => {
      if (drag.turn.disposed) return
      if (!done) flushSync(drag.undo)
      requestAnimationFrame(() => requestAnimationFrame(() => drag.turn.dispose()))
    })
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointerRef.current
    pointerRef.current = null
    if (!start || start.id !== event.pointerId) return
    if (dragRef.current) return letGo(dragRef.current)
    if ((event.target as HTMLElement).closest("[data-reader-chrome]")) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.15) return dx < 0 ? goRight() : goLeft()
    if (Math.abs(dx) > 14 || Math.abs(dy) > 14 || Date.now() - start.t > 450) return
    const bounds = overlayRef.current?.getBoundingClientRect()
    if (!bounds) return
    // As in the e-reader: the middle shows or hides the bars, a side turns the page; an open panel just closes.
    if (panel) return setPanel(false)
    const x = (event.clientX - bounds.left) / bounds.width
    if (x >= 0.3 && x <= 0.7) return setChrome((shown) => !shown)
    setChrome(false)
    if (x < 0.3) goLeft()
    else goRight()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input")) return
    if (event.key === "Escape") {
      event.preventDefault()
      if (panel) setPanel(false)
      else onClose()
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()
      goLeft()
    } else if (event.key === "ArrowRight") {
      event.preventDefault()
      goRight()
    } else if (event.key === "PageDown" || event.key === " ") {
      event.preventDefault()
      void turn(true)
    } else if (event.key === "PageUp") {
      event.preventDefault()
      void turn(false)
    }
  }

  const place =
    pages.length === 0
      ? ""
      : preferences.counter !== "book" && view.length > 1
        ? `Pages ${first + 1}–${last + 1} of ${pages.length}`
        : readerLocation({ counter: preferences.counter, page: preferences.counter === "book" ? last : first, pages: pages.length })
  const cycleCounter = () => update({ counter: nextReaderCounter(preferences.counter, false) })

  // On two pages, the first page of the pair lies on the left (on the right in a book read right to left);
  // the cover lies alone where a book's first page does.
  const slots: (number | null)[] = spread ? (view.length === 2 ? view : first === 0 ? [null, first] : [first, null]) : view
  const shown = spread && rtl ? [...slots].reverse() : slots
  // As large as the room allows, both pages of a spread as wide as the wider, so the spine is in the middle.
  const shapeOf = (index: number) => shapes[index] ?? (pages[index]?.width && pages[index]?.height ? pages[index].width / pages[index].height : 0.7)
  const shape = Math.max(...view.map(shapeOf), 0.2)
  const across = spread ? 2 : 1
  const height = Math.max(0, Math.min(size.height, size.width / (across * shape)))
  const spreadBox = { width: Math.floor(height * shape * across), height: Math.floor(height) }

  return (
    <div
      ref={overlayRef}
      className={cn("e-reader picture-reader", `e-reader-${preferences.theme}`)}
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${book.title}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        pointerRef.current = null
        if (dragRef.current) letGo(dragRef.current, true)
      }}
    >
      <div ref={areaRef} className="picture-reader-stage">
        {pages.length === 0 ? (
          <p className="e-reader-empty">This book has no pages to show.</p>
        ) : (
          <div ref={stageRef} className="picture-reader-book" style={{ width: spreadBox.width, height: spreadBox.height }}>
            {shown.map((index, slot) =>
              index === null ? (
                <div key={`empty-${slot}`} className="picture-reader-half" />
              ) : (
                <div key={`${index}-${slot}`} className={cn("picture-reader-half", spread && (slot === 0 ? "is-left" : "is-right"))}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a signed link to the reader's own book, not an asset Next can optimise */}
                  <img
                    src={pages[index].url}
                    alt={pages[index].alt || `Page ${index + 1}`}
                    draggable={false}
                    decoding="async"
                    onLoad={(event) => {
                      const { naturalWidth, naturalHeight } = event.currentTarget
                      if (naturalWidth > 0 && naturalHeight > 0 && !shapes[index]) setShapes((known) => ({ ...known, [index]: naturalWidth / naturalHeight }))
                    }}
                  />
                </div>
              ),
            )}
          </div>
        )}
      </div>

      <div className="e-reader-progress-line" aria-hidden="true">
        <span style={{ width: `${pages.length > 0 ? ((last + 1) / pages.length) * 100 : 0}%`, marginLeft: rtl ? "auto" : undefined }} />
      </div>

      <header data-reader-chrome="true" className={cn("e-reader-chrome e-reader-chrome-top", chrome && "is-visible")}>
        <button type="button" className="e-reader-icon-btn" onClick={onClose} aria-label="Close reader">
          <X className="h-5 w-5" />
        </button>
        <div className="e-reader-chrome-title">
          <Images className="h-4 w-4 opacity-70" />
          <span>{book.title}</span>
        </div>
        <div className="e-reader-chrome-actions">
          <button type="button" className={cn("e-reader-icon-btn", night && "is-active")} onClick={toggleNight} aria-label="Dark mode" aria-pressed={night} title="Dark mode">
            <Moon className="h-5 w-5" />
          </button>
          <button type="button" className={cn("e-reader-icon-btn", panel && "is-active")} onClick={() => setPanel((open) => !open)} aria-label="Reading settings" aria-expanded={panel}>
            <Settings2 className="h-5 w-5" />
          </button>
        </div>
      </header>

      <footer data-reader-chrome="true" className={cn("e-reader-chrome e-reader-chrome-bottom", chrome && "is-visible")}>
        <div className="e-reader-nav-row">
          <button type="button" className="e-reader-icon-btn" onClick={goLeft} aria-label={rtl ? "Next page" : "Previous page"} disabled={rtl ? !canNext : !canPrev}>
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" className="e-reader-location" onClick={cycleCounter} title="Show the page, or the pages left">
            <span>{place}</span>
          </button>
          <button type="button" className="e-reader-icon-btn" onClick={goRight} aria-label={rtl ? "Previous page" : "Next page"} disabled={rtl ? !canPrev : !canNext}>
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        <label className="e-reader-scrubber">
          <span className="sr-only">Page</span>
          <input
            type="range"
            dir={rtl ? "rtl" : "ltr"}
            min={0}
            max={Math.max(0, views.length - 1)}
            value={viewIndex}
            disabled={views.length < 2}
            onChange={(event) => stepTo(Number(event.target.value))}
            aria-valuetext={place}
          />
        </label>
      </footer>

      {panel && chrome ? (
        <div data-reader-chrome="true" className="e-reader-panel e-reader-appearance" aria-label="Reading settings">
          <h2>Reading</h2>
          <p className="e-reader-option-label" id="picture-reader-turns">
            Page turns
          </p>
          <div className="e-reader-font-row" role="group" aria-labelledby="picture-reader-turns">
            {READER_PAGE_TURNS.map((option) => (
              <button key={option.id} type="button" className={cn(preferences.pageTurn === option.id && "is-active")} aria-pressed={preferences.pageTurn === option.id} onClick={() => update({ pageTurn: option.id })}>
                {option.label}
              </button>
            ))}
          </div>
          <p className="e-reader-option-label" id="picture-reader-direction">
            Pages turn
          </p>
          <div className="e-reader-theme-row picture-reader-direction" role="group" aria-labelledby="picture-reader-direction">
            <button type="button" className={cn(!rtl && "is-active")} aria-pressed={!rtl} onClick={() => chooseDirection(false)}>
              Left to right
            </button>
            <button type="button" className={cn(rtl && "is-active")} aria-pressed={rtl} onClick={() => chooseDirection(true)}>
              Right to left (manga)
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
