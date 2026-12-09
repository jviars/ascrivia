"use client"

import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react"
import { flushSync } from "react-dom"
import { Check, ChevronLeft, ChevronRight, Headphones, Heart, Hourglass, Laugh, List, MessageSquareQuote, CircleHelp, Pause, Play, Search, Square, X, type LucideIcon } from "lucide-react"
import { normalizeAnchorText } from "@/lib/comment-utils"
import type { ReactionKind } from "@/lib/community/types"
import { markSearchHit, searchBook, SEARCH_LIMIT, SEARCH_MIN, type ReaderSearchHit } from "@/lib/reader-search"
import { cn } from "@/lib/utils"
import type { QuillProject } from "@/lib/project-types"
import { remotePlace, type LibraryPlace } from "@/components/library/use-library-place"
import { RATES, useSpeech } from "@/components/read-aloud-speech"
import { lightSentence, pageOf, pageSentences } from "@/components/reader/listen"
import { startTurn, turnPage, type PageTurn } from "@/components/reader/page-turn"
import { ThemeRow } from "@/components/reader/theme-row"
import {
  buildReaderBook,
  readerPageHtml,
  DEFAULT_READER_PREFERENCES,
  fromGlobalPage,
  getChapterPageCounts,
  loadReaderPreferences,
  loadReaderProgress,
  nextReaderCounter,
  READER_PAGE_TURNS,
  readerLocation,
  saveReaderPreferences,
  saveReaderProgress,
  toGlobalPage,
  type ReaderBook,
  type ReaderChapter,
  type ReaderFont,
  type ReaderPreferences,
  type ReaderTheme,
} from "@/lib/reader-book"

export interface ReaderNote {
  id: string
  chapterId: string
  quote: string
  text: string
  authorName: string
  createdAt: string
}

// The reader opens a project the writer owns, or a book built elsewhere (a friend's shared
// manuscript, a published book). progressKey keeps each book's reading position apart.
type EReaderSource = { project: QuillProject } | { book: ReaderBook; progressKey: string }

type EReaderProps = EReaderSource & {
  onClose: () => void
  // Comments shown beside the text, with their quotes highlighted on the page.
  notes?: ReaderNote[]
  // When given, readers can select text and leave a comment on it. Resolves true once saved.
  onAddNote?: (input: { chapterId: string; quote: string; text: string }) => Promise<boolean>
  // When given, readers can react to selected words without writing a comment.
  onReact?: (input: { chapterId: string; quote: string; kind: ReactionKind }) => Promise<boolean>
  // Hears how far into each chapter the reader has got, 0 to 1.
  onProgress?: (input: { chapterId: string; fraction: number }) => void
  // Shown to readers whose progress the writer can see, so it's never a secret.
  progressNotice?: string
  // A Library book's place on the server too: it opens where they were on any device (the newer of
  // that and this device's), and each page turn is kept there.
  library?: LibraryPlace
}

const REACTIONS: { kind: ReactionKind; label: string; icon: LucideIcon }[] = [
  { kind: "loved", label: "Loved it", icon: Heart },
  { kind: "laughed", label: "Made me laugh", icon: Laugh },
  { kind: "confused", label: "Lost me", icon: CircleHelp },
  { kind: "slow", label: "Dragging", icon: Hourglass },
]

type ReaderPanel = "toc" | "appearance" | "notes" | "search" | "listen" | null

const READER_FONT_TILES: { id: ReaderFont; label: string; className?: string }[] = [
  { id: "serif", label: "Serif" },
  { id: "sans", label: "Sans", className: "e-reader-font-sans" },
  { id: "page", label: "Page font", className: "e-reader-font-page" },
]

const MAX_QUOTE_LENGTH = 300

// Wraps the first match of each quote in a <mark>, within single text nodes so the markup stays valid.
const highlightQuotes = (html: string, quotes: string[]): string => {
  if (quotes.length === 0 || typeof DOMParser === "undefined") return html
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html")
  const root = doc.body.firstElementChild
  if (!root) return html
  for (const quote of quotes) {
    const needle = normalizeAnchorText(quote)
    if (!needle) continue
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode() as Text | null
    while (node) {
      const index = node.data.indexOf(needle)
      if (index >= 0) {
        const match = node.splitText(index)
        match.splitText(needle.length)
        const mark = doc.createElement("mark")
        mark.className = "reader-note-mark"
        match.parentNode?.replaceChild(mark, match)
        mark.appendChild(match)
        break
      }
      node = walker.nextNode() as Text | null
    }
  }
  return root.innerHTML
}

// Waits until the flow shows a chapter just chosen, or two seconds at most.
const chapterShown = (flowRef: RefObject<HTMLDivElement | null>, chapterId: string) =>
  new Promise<void>((resolve) => {
    const started = performance.now()
    const check = () => (flowRef.current?.dataset.chapterId === chapterId || performance.now() - started > 2000 ? resolve() : requestAnimationFrame(check))
    requestAnimationFrame(check)
  })

