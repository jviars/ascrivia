"use client"

import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react"
import { flushSync } from "react-dom"
import {
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Headphones,
  Heart,
  Highlighter,
  Hourglass,
  Laugh,
  List,
  MessageSquareQuote,
  NotebookPen,
  Pause,
  Play,
  Search,
  Square,
  X,
  type LucideIcon,
} from "lucide-react"
import { normalizeAnchorText } from "@/lib/comment-utils"
import type { ReactionKind } from "@/lib/community/types"
import { addMark, editMark, MARK_NOTE_MAX, MARK_QUOTE_MAX, removeMark, type LibraryEntryView, type ReaderMark } from "@/lib/library"
import { notifyFailure } from "@/lib/notify"
import { markSearchHit, searchBook, SEARCH_LIMIT, SEARCH_MIN, type ReaderSearchHit } from "@/lib/reader-search"
import { cn } from "@/lib/utils"
import type { AscriviaProject } from "@/lib/project-types"
import { remotePlace, type LibraryPlace } from "@/components/library/use-library-place"
import { RATES, useSpeech } from "@/components/read-aloud-speech"
import { lightSentence, pageOf, pageSentences, resumeAt } from "@/components/reader/listen"
import { lightMarks, pageOpening, quoteFinder } from "@/components/reader/marks"
import { ReaderLucy } from "@/components/lucy/desk-lucy"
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
type EReaderSource = { project: AscriviaProject } | { book: ReaderBook; progressKey: string }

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

type ReaderPanel = "toc" | "appearance" | "notes" | "search" | "listen" | "marks" | null

// Listen's sleep timer: off, at the end of the chapter, or after so many minutes.
type SleepChoice = "off" | "chapter" | "15" | "30" | "45" | "60"
const SLEEP_CHOICES: { id: SleepChoice; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "chapter", label: "End of chapter" },
  { id: "15", label: "15 minutes" },
  { id: "30", label: "30 minutes" },
  { id: "45", label: "45 minutes" },
  { id: "60", label: "1 hour" },
]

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
  const book = useMemo(() => sourceBook ?? buildReaderBook(sourceProject as AscriviaProject), [sourceBook, sourceProject])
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
  // A Library book has highlights and bookmarks, kept with what the reader keeps about it.
  const markBook = library?.book ?? null
  const marking = Boolean(markBook)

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
        ? {
            chapterId: value.chapterId,
            pageIndex: Math.floor(value.pageIndex),
            ...(typeof value.sentence === "number" && value.sentence >= 0 ? { sentence: Math.floor(value.sentence) } : {}),
          }
        : null,
    )
    const saved = remote && !(local?.at && local.at >= remote.at) ? remote : local
    if (!saved) return
    const index = book.chapters.findIndex((entry) => entry.id === saved.chapterId)
    if (index < 0) return
    if (saved.sentence !== undefined) listenSpotRef.current = { chapterId: saved.chapterId, sentence: saved.sentence }
    setChapterIndex(index)
    setPageIndex(saved.pageIndex)
  }, [askingLibrary, book.chapters, project])

  // The sentence Listen last read, kept with the page so it picks up there next time, on any device.
  const listenSpotRef = useRef<{ chapterId: string; sentence: number } | null>(null)
  const [listenSpoken, setListenSpoken] = useState(0)
  useEffect(() => {
    if (!chapter || !touchedRef.current) return
    const spot = listenSpotRef.current
    const place = { chapterId: chapter.id, pageIndex, ...(spot?.chapterId === chapter.id ? { sentence: spot.sentence } : {}) }
    saveReaderProgress(project, { ...place, at: new Date().toISOString() })
    if (totalPages > 0) {
      libraryRef.current?.report({ fraction: Math.min(1, (globalPage + 1) / totalPages), place: JSON.stringify(place) })
    }
  }, [chapter, globalPage, pageIndex, project, totalPages, listenSpoken])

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
    // With a mouse, dragging selects words to highlight; a finger selects them with a long press.
    if (marking && event.pointerType === "mouse") return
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
    // Words just selected to highlight aren't a swipe.
    if (marking) {
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed && flowRef.current?.contains(selection.anchorNode)) return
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
  // while it reads is where it carries on from. Started again on the page where it stopped, it picks up
  // at the sentence it stopped at. A sleep timer stops it after a while or at the end of the chapter,
  // once the sentence being read is done.
  const speech = useSpeech()
  const [sleep, setSleepState] = useState<SleepChoice>("off")
  const [sleepAt, setSleepAt] = useState<number | null>(null)
  const sleepRef = useRef<{ choice: SleepChoice; at: number | null }>({ choice: "off", at: null })
  const setSleep = (choice: SleepChoice) => {
    const at = choice === "off" || choice === "chapter" ? null : Date.now() + Number(choice) * 60_000
    sleepRef.current = { choice, at }
    setSleepState(choice)
    setSleepAt(at)
  }
  const [resumesHere, setResumesHere] = useState(false)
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
            index = resumeAt(sentences, flow, page, book.chapters[placeRef.current.chapterIndex]?.id, listenSpotRef.current)
          }
          if (index >= sentences.length) {
            // The chapter is read: on into the next, once it's on the page, unless the sleep timer says stop.
            if (sleepRef.current.choice === "chapter") {
              setSleep("off")
              return stopListening()
            }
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
          const chapterId = book.chapters[placeRef.current.chapterIndex]?.id
          if (chapterId) listenSpotRef.current = { chapterId, sentence: index }
          touchedRef.current = true
          setListenSpoken((count) => count + 1)
          lightSentence(sentence.range)
          setListenPlace({ index: index + 1, count: sentences.length })
          const done = await say(
            sentence.text,
            sentences.slice(index + 1, index + 3).map((entry) => entry.text),
          )
          if (run !== listenRunRef.current) return
          if (!done) return stopListening()
          index += 1
          const { at } = sleepRef.current
          if (at !== null && Date.now() >= at) {
            // Stopped on the next sentence, so it picks up there.
            if (chapterId) listenSpotRef.current = { chapterId, sentence: index }
            setListenSpoken((count) => count + 1)
            setSleep("off")
            return stopListening()
          }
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

  // Whether Listen would pick up at the sentence it stopped at, said in the panel before it starts.
  useEffect(() => {
    const flow = flowRef.current
    const spot = listenSpotRef.current
    if (panel !== "listen" || listening !== "idle" || !flow || !chapter || spot?.chapterId !== chapter.id) return setResumesHere(false)
    const sentences = pageSentences(flow)
    setResumesHere(spot.sentence < sentences.length && resumeAt(sentences, flow, pageIndex, chapter.id, spot) === spot.sentence)
  }, [panel, listening, chapter, pageIndex, listenSpoken])

  // The phone's lock screen and headphones play, pause and skip a sentence, and say what's being read.
  const mediaRef = useRef({ play: startListening, pause: pauseListening, stop: stopListening, back: () => {}, on: () => {} })
  mediaRef.current = {
    play: startListening,
    pause: pauseListening,
    stop: stopListening,
    back: () => listenFrom(Math.max(0, sentenceRef.current - 1)),
    on: () => listenFrom(sentenceRef.current + 1),
  }
  const chapterTitle = chapter?.kind === "chapter" ? chapter.title : book.title
  const listenIdle = listening === "idle"
  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : undefined
    if (!session || listenIdle) return
    session.metadata = new MediaMetadata({
      title: chapterTitle,
      artist: book.author ?? "",
      album: book.title,
      artwork: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
    })
    const actions: [MediaSessionAction, () => void][] = [
      ["play", () => mediaRef.current.play()],
      ["pause", () => mediaRef.current.pause()],
      ["stop", () => mediaRef.current.stop()],
      ["previoustrack", () => mediaRef.current.back()],
      ["nexttrack", () => mediaRef.current.on()],
    ]
    for (const [action, handler] of actions) {
      try {
        session.setActionHandler(action, handler)
      } catch {
        // A browser without this action leaves it out.
      }
    }
    return () => {
      session.metadata = null
      for (const [action] of actions) {
        try {
          session.setActionHandler(action, null)
        } catch {
          // As above.
        }
      }
    }
  }, [listenIdle, chapterTitle, book.author, book.title])
  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.mediaSession) navigator.mediaSession.playbackState = listening === "idle" ? "none" : listening
  }, [listening])

  // Highlights and bookmarks: a Library book's, kept on the server with what the reader keeps about it
  // (lib/library.ts), so they're on every device and only theirs. Words selected on the page can be
  // highlighted, with a note or without, and a page bookmarked; the panel lists them all in the book's
  // order and goes to each. A bookmark finds its page by the page's first words, at any text size.
  const [marks, setMarks] = useState<ReaderMark[]>([])
  const libraryEntry = library?.entry
  useEffect(() => {
    if (libraryEntry) setMarks(libraryEntry.marks ?? [])
  }, [libraryEntry])
  const keepMarks = (entry: LibraryEntryView) => setMarks(entry.marks)
  const [selectedQuote, setSelectedQuote] = useState("")
  const [markQuote, setMarkQuote] = useState("")
  const [markNote, setMarkNote] = useState("")
  const [editingMark, setEditingMark] = useState<{ id: string; note: string } | null>(null)
  const [markBusy, setMarkBusy] = useState(false)
  const [bookmarkHere, setBookmarkHere] = useState<ReaderMark | null>(null)

  // Words selected on the page, read a moment after the selection settles (a long press, or a mouse drag).
  useEffect(() => {
    if (!marking) return
    let timer = 0
    const read = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const selection = window.getSelection()
        const inPage = selection && !selection.isCollapsed && flowRef.current?.contains(selection.anchorNode)
        setSelectedQuote(inPage ? normalizeAnchorText(selection.toString()).slice(0, MARK_QUOTE_MAX) : "")
      }, 250)
    }
    document.addEventListener("selectionchange", read)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("selectionchange", read)
    }
  }, [marking])

  const chapterMarks = useMemo(() => marks.filter((mark) => mark.chapterId === chapter?.id), [marks, chapter?.id])
  // Lights this chapter's highlights, and says whether this page is bookmarked.
  useEffect(() => {
    const flow = flowRef.current
    if (!marking || !flow) return
    const find = quoteFinder(flow)
    lightMarks(chapterMarks.flatMap((mark) => (mark.kind === "highlight" ? (find(mark.quote) ?? []) : [])))
    setBookmarkHere(
      chapterMarks.find((mark) => {
        if (mark.kind !== "bookmark") return false
        const range = find(mark.quote)
        return range !== null && pageOf(range, flow) === pageIndex
      }) ?? null,
    )
  }, [marking, chapterMarks, displayChapter, pageIndex, pageCount])
  useEffect(() => () => lightMarks([]), [])

  // In the book's order: by chapter, then where the words are in it.
  const sortedMarks = useMemo(() => {
    const order = new Map(book.chapters.map((entry, index) => [entry.id, index]))
    const texts = new Map<string, string>()
    const at = (mark: ReaderMark) => {
      let text = texts.get(mark.chapterId)
      if (text === undefined) {
        text = normalizeAnchorText((book.chapters[order.get(mark.chapterId) ?? -1]?.html ?? "").replace(/<[^>]+>/g, " "))
        texts.set(mark.chapterId, text)
      }
      return text.indexOf(mark.quote)
    }
    return [...marks].sort((left, right) => (order.get(left.chapterId) ?? 1e9) - (order.get(right.chapterId) ?? 1e9) || at(left) - at(right))
  }, [book.chapters, marks])

  const highlight = async (quote: string, note = "") => {
    if (!markBook || chapter?.kind !== "chapter" || !quote) return false
    setMarkBusy(true)
    try {
      keepMarks(await addMark(markBook, { kind: "highlight", chapterId: chapter.id, chapter: chapter.title, quote, note }))
      window.getSelection()?.removeAllRanges()
      setSelectedQuote("")
      return true
    } catch (error) {
      notifyFailure(error, "Those words couldn’t be highlighted. Try again.")
      return false
    } finally {
      setMarkBusy(false)
    }
  }

  const toggleBookmark = async () => {
    const flow = flowRef.current
    if (!markBook || !chapter || !flow) return
    const quote = bookmarkHere ? null : pageOpening(flow, pageIndex)
    if (!bookmarkHere && !quote) return notifyFailure(null, "This page has no words to find it again by, so it can’t be bookmarked.")
    setMarkBusy(true)
    try {
      if (bookmarkHere) keepMarks(await removeMark(markBook, bookmarkHere.id))
      else if (quote) keepMarks(await addMark(markBook, { kind: "bookmark", chapterId: chapter.id, chapter: chapter.kind === "cover" ? "Cover" : chapter.title, quote }))
    } catch (error) {
      notifyFailure(error, "The bookmark couldn’t be saved. Try again.")
    } finally {
      setMarkBusy(false)
    }
  }

  const saveMarkNote = async (id: string, note: string) => {
    if (!markBook) return
    setMarkBusy(true)
    try {
      keepMarks(await editMark(markBook, id, note))
      setEditingMark(null)
    } catch (error) {
      notifyFailure(error, "The note couldn’t be saved. Try again.")
    } finally {
      setMarkBusy(false)
    }
  }

  const forgetMark = async (id: string) => {
    if (!markBook) return
    setMarkBusy(true)
    try {
      keepMarks(await removeMark(markBook, id))
    } catch (error) {
      notifyFailure(error, "That couldn’t be removed. Try again.")
    } finally {
      setMarkBusy(false)
    }
  }

  const goToMark = async (mark: ReaderMark) => {
    const index = book.chapters.findIndex((entry) => entry.id === mark.chapterId)
    if (index < 0) return notifyFailure(null, "That chapter isn’t in the book any more.")
    goToChapter(index)
    setChromeVisible(false)
    await chapterShown(flowRef, mark.chapterId)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const flow = flowRef.current
    const range = flow ? quoteFinder(flow)(mark.quote) : null
    if (flow && range) setPageIndex(pageOf(range, flow))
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
      className={cn("e-reader", `e-reader-${preferences.theme}`, (onAddNote || onReact || marking) && "e-reader-selectable")}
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

      {bookmarkHere ? <span className="e-reader-ribbon" aria-hidden="true" /> : null}
      {chromeVisible ? null : <ReaderLucy night={preferences.theme === "night"} listening={listening === "playing"} />}

      {marking && selectedQuote && panel === null ? (
        <div data-reader-chrome="true" className="e-reader-select-bar" role="toolbar" aria-label="Selected words">
          <button type="button" disabled={markBusy} onPointerDown={(event) => event.preventDefault()} onClick={() => void highlight(selectedQuote)}>
            <Highlighter className="h-4 w-4" />
            Highlight
          </button>
          <button
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              setMarkQuote(selectedQuote)
              setMarkNote("")
              setChromeVisible(true)
              setPanel("marks")
            }}
          >
            <NotebookPen className="h-4 w-4" />
            Add a note
          </button>
        </div>
      ) : null}

      {panel === "marks" && chromeVisible ? (
        <div data-reader-chrome="true" className="e-reader-panel e-reader-notes e-reader-marks" aria-label="Bookmarks and highlights">
          <h2>Bookmarks &amp; highlights</h2>
          <button type="button" className="e-reader-mark-page" disabled={markBusy} aria-pressed={Boolean(bookmarkHere)} onClick={() => void toggleBookmark()}>
            {bookmarkHere ? <BookmarkCheck className="h-4 w-4" /> : <BookmarkPlus className="h-4 w-4" />}
            {bookmarkHere ? "This page is bookmarked. Remove it" : "Bookmark this page"}
          </button>
          {markQuote ? (
            <div className="e-reader-note-form">
              <blockquote>
                “{markQuote}”
                <button type="button" onClick={() => setMarkQuote("")} aria-label="Leave these words">
                  <X className="h-3.5 w-3.5" />
                </button>
              </blockquote>
              <textarea
                value={markNote}
                maxLength={MARK_NOTE_MAX}
                rows={3}
                autoFocus
                placeholder="A note, only for you"
                aria-label="Your note"
                onChange={(event) => setMarkNote(event.target.value)}
              />
              <button
                type="button"
                className="e-reader-note-save"
                disabled={markBusy}
                onClick={async () => {
                  if (await highlight(markQuote, markNote)) {
                    setMarkQuote("")
                    setMarkNote("")
                  }
                }}
              >
                {markNote.trim() ? "Highlight with this note" : "Highlight"}
              </button>
            </div>
          ) : null}
          {sortedMarks.length === 0 ? (
            <p className="e-reader-note-hint">Select words on the page to highlight them or add a note, or bookmark a page to come back to. Only you see them.</p>
          ) : (
            <ul className="e-reader-note-list e-reader-mark-list">
              {sortedMarks.map((mark) => (
                <li key={mark.id}>
                  <button type="button" className="e-reader-mark-go" onClick={() => void goToMark(mark)}>
                    <span className="e-reader-note-meta">
                      {mark.kind === "bookmark" ? <Bookmark className="h-3 w-3" aria-label="Bookmark:" /> : null}
                      {mark.chapter || "Untitled"}
                    </span>
                    <span className={cn("e-reader-mark-quote", mark.kind === "highlight" && "is-highlight")}>
                      {mark.kind === "bookmark" ? `${mark.quote}…` : mark.quote}
                    </span>
                  </button>
                  {editingMark?.id === mark.id ? (
                    <div className="e-reader-note-form">
                      <textarea
                        value={editingMark.note}
                        maxLength={MARK_NOTE_MAX}
                        rows={3}
                        autoFocus
                        placeholder="A note, only for you"
                        aria-label="Your note"
                        onChange={(event) => setEditingMark({ id: mark.id, note: event.target.value })}
                      />
                      <div className="e-reader-mark-actions">
                        <button type="button" onClick={() => setEditingMark(null)}>
                          Cancel
                        </button>
                        <button type="button" className="e-reader-note-save" disabled={markBusy} onClick={() => void saveMarkNote(mark.id, editingMark.note)}>
                          Save note
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {mark.note ? <p className="e-reader-mark-note">{mark.note}</p> : null}
                      <div className="e-reader-mark-actions">
                        {mark.kind === "highlight" ? (
                          <button type="button" onClick={() => setEditingMark({ id: mark.id, note: mark.note })}>
                            {mark.note ? "Edit note" : "Add a note"}
                          </button>
                        ) : null}
                        <button type="button" disabled={markBusy} onClick={() => void forgetMark(mark.id)}>
                          Remove
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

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
          {marking ? (
            <button
              type="button"
              className={cn("e-reader-round", panel === "marks" && "is-active")}
              onClick={() => togglePanel("marks")}
              aria-label={`Bookmarks and highlights${marks.length > 0 ? `, ${marks.length}` : ""}`}
            >
              {bookmarkHere ? <BookmarkCheck className="h-5 w-5" /> : <Bookmark className="h-5 w-5" />}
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
            {listenPlace
              ? `Sentence ${listenPlace.index} of ${listenPlace.count} in this chapter`
              : resumesHere
                ? "Picks up at the sentence it stopped at."
                : "From the top of this page, on through the book."}
          </p>
          {speech.note ? <p className="e-reader-note-hint">{speech.note}</p> : null}
          <div className="e-reader-listen-options">
            <label>
              <span>Voice</span>
              <select value={speech.voiceId} onChange={(event) => speech.setVoiceId(event.target.value)}>
                {speech.voices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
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
            <label className="e-reader-listen-sleep">
              <span>Sleep timer</span>
              <select value={sleep} onChange={(event) => setSleep(event.target.value as SleepChoice)}>
                {SLEEP_CHOICES.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {sleep !== "off" ? (
            <p className="e-reader-listen-place">
              {sleepAt ? `Stops at ${new Date(sleepAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : "Stops at the end of this chapter."}
            </p>
          ) : null}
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