function ReaderFlow({
  chapter,
  pageIndex,
  fontSize,
  font,
  onPageCount,
  seek,
  onMark,
  flowRef,
}: {
  chapter: ReaderChapter
  pageIndex: number
  fontSize: number
  font: ReaderFont
  onPageCount: (count: number) => void
  // While non-zero, each measure hears which page the search match marked in the chapter is on.
  seek: number
  onMark: (page: number) => void
  // The flow itself, for Listen to find the page's sentences in.
  flowRef: RefObject<HTMLDivElement | null>
}) {
  const measureRef = useRef<HTMLDivElement>(null)
  const [pageWidth, setPageWidth] = useState(0)

  useLayoutEffect(() => {
    const measureBox = measureRef.current
    const flow = flowRef.current
    if (!measureBox || !flow) return

    const measure = () => {
      const width = Math.max(1, Math.floor(measureBox.clientWidth))
      const height = Math.max(1, Math.floor(measureBox.clientHeight))
      flow.style.width = `${width}px`
      flow.style.height = `${height}px`
      flow.style.columnWidth = `${width}px`
      // How tall a picture may be: a page (lib/reader-book.ts).
      flow.style.setProperty("--reader-page-height", `${height}px`)
      const count = Math.max(1, Math.round(flow.scrollWidth / width) || 1)
      setPageWidth(width)
      onPageCount(count)
      const mark = seek ? flow.querySelector<HTMLElement>(".reader-search-mark") : null
      if (mark) {
        const page = Math.floor((mark.getBoundingClientRect().left - flow.getBoundingClientRect().left) / width)
        onMark(Math.min(count - 1, Math.max(0, page)))
      }
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(measureBox)
    // A picture whose size the book didn't say takes its room once it arrives.
    flow.addEventListener("load", measure, true)
    return () => {
      observer.disconnect()
      flow.removeEventListener("load", measure, true)
    }
  }, [chapter.html, chapter.id, flowRef, font, fontSize, onPageCount, seek, onMark])

  return (
    <div className="e-reader-frame">
      <div ref={measureRef} className="e-reader-measure">
        <div
          ref={flowRef}
          data-chapter-id={chapter.id}
          className={cn("e-reader-flow", font === "sans" && "e-reader-flow-sans", font === "page" && "e-reader-flow-page")}
          style={{
            fontSize: `${fontSize}px`,
            transform: pageWidth ? `translate3d(-${pageIndex * pageWidth}px, 0, 0)` : undefined,
          }}
          dangerouslySetInnerHTML={{ __html: chapter.html }}
        />
      </div>
    </div>
  )
}

export function EReader(props: EReaderProps) {
  const { onClose, notes, onAddNote, onReact, onProgress, progressNotice, library } = props
  const sourceProject = "project" in props ? props.project : null
  const sourceBook = "book" in props ? props.book : null
  const progressKey = "progressKey" in props ? props.progressKey : null
  const book = useMemo(() => sourceBook ?? buildReaderBook(sourceProject as QuillProject), [sourceBook, sourceProject])
  // Reading position is saved per project, or per book for shared and published copies.
  const project = useMemo(
    () => sourceProject ?? { metadata: { name: book.title, createdAt: progressKey ?? book.title } },
    [book.title, progressKey, sourceProject],
  )
  const [pendingQuote, setPendingQuote] = useState("")
  const [noteText, setNoteText] = useState("")
  const [savingNote, setSavingNote] = useState(false)
  // Reactions sent for the quote now selected, so each button shows it landed.
  const [sentReactions, setSentReactions] = useState<ReactionKind[]>([])
  const [preferences, setPreferences] = useState<ReaderPreferences>(DEFAULT_READER_PREFERENCES)
  const [chapterIndex, setChapterIndex] = useState(0)
  const [pageIndex, setPageIndex] = useState(0)
  const [pageCount, setPageCount] = useState(1)
  const [measuredPages, setMeasuredPages] = useState<Record<string, number>>({})
  const [chromeVisible, setChromeVisible] = useState(true)
  const [panel, setPanel] = useState<ReaderPanel>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const pointerRef = useRef<{ id: number; x: number; y: number; t: number } | null>(null)
  // A page being turned by the reader's finger: how far, how fast, and how to go back if they let it fall back.
  const dragRef = useRef<{ turn: PageTurn; forward: boolean; width: number; x: number; t: number; speed: number; undo: () => void } | null>(null)
  const restoredRef = useRef(false)
  // Set once the reader moves themselves, so neither a late place from the server nor opening the book
  // is taken for reading it.
  const touchedRef = useRef(false)
  const preferLastPageRef = useRef(false)
  const chapterRef = useRef(book.chapters[0])
  // Search: what's typed, the match last chosen (marked on its page), and a count that turns to it once more
  // each time one is chosen, until the reader turns the page themselves.
  const [searchQuery, setSearchQuery] = useState("")
  const deferredQuery = useDeferredValue(searchQuery)
  const [searchHit, setSearchHit] = useState<{ chapterId: string; occurrence: number; query: string } | null>(null)
  const [searchOpened, setSearchOpened] = useState(false)
  const [seek, setSeek] = useState(0)
  const seekCountRef = useRef(0)

  const chapter = book.chapters[chapterIndex] ?? book.chapters[0]
  chapterRef.current = chapter
  const chapterNotes = useMemo(() => (notes ?? []).filter((note) => note.chapterId === chapter?.id), [chapter?.id, notes])
  const displayChapter = useMemo(() => {
    if (!chapter) return chapter
    let html = readerPageHtml(book, chapter)
    if (searchHit?.chapterId === chapter.id) html = markSearchHit(html, searchHit.query, searchHit.occurrence)
    if (chapterNotes.length === 0) return { ...chapter, html }
    return { ...chapter, html: highlightQuotes(html, chapterNotes.map((note) => note.quote).filter(Boolean)) }
  }, [book, chapter, chapterNotes, searchHit])
  // Each chapter's page as the reader shows it, built once the search is first opened.
  const searchPages = useMemo(
    () => (searchOpened ? book.chapters.map((entry) => (entry.kind === "cover" ? null : readerPageHtml(book, entry))) : []),
    [book, searchOpened],
  )
  const hits = useMemo(() => searchBook(searchPages, deferredQuery), [deferredQuery, searchPages])
  const searchCount =
    deferredQuery.trim().length < SEARCH_MIN
      ? "Type at least two letters"
      : hits.length === 0
        ? "No matches"
        : hits.length >= SEARCH_LIMIT
          ? `${SEARCH_LIMIT}+ matches`
          : `${hits.length} ${hits.length === 1 ? "match" : "matches"}`
  const commenting = Boolean(onAddNote) || Boolean(notes)

  const counts = useMemo(
    () => getChapterPageCounts(book.chapters, measuredPages, preferences.fontSize),
    [book.chapters, measuredPages, preferences.fontSize],
  )
  const totalPages = counts.reduce((sum, count) => sum + count, 0)
  const globalPage = toGlobalPage(counts, chapterIndex, pageIndex)

  useEffect(() => {
    setPreferences(loadReaderPreferences())
  }, [])

  const libraryRef = useRef(library)
  libraryRef.current = library
  const askingLibrary = library !== undefined && library.entry === undefined
  useEffect(() => {
    if (restoredRef.current || book.chapters.length === 0 || askingLibrary) return
    restoredRef.current = true
    if (touchedRef.current) return
    const local = loadReaderProgress(project)
    const remote = remotePlace(libraryRef.current?.entry, (value) =>
      typeof value.chapterId === "string" && typeof value.pageIndex === "number" && value.pageIndex >= 0
        ? { chapterId: value.chapterId, pageIndex: Math.floor(value.pageIndex) }
        : null,
    )
    const saved = remote && !(local?.at && local.at >= remote.at) ? remote : local
    if (!saved) return
    const index = book.chapters.findIndex((entry) => entry.id === saved.chapterId)
    if (index < 0) return
    setChapterIndex(index)
    setPageIndex(saved.pageIndex)
  }, [askingLibrary, book.chapters, project])

  useEffect(() => {
    if (!chapter || !touchedRef.current) return
    saveReaderProgress(project, { chapterId: chapter.id, pageIndex, at: new Date().toISOString() })
    if (totalPages > 0) {
      libraryRef.current?.report({ fraction: Math.min(1, (globalPage + 1) / totalPages), place: JSON.stringify({ chapterId: chapter.id, pageIndex }) })
    }
  }, [chapter, globalPage, pageIndex, project, totalPages])

  const onProgressRef = useRef(onProgress)
  onProgressRef.current = onProgress
  useEffect(() => {
    if (!chapter || chapter.kind !== "chapter" || pageCount < 1) return
    onProgressRef.current?.({ chapterId: chapter.id, fraction: Math.min(1, (pageIndex + 1) / pageCount) })
  }, [chapter, pageIndex, pageCount])

  useEffect(() => {
    setSentReactions([])
  }, [pendingQuote])

  useEffect(() => {
    saveReaderPreferences(preferences)
  }, [preferences])

  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    overlay.focus()

    // Menus that open the reader hand focus back to their trigger as they finish closing,
    // which would send arrow keys and Escape to the page underneath. Keep focus in the reader.
    const keepFocusInReader = (event: FocusEvent) => {
      if (event.target instanceof Node && !overlay.contains(event.target)) {
        overlay.focus()
      }
    }
    document.addEventListener("focusin", keepFocusInReader)
    return () => document.removeEventListener("focusin", keepFocusInReader)
  }, [])

  // A panel closing takes the focused search field or chapter with it, leaving the keys to the page behind.
  useEffect(() => {
    const overlay = overlayRef.current
    if (panel === null && overlay && !overlay.contains(document.activeElement)) overlay.focus()
  }, [panel])

  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  const goToChapter = useCallback((nextIndex: number, nextPage = 0, lastPage = false) => {
    const max = book.chapters.length - 1
    const clamped = Math.min(Math.max(nextIndex, 0), Math.max(max, 0))
    touchedRef.current = true
    preferLastPageRef.current = lastPage
    setSeek(0)
    setChapterIndex(clamped)
    setPageIndex(lastPage ? 0 : Math.max(0, nextPage))
    setPanel(null)
  }, [book.chapters.length])

  const chooseHit = (hit: ReaderSearchHit) => {
    const target = book.chapters[hit.chapterIndex]
    if (!target) return
    goToChapter(hit.chapterIndex)
    setSearchHit({ chapterId: target.id, occurrence: hit.occurrence, query: deferredQuery })
    seekCountRef.current += 1
    setSeek(seekCountRef.current)
    setChromeVisible(false)
  }
  const handleMark = useCallback((page: number) => setPageIndex(page), [])

  const canNext = pageIndex < pageCount - 1 || chapterIndex < book.chapters.length - 1
  const canPrev = pageIndex > 0 || chapterIndex > 0

  const stepNext = () => {
    if (pageIndex < pageCount - 1) {
      touchedRef.current = true
      preferLastPageRef.current = false
      setSeek(0)
      setPageIndex((current) => current + 1)
      return
    }
    if (chapterIndex < book.chapters.length - 1) {
      goToChapter(chapterIndex + 1, 0, false)
    }
  }

  const stepPrev = () => {
    if (pageIndex > 0) {
      touchedRef.current = true
      preferLastPageRef.current = false
      setSeek(0)
      setPageIndex((current) => current - 1)
      return
    }
    if (chapterIndex > 0) {
      goToChapter(chapterIndex - 1, 0, true)
    }
  }

  const pageElement = () => overlayRef.current?.querySelector<HTMLElement>(".e-reader-frame") ?? null

  // A page turned by a tap, a key or a swipe, turning as the reader chose (Appearance → Page turns).
  const turn = (forward: boolean) => {
    if (forward ? !canNext : !canPrev) return
    const step = forward ? stepNext : stepPrev
    const host = overlayRef.current
    if (preferences.pageTurn === "none" || !host || dragRef.current) return step()
    void turnPage({ host, page: pageElement, style: preferences.pageTurn, forward, change: () => flushSync(step) })
  }
  const goNext = () => turn(true)
  const goPrev = () => turn(false)

  const handlePageCount = useCallback((count: number) => {
    const nextCount = Math.max(1, count)
    const currentChapter = chapterRef.current
    setPageCount(nextCount)
    if (currentChapter) {
      setMeasuredPages((prev) => (prev[currentChapter.id] === nextCount ? prev : { ...prev, [currentChapter.id]: nextCount }))
    }
    setPageIndex((current) => {
      if (preferLastPageRef.current) {
        preferLastPageRef.current = false
        return nextCount - 1
      }
      return Math.min(current, nextCount - 1)
    })
  }, [])

  const handleTap = (clientX: number) => {
    const bounds = overlayRef.current?.getBoundingClientRect()
    if (!bounds) return
    const x = (clientX - bounds.left) / bounds.width
    // As in Apple Books: a tap in the middle shows or hides the bars, one at a side turns the page and
    // hides them; with a panel open, a tap only closes it.
    if (panel) return setPanel(null)
    if (x >= 0.28 && x <= 0.72) return setChromeVisible((shown) => !shown)
    setChromeVisible(false)
    if (x < 0.28) goPrev()
    else goNext()
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("[data-reader-chrome]")) return
    pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, t: Date.now() }
  }

  // Dragging turns the page under the finger, as a book's does; letting go finishes the turn, or lets the
  // page fall back if it hadn't gone far. Not where words are selected to comment on: there a swipe turns.
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointerRef.current
    if (!start || start.id !== event.pointerId) return
    const drag = dragRef.current
    const dx = event.clientX - start.x
    if (drag) {
      const now = performance.now()
      const moved = (drag.forward ? drag.x - event.clientX : event.clientX - drag.x) / Math.max(1, now - drag.t)
      drag.speed = drag.speed * 0.6 + moved * 0.4
      drag.x = event.clientX
      drag.t = now
      drag.turn.set((drag.forward ? -dx : dx) / (drag.width * 0.8))
      return
    }
    const host = overlayRef.current
    const dy = event.clientY - start.y
    if (!host || onAddNote || onReact || preferences.pageTurn === "none") return
    if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.15) return
    const forward = dx < 0
    if (forward ? !canNext : !canPrev) return
    const was = { chapterIndex, pageIndex }
    const bounds = host.getBoundingClientRect()
    try {
      // Keeps the drag when the finger leaves the page.
      host.setPointerCapture(event.pointerId)
    } catch {
      // A pointer the browser no longer has can't be held; the drag still ends on its own.
    }
    const turning = startTurn({
      host,
      page: pageElement,
      style: preferences.pageTurn,
      forward,
      lead: start.y - bounds.top < bounds.height / 2 ? "top" : "bottom",
      change: () => flushSync(forward ? stepNext : stepPrev),
    })
    dragRef.current = {
      turn: turning,
      forward,
      width: bounds.width,
      x: event.clientX,
      t: performance.now(),
      speed: 0,
      undo: () => {
        preferLastPageRef.current = false
        setChapterIndex(was.chapterIndex)
        setPageIndex(was.pageIndex)
      },
    }
    turning.set((forward ? -dx : dx) / (bounds.width * 0.8))
  }

  const letGo = (drag: NonNullable<typeof dragRef.current>, cancelled = false) => {
    dragRef.current = null
    // A flick finishes the turn however short; a page let go of turning back falls back.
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
    // Selecting text to comment on or react to shouldn't turn the page.
    if ((onAddNote || onReact) && chapter?.kind === "chapter") {
      const selection = window.getSelection()
      const selected = selection && !selection.isCollapsed ? normalizeAnchorText(selection.toString()) : ""
      if (selected && overlayRef.current?.contains(selection?.anchorNode ?? null)) {
        setPendingQuote(selected.slice(0, MAX_QUOTE_LENGTH))
        setChromeVisible(true)
        setPanel("notes")
        return
      }
    }
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    const dt = Date.now() - start.t
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      if (dx < 0) goNext()
      else goPrev()
      return
    }
    if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 450) {
      handleTap(event.clientX)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest("textarea, input")) {
      if (event.key === "Escape") setPanel(null)
      return
    }
    // A paged book can't be found in by the browser, so its own Find opens the reader's search.
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault()
      setChromeVisible(true)
      setSearchOpened(true)
      setPanel("search")
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      // Focus stays in the reader, so a second Escape closes it.
      if (panel) {
        setPanel(null)
        overlayRef.current?.focus()
      } else onClose()
      return
    }
    if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") {
      event.preventDefault()
      goNext()
      return
    }
    if (event.key === "ArrowLeft" || event.key === "PageUp") {
      event.preventDefault()
      goPrev()
    }
  }

  const setTheme = (theme: ReaderTheme) => {
    setPreferences((prev) => ({ ...prev, theme }))
  }

  const setFont = (font: ReaderFont) => {
    setPreferences((prev) => ({ ...prev, font }))
  }

  const bumpFont = (delta: number) => {
    setPreferences((prev) => ({
      ...prev,
      fontSize: Math.min(32, Math.max(14, prev.fontSize + delta)),
    }))
  }

  const togglePanel = (next: NonNullable<ReaderPanel>) => {
    setChromeVisible(true)
    if (next === "search") setSearchOpened(true)
    setPanel((current) => (current === next ? null : next))
  }

  const jumpToGlobal = (nextGlobal: number) => {
    const located = fromGlobalPage(counts, nextGlobal)
    touchedRef.current = true
    preferLastPageRef.current = false
    setSeek(0)
    setChapterIndex(located.chapterIndex)
    setPageIndex(located.pageIndex)
  }

  // Listen: the book read aloud from the page the reader is on, a sentence at a time and lit as it's
  // read, turning the pages and going on into the next chapter. A page the reader turns to themselves
  // while it reads is where it carries on from.
  const speech = useSpeech()
  const { say, stop: silence } = speech
  const flowRef = useRef<HTMLDivElement>(null)
  const [listening, setListening] = useState<"idle" | "playing" | "paused">("idle")
  const [listenPlace, setListenPlace] = useState<{ index: number; count: number } | null>(null)
  const listenRunRef = useRef(0)
  // The page reading last turned to, so a turn it didn't make is told apart.
  const listenAtRef = useRef<{ chapterIndex: number; pageIndex: number } | null>(null)
  const sentenceRef = useRef(0)
  const placeRef = useRef({ chapterIndex, pageIndex })
  placeRef.current = { chapterIndex, pageIndex }

  const stopListening = useCallback(() => {
    listenRunRef.current += 1
    silence()
    listenAtRef.current = null
    setListening("idle")
    setListenPlace(null)
    lightSentence(null)
  }, [silence])

  // Reads from sentence `from` of the chapter on the page, or (null) from the first on the page.
  const listenFrom = useCallback(
    (from: number | null) => {
      silence()
      listenRunRef.current += 1
      const run = listenRunRef.current
      setListening("playing")
      listenAtRef.current = placeRef.current
      const readOn = async () => {
        let index = from
        for (;;) {
          if (run !== listenRunRef.current) return
          const flow = flowRef.current
          if (!flow) return stopListening()
          const sentences = pageSentences(flow)
          if (index === null) {
            const page = placeRef.current.pageIndex
            index = sentences.findIndex((sentence) => pageOf(sentence.range, flow) >= page)
            if (index < 0) index = sentences.length
          }
          if (index >= sentences.length) {
            // The chapter is read: on into the next, once it's on the page.
            const next = placeRef.current.chapterIndex + 1
            const nextChapter = book.chapters[next]
            if (!nextChapter) return stopListening()
            listenAtRef.current = { chapterIndex: next, pageIndex: 0 }
            touchedRef.current = true
            preferLastPageRef.current = false
            setSeek(0)
            setChapterIndex(next)
            setPageIndex(0)
            await chapterShown(flowRef, nextChapter.id)
            index = 0
            continue
          }
          const sentence = sentences[index]
          const page = pageOf(sentence.range, flow)
          if (page !== placeRef.current.pageIndex) {
            listenAtRef.current = { chapterIndex: placeRef.current.chapterIndex, pageIndex: page }
            touchedRef.current = true
            setPageIndex(page)
          }
          sentenceRef.current = index
          lightSentence(sentence.range)
          setListenPlace({ index: index + 1, count: sentences.length })
          const done = await say(
            sentence.text,
            sentences.slice(index + 1, index + 3).map((entry) => entry.text),
          )
          if (run !== listenRunRef.current) return
          if (!done) return stopListening()
          index += 1
        }
      }
      void readOn()
    },
    [book.chapters, say, silence, stopListening],
  )

  // A page the reader turned to while it reads: it carries on from the top of that page.
  useEffect(() => {
    if (listening === "idle") return
    const at = listenAtRef.current
    if (at && at.chapterIndex === chapterIndex && at.pageIndex === pageIndex) return
    if (listening === "paused") stopListening()
    else listenFrom(null)
  }, [chapterIndex, pageIndex, listening, listenFrom, stopListening])

  // Closing the book stops it; the voice itself stops with the page (components/read-aloud-speech.ts).
  useEffect(
    () => () => {
      listenRunRef.current += 1
      lightSentence(null)
    },
    [],
  )

  const startListening = () => {
    speech.prime()
    if (listening === "paused") {
      speech.resume()
      setListening("playing")
      return
    }
    listenFrom(null)
  }
  const pauseListening = () => {
    speech.pause()
    setListening("paused")
  }

  const saveNote = async () => {
    if (!onAddNote || !chapter || chapter.kind !== "chapter" || !noteText.trim()) return
    setSavingNote(true)
    try {
      const saved = await onAddNote({ chapterId: chapter.id, quote: pendingQuote, text: noteText })
      if (saved) {
        setNoteText("")
        setPendingQuote("")
        window.getSelection()?.removeAllRanges()
      }
    } finally {
      setSavingNote(false)
    }
  }

  const react = async (kind: ReactionKind) => {
    if (!onReact || !chapter || chapter.kind !== "chapter" || !pendingQuote || sentReactions.includes(kind)) return
    const sent = await onReact({ chapterId: chapter.id, quote: pendingQuote, kind })
    if (sent) setSentReactions((previous) => [...previous, kind])
  }

  // Pages left in the chapter, in the book, or the page of the book: tapped, it says the next of those.
  const place = readerLocation({ counter: preferences.counter, page: globalPage, pages: totalPages, chapterPage: pageIndex, chapterPages: pageCount })
  const cycleCounter = () => setPreferences((prev) => ({ ...prev, counter: nextReaderCounter(prev.counter) }))
  const setPageTurn = (pageTurn: ReaderPreferences["pageTurn"]) => setPreferences((prev) => ({ ...prev, pageTurn }))

  return (
    <div
      ref={overlayRef}
      className={cn("e-reader", `e-reader-${preferences.theme}`, (onAddNote || onReact) && "e-reader-selectable")}
      data-ereader="true"
      data-reader-theme={preferences.theme}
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
      {displayChapter ? (
        <ReaderFlow
          chapter={displayChapter}
          pageIndex={pageIndex}
          fontSize={preferences.fontSize}
          font={preferences.font}
          onPageCount={handlePageCount}
          seek={seek}
          onMark={handleMark}
          flowRef={flowRef}
        />
      ) : (
        <div className="e-reader-empty">This project has nothing to read yet.</div>
      )}

      {/* As a printed page: the book's title above, its page number below, while the buttons are hidden. */}
      <p className="e-reader-running-title" hidden={chromeVisible || chapter?.kind === "cover"} aria-hidden="true">
        {book.title}
      </p>
      <p className="e-reader-page-number" hidden={chromeVisible || chapter?.kind === "cover" || totalPages === 0} aria-hidden="true">
        {globalPage + 1}
      </p>

      <div data-reader-chrome="true" className={cn("e-reader-float e-reader-float-top", chromeVisible && "is-visible")}>
        <button type="button" className="e-reader-round" onClick={onClose} aria-label="Close reader">
          <X className="h-5 w-5" />
        </button>
        {chapter?.kind === "cover" || !place ? (
          <p className="e-reader-float-place">{chapter?.kind === "cover" ? "Cover" : ""}</p>
        ) : (
          <button
            type="button"
            className="e-reader-float-place"
            onClick={cycleCounter}
            aria-label={`${place}. Show it another way`}
            title="Show pages left in the chapter, in the book, or the page"
          >
            {place}
          </button>
        )}
        <div className="e-reader-float-group">
          {commenting ? (
            <button
              type="button"
              className={cn("e-reader-round", panel === "notes" && "is-active")}
              onClick={() => togglePanel("notes")}
              aria-label={`Comments${chapterNotes.length > 0 ? `, ${chapterNotes.length} on this chapter` : ""}`}
            >
              <MessageSquareQuote className="h-5 w-5" />
            </button>
          ) : null}
          {speech.supported ? (
            <button
              type="button"
              className={cn("e-reader-round", (panel === "listen" || listening !== "idle") && "is-active")}
              onClick={() => togglePanel("listen")}
              aria-label={listening === "idle" ? "Listen" : "Listening"}
            >
              <Headphones className="h-5 w-5" />
            </button>
          ) : null}
          <button
            type="button"
            className={cn("e-reader-round", panel === "toc" && "is-active")}
            onClick={() => togglePanel("toc")}
            aria-label="Table of contents"
          >
            <List className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        data-reader-chrome="true"
        className={cn("e-reader-float e-reader-float-bottom", chromeVisible && panel !== "appearance" && "is-visible")}
      >
        <button
          type="button"
          className={cn("e-reader-round", panel === "search" && "is-active")}
          onClick={() => togglePanel("search")}
          aria-label="Search this book"
        >
          <Search className="h-5 w-5" />
        </button>
        <label className="e-reader-float-scrubber">
          <span className="sr-only">Reading progress</span>
          <input
            type="range"
            min={0}
            max={Math.max(0, totalPages - 1)}
            value={globalPage}
            onChange={(event) => jumpToGlobal(Number(event.target.value))}
            aria-valuetext={`Page ${globalPage + 1} of ${totalPages}`}
          />
        </label>
        <button type="button" className="e-reader-round" onClick={() => togglePanel("appearance")} aria-label="Themes and settings">
          <span className="e-reader-aa" aria-hidden="true">
            A<small>A</small>
          </span>
        </button>
      </div>

      {panel === "search" && chromeVisible ? (
        <div data-reader-chrome="true" className="e-reader-panel e-reader-search" role="search" aria-label="Search this book">
          <label className="e-reader-search-field">
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <input
              type="search"
              autoFocus
              enterKeyHint="search"
              value={searchQuery}
              placeholder="Search this book"
              aria-label="Search this book"
              onChange={(event) => {
                setSearchQuery(event.target.value)
                if (!event.target.value.trim()) setSearchHit(null)
              }}
              onKeyDown={(event) => {
                // Escape closes the search (the reader hears it) without emptying it; Enter goes to the first match.
                if (event.key === "Escape") event.preventDefault()
                if (event.key === "Enter" && hits[0]) chooseHit(hits[0])
              }}
            />
          </label>
          <p className="e-reader-search-count" aria-live="polite">
            {searchCount}
          </p>
          {hits.length > 0 ? (
            <ul>
              {hits.map((hit) => (
                <li key={`${hit.chapterIndex}-${hit.occurrence}`}>
                  <button type="button" onClick={() => chooseHit(hit)}>
                    <span className="e-reader-search-chapter">{book.chapters[hit.chapterIndex]?.title}</span>
                    <span className="e-reader-search-snippet">
                      …{hit.before}
                      <mark>{hit.match}</mark>
                      {hit.after}…
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {panel === "toc" && chromeVisible ? (
        <nav data-reader-chrome="true" className="e-reader-panel" aria-label="Table of contents">
          <h2>Contents</h2>
          {progressNotice ? <p className="e-reader-note-hint">{progressNotice}</p> : null}
          <ul>
            {book.chapters.map((entry, index) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className={cn(index === chapterIndex && "is-current")}
                  onClick={() => goToChapter(index, 0, false)}
                >
                  <span>{entry.kind === "cover" ? "Cover" : entry.title}</span>
                  {entry.kind === "chapter" ? <em>{entry.wordCount} words</em> : null}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {panel === "listen" && chromeVisible ? (
        <div data-reader-chrome="true" className="e-reader-panel e-reader-listen" aria-label="Listen">
          <h2>Listen</h2>
          <div className="e-reader-listen-controls">
            <button type="button" aria-label="Previous sentence" disabled={listening === "idle"} onClick={() => listenFrom(Math.max(0, sentenceRef.current - 1))}>
              <ChevronLeft className="h-5 w-5" />
            </button>
            {listening === "playing" ? (
              <button type="button" className="is-main" aria-label="Pause" onClick={pauseListening}>
                <Pause className="h-5 w-5" />
              </button>
            ) : (
              <button type="button" className="is-main" aria-label={listening === "paused" ? "Resume" : "Read from this page"} onClick={startListening}>
                <Play className="h-5 w-5" />
              </button>
            )}
            <button type="button" aria-label="Next sentence" disabled={listening === "idle"} onClick={() => listenFrom(sentenceRef.current + 1)}>
              <ChevronRight className="h-5 w-5" />
            </button>
            <button type="button" aria-label="Stop" disabled={listening === "idle"} onClick={stopListening}>
              <Square className="h-4 w-4" />
            </button>
          </div>
          <p className="e-reader-listen-place" aria-live="polite">
            {listenPlace ? `Sentence ${listenPlace.index} of ${listenPlace.count} in this chapter` : "From the top of this page, on through the book."}
          </p>
          {speech.note ? <p className="e-reader-note-hint">{speech.note}</p> : null}
          <div className="e-reader-listen-options">
            <label>
              <span>Voice</span>
              <select value={speech.voiceId} onChange={(event) => speech.setVoiceId(event.target.value)}>
                {speech.voices.map((voice) => (
                  <option key={voice.id || "default"} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Speed</span>
              <select value={speech.rate} onChange={(event) => speech.setRate(event.target.value)}>
                {RATES.map((value) => (
                  <option key={value} value={value}>
                    {value}×
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      ) : null}

      {panel === "notes" && chromeVisible ? (
        <div data-reader-chrome="true" className="e-reader-panel e-reader-notes" aria-label="Comments">
          <h2>Comments · {chapter?.kind === "cover" ? "Cover" : chapter?.title}</h2>
          {progressNotice ? <p className="e-reader-note-hint">{progressNotice}</p> : null}
          {onAddNote ? (
            chapter?.kind === "chapter" ? (
              <div className="e-reader-note-form">
                {pendingQuote ? (
                  <blockquote>
                    “{pendingQuote}”
                    <button type="button" onClick={() => setPendingQuote("")} aria-label="Remove quote">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </blockquote>
                ) : null}
                {pendingQuote && onReact ? (
                  <div className="e-reader-reactions" role="group" aria-label="React to these words">
                    {REACTIONS.map(({ kind, label, icon: Icon }) => {
                      const sent = sentReactions.includes(kind)
                      return (
                        <button key={kind} type="button" aria-pressed={sent} className={cn(sent && "is-sent")} onClick={() => void react(kind)}>
                          {sent ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
                          {label}
                        </button>
                      )
                    })}
                  </div>
                ) : null}
                {pendingQuote ? null : (
                  <p className="e-reader-note-hint">
                    {onReact
                      ? "Select words on the page to react to them or quote them, or comment on the whole chapter."
                      : "Select words on the page to quote them, or comment on the whole chapter."}
                  </p>
                )}
                <textarea
                  value={noteText}
                  maxLength={1000}
                  rows={3}
                  placeholder="What did this make you feel or wonder?"
                  aria-label="Your comment"
                  onChange={(event) => setNoteText(event.target.value)}
                />
                <button type="button" className="e-reader-note-save" disabled={savingNote || !noteText.trim()} onClick={() => void saveNote()}>
                  {savingNote ? "Saving…" : "Leave comment"}
                </button>
              </div>
            ) : (
              <p className="e-reader-note-hint">Turn to a chapter to comment on it.</p>
            )
          ) : null}
          {chapterNotes.length > 0 ? (
            <ul className="e-reader-note-list">
              {chapterNotes.map((note) => (
                <li key={note.id}>
                  <p className="e-reader-note-meta">{note.authorName}</p>
                  {note.quote ? <blockquote>“{note.quote}”</blockquote> : null}
                  <p>{note.text}</p>
                </li>
              ))}
            </ul>
          ) : onAddNote ? null : (
            <p className="e-reader-note-hint">No comments on this chapter.</p>
          )}
        </div>
      ) : null}

      {panel === "appearance" && chromeVisible ? (
        <section data-reader-chrome="true" className="e-reader-sheet" aria-label="Themes and settings">
          <div className="e-reader-sheet-head">
            <button type="button" className="e-reader-round is-small" onClick={() => setPanel(null)} aria-label="Close themes and settings">
              <X className="h-4 w-4" />
            </button>
            <h2>Themes &amp; Settings</h2>
          </div>
          <div className="e-reader-size" role="group" aria-label="Text size">
            <button type="button" onClick={() => bumpFont(-1)} disabled={preferences.fontSize <= 14} aria-label="Smaller text">
              A
            </button>
            <i aria-hidden="true" />
            <span aria-live="polite">{preferences.fontSize} px</span>
            <i aria-hidden="true" />
            <button type="button" onClick={() => bumpFont(1)} disabled={preferences.fontSize >= 32} aria-label="Larger text">
              A
            </button>
          </div>
          <ThemeRow theme={preferences.theme} onChange={setTheme} />
          <div className="e-reader-font-tiles" role="group" aria-label="Typeface">
            {READER_FONT_TILES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={cn("e-reader-tile", preferences.font === entry.id && "is-active")}
                aria-pressed={preferences.font === entry.id}
                onClick={() => setFont(entry.id)}
              >
                <span className={cn("e-reader-tile-aa", entry.className)} aria-hidden="true">
                  Aa
                </span>
                {entry.label}
              </button>
            ))}
          </div>
          <p className="e-reader-option-label" id="e-reader-page-turns">
            Page turns
          </p>
          <div className="e-reader-segmented" role="group" aria-labelledby="e-reader-page-turns">
            {READER_PAGE_TURNS.map((option) => (
              <button key={option.id} type="button" className={cn(preferences.pageTurn === option.id && "is-active")} aria-pressed={preferences.pageTurn === option.id} onClick={() => setPageTurn(option.id)}>
                {option.label}
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
