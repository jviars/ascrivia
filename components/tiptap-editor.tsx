"use client"

import { useState, useEffect, useRef, useMemo, useCallback, useContext, type MouseEvent as ReactMouseEvent, type ReactNode } from "react"
import {
  BoldIcon,
  ItalicIcon,
  UnderlineIcon,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Undo,
  Redo,
  Heading1,
  Heading2,
  Type,
  FileQuestionIcon as FileBreak,
  Save,
  MessageSquarePlus,
  Search,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  X,
  BookmarkPlus,
  TextCursor,
  Highlighter,
  FileIcon,
} from "lucide-react"
import { EditorLockContext } from "@/components/collab/room-lock"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

// Tiptap imports
import { useEditor, EditorContent } from "@tiptap/react"
import { Placeholder } from "@tiptap/extensions"
import { Selection, TextSelection, type Transaction } from "@tiptap/pm/state"
import {
  createManuscriptExtensions,
  EDITOR_FONT_FAMILIES,
  editorFontFamilyCss,
  editorFontFamilyId,
  FindHighlights,
  findHighlightsKey,
  type EditorFontFamilyId,
  type FindHighlightsMeta,
} from "./tiptap-extensions"
import { Collaboration, changeIsFromOthers } from "@/components/collab/collab-extension"
import { RevisionPass, RevisionPassControl } from "@/components/revision-pass"
import { ReadAloudControl, ReadAloudHighlight } from "@/components/read-aloud"
import { GrammarCheckControl } from "@/components/apps/grammar-check-control"
import { WordLookupControl } from "@/components/apps/word-lookup-control"
import { SuggestionMode, SuggestionsControl, type SuggestionContext } from "@/components/collab/suggestions"
import type { CollabSession } from "@/lib/collab/session"
import { createCommentId, type EditorCommentDraft } from "@/lib/comment-utils"
import { createDocumentBookmark } from "@/lib/bookmarks"
import type { DocumentBookmark, StoryEntity, StoryEntityType } from "@/lib/project-types"
import type { PaperAppearance } from "@/lib/user-preferences"
import { notifyInfo } from "@/lib/notify"
import { emitCompanionSignal } from "@/lib/appearance/companion-signals"
import { reportKeystroke } from "@/lib/appearance/keystrokes"
import { useSpotlightMode } from "@/components/appearance/appearance-provider"
import { PromptDialog } from "@/components/prompt-dialog"
import { PageLinesOverlay, PageStatus, usePageLinesContext, usePageStarts } from "@/components/page-lines"
import {
  PageSheets,
  PageView,
  PageViewController,
  pageViewStyle,
  usePageViewScale,
  usePageViewSnapshot,
} from "@/components/page-view"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { matchStoryEntities } from "@/lib/story-bible"
import { STORY_ENTITY_TYPE_LABELS } from "@/lib/project-types"
import {
  LINGUISTIC_FOCUS_CATEGORIES,
  LINGUISTIC_FOCUS_LABELS,
  type LinguisticFocusCategory,
} from "@/lib/linguistic-focus"
import { getPlatform } from "@/lib/environment"
import { countPlainWords, noteWordsBroughtIn } from "@/lib/writing-record"

interface TiptapEditorProps {
  selectedNode: string
  initialContent?: string
  fontSize?: string
  // fromOthers: the change came from a co-writer in the room, not from this writer.
  onContentChange?: (content: string, change: { fromOthers: boolean }) => void
  // Writing together: the page's text lives in the room, and initialContent isn't used.
  collab?: { session: CollabSession } | null
  onCommentCreate?: (comment: EditorCommentDraft) => void
  compactMode?: boolean
  fillContainer?: boolean
  entities?: StoryEntity[]
  onEntityClick?: (entityId: string) => void
  onCreateEntityFromMention?: (type: StoryEntityType, name: string) => StoryEntity | null
  typewriterScrolling?: boolean
  onTypewriterScrollingChange?: (enabled: boolean) => void
  onBookmarkCreate?: (bookmark: DocumentBookmark) => void
  focusBookmarkId?: string | null
  focusBookmarkNonce?: number
  onBookmarkFocused?: () => void
  onSaveProject?: () => void | Promise<unknown>
  paperAppearance?: PaperAppearance
  documentTitle?: string
  // Drawn on the desk behind the page, like the equipped atmosphere.
  desk?: ReactNode
  // Suggesting and reviewing suggestions (components/collab/suggestions.tsx).
  suggestions?: SuggestionContext | null
}

// Default font size
const DEFAULT_FONT_SIZE = "16"

const normalizeFontSizeValue = (value: unknown): string => {
  if (typeof value !== "string") return DEFAULT_FONT_SIZE
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return DEFAULT_FONT_SIZE
  return String(Math.min(36, Math.max(10, parsed)))
}

const countWordsFromHtml = (html?: string): number => {
  if (!html) return 0
  return html
    .replace(/<[^>]*>/g, " ")
    .split(/\s+/)
    .filter(Boolean).length
}

const normalizeHtmlForSync = (html?: string): string => {
  return (html || "").replace(/\s+/g, " ").trim()
}

type SlashCommandId = "text" | "heading1" | "heading2" | "bulletList" | "orderedList" | "pageBreak"

interface SlashCommand {
  id: SlashCommandId
  label: string
  description: string
  aliases: string[]
  icon: typeof Type
}

interface SlashMenuState {
  query: string
  position: {
    top: number
    left: number
  }
  range: {
    from: number
    to: number
  }
}

interface FindMatch {
  from: number
  to: number
}

const SLASH_COMMANDS: SlashCommand[] = [
  {
    id: "text",
    label: "Text",
    description: "Start a normal paragraph.",
    aliases: ["paragraph", "normal", "body", "p"],
    icon: Type,
  },
  {
    id: "heading1",
    label: "Heading 1",
    description: "Large chapter or section heading.",
    aliases: ["h1", "title", "chapter"],
    icon: Heading1,
  },
  {
    id: "heading2",
    label: "Heading 2",
    description: "Medium section heading.",
    aliases: ["h2", "subtitle", "section"],
    icon: Heading2,
  },
  {
    id: "bulletList",
    label: "Bullet List",
    description: "Create a bulleted list.",
    aliases: ["bullets", "unordered", "ul", "list"],
    icon: List,
  },
  {
    id: "orderedList",
    label: "Numbered List",
    description: "Create a numbered list.",
    aliases: ["numbered", "ordered", "ol", "list"],
    icon: ListOrdered,
  },
  {
    id: "pageBreak",
    label: "Page Break",
    description: "Insert a hard page break marker.",
    aliases: ["break", "page", "separator", "hr"],
    icon: FileBreak,
  },
]

interface MentionMenuState {
  query: string
  position: {
    top: number
    left: number
  }
  range: {
    from: number
    to: number
  }
}

type MentionOption =
  | { kind: "entity"; entity: StoryEntity }
  | { kind: "create"; type: StoryEntityType; name: string }

export function TiptapEditor({
  selectedNode,
  initialContent,
  fontSize: controlledFontSize,
  onContentChange,
  onCommentCreate,
  compactMode = false,
  fillContainer = false,
  entities = [],
  onEntityClick,
  onCreateEntityFromMention,
  typewriterScrolling = false,
  onTypewriterScrollingChange,
  onBookmarkCreate,
  focusBookmarkId = null,
  focusBookmarkNonce = 0,
  onBookmarkFocused,
  onSaveProject,
  paperAppearance = "matched",
  documentTitle = "",
  collab = null,
  desk,
  suggestions,
}: TiptapEditorProps) {
  const [mounted, setMounted] = useState(false)
  const spotlight = useSpotlightMode()
  const [toolbarFontSize, setToolbarFontSize] = useState<string>(normalizeFontSizeValue(controlledFontSize))
  const [toolbarFontFamily, setToolbarFontFamily] = useState<EditorFontFamilyId>("serif")
  const [wordCountDisplay, setWordCountDisplay] = useState(0)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  // The same element, for what has to know when it appears (Print layout's scale).
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null)
  const attachScrollContainer = useCallback((element: HTMLDivElement | null) => {
    scrollContainerRef.current = element
    setScrollContainer(element)
  }, [])
  const paperRef = useRef<HTMLDivElement>(null)
  const formatToolbarRef = useRef<HTMLDivElement>(null)
  const [formatToolbarOverflows, setFormatToolbarOverflows] = useState(false)
  const [commentDraft, setCommentDraft] = useState("")
  const [commentSelection, setCommentSelection] = useState<{ from: number; to: number; quote: string } | null>(null)
  const [bookmarkDraft, setBookmarkDraft] = useState("")
  const [bookmarkSelection, setBookmarkSelection] = useState<{ from: number; to: number; snippet: string } | null>(null)
  const [bookmarkHintOpen, setBookmarkHintOpen] = useState(false)
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null)
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0)
  const [findBarOpen, setFindBarOpen] = useState(false)
  const [findQuery, setFindQuery] = useState("")
  const [findMatches, setFindMatches] = useState<FindMatch[]>([])
  const [activeFindMatchIndex, setActiveFindMatchIndex] = useState(0)
  const findInputRef = useRef<HTMLInputElement>(null)
  const preferredTypingFontSizeRef = useRef<string>(normalizeFontSizeValue(controlledFontSize))
  const lastEditorSelectionRef = useRef<{ from: number; to: number } | null>(null)
  const toolbarHighlightRef = useRef<{ from: number; to: number } | null>(null)
  const lastSyncedNodeRef = useRef<string>("")
  const lastEmittedContentRef = useRef("")
  const [mentionMenu, setMentionMenu] = useState<MentionMenuState | null>(null)
  const [mentionSelectedIndex, setMentionSelectedIndex] = useState(0)
  const [linguisticFocus, setLinguisticFocus] = useState<LinguisticFocusCategory | null>(null)
  // Story bible names repeat because they should; the revision pass doesn't call them echoes.
  const storyNames = useMemo(() => (entities ?? []).flatMap((entity) => [entity.name, ...(entity.aliases ?? [])]).filter(Boolean), [entities])
  const entitiesRef = useRef(entities)
  const onEntityClickRef = useRef(onEntityClick)
  entitiesRef.current = entities
  onEntityClickRef.current = onEntityClick

  useEffect(() => {
    setMounted(true)
  }, [])

  // Print layout's measuring and gaps for this editor (components/page-view.tsx).
  const [pageViewController] = useState(() => new PageViewController())

  const editor = useEditor({
    extensions: [
      // In a writing room the room keeps each writer's undo history instead.
      ...createManuscriptExtensions({ history: !collab }),
      Placeholder.configure({
        placeholder: "Start writing",
        emptyEditorClass: "is-editor-empty",
        emptyNodeClass: "is-node-empty",
        showOnlyCurrent: false,
      }),
      FindHighlights,
      RevisionPass,
      ReadAloudHighlight,
      SuggestionMode,
      PageView.configure({ controller: pageViewController }),
      ...(collab ? [Collaboration.configure({ session: collab.session, page: selectedNode })] : []),
    ],
    // In a room the page's text comes from the room.
    content: collab ? undefined : initialContent || "",
    onUpdate: ({ editor, transaction }) => {
      try {
        const content = editor.getHTML()
        const fromOthers = changeIsFromOthers(transaction)
        lastEmittedContentRef.current = content
        setWordCountDisplay(countWordsFromHtml(content))
        if (editor.isFocused && !fromOthers) emitCompanionSignal("typing")

        // Notify parent component of content change
        if (onContentChange && selectedNode) {
          onContentChange(content, { fromOthers })
        }
      } catch (error) {
        console.error("Editor update failed:", error)
      }
    },
    editorProps: {
      attributes: {
        class: "prose prose-sm sm:prose lg:prose-lg xl:prose-2xl focus:outline-none font-serif editor-content",
        style: "width: 100%; height: 100%;",
      },
      // Typing sounds hear which kind of key was pressed; the key itself is never shared.
      handleKeyDown: (_view, event) => {
        reportKeystroke(event)
        return false
      },
      // Pasted and dropped words count as brought in, not typed, in the writing record.
      handlePaste: (_view, _event, slice) => {
        noteWordsBroughtIn(countPlainWords(slice.content.textBetween(0, slice.content.size, " ", " ")))
        return false
      },
      handleDrop: (_view, _event, slice, moved) => {
        if (!moved) noteWordsBroughtIn(countPlainWords(slice.content.textBetween(0, slice.content.size, " ", " ")))
        return false
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target
        if (!(target instanceof HTMLElement)) return false
        const mention = target.closest(".entity-mention")
        if (!mention) return false
        const entityId = mention.getAttribute("data-entity-id")
        if (!entityId) return false
        onEntityClickRef.current?.(entityId)
        return true
      },
    },
    immediatelyRender: false,
    // The toolbar reads the editor's state as it draws (bold, heading, lists, undo), so it redraws with each change.
    shouldRerenderOnTransaction: true,
  })

  const pageLines = usePageLinesContext()
  const documentPages = pageLines?.pagination?.documents[selectedNode] ?? null
  const pageStarts = usePageStarts(editor, documentPages)

  // Print layout needs a sheet's width of screen, so a phone keeps the page as one scroll.
  const pageViewAvailable = !compactMode && Boolean(pageLines)
  // Turned on, and drawn wherever a sheet fits: a phone keeps the document as it is.
  const pageViewOn = pageViewAvailable && Boolean(pageLines?.pageView)
  const pageViewFit = usePageViewScale(scrollContainer, pageViewOn)
  const pageViewActive = pageViewOn && pageViewFit.fits
  const pageViewScale = pageViewFit.scale
  const pageViewSnapshot = usePageViewSnapshot(pageViewController)
  useEffect(() => {
    pageViewController.configure({ enabled: pageViewActive, scale: pageViewScale, pages: documentPages })
  }, [pageViewController, pageViewActive, pageViewScale, documentPages])
  // In Print layout the page numbers are the sheets'. They follow the PDF's, and if this document's
  // sheets run past where the PDF ends it, the manuscript's count grows to match.
  const sheetPages = useMemo(() => {
    if (!pageViewActive || !documentPages?.textIncluded || pageViewSnapshot.firstPage === null) return documentPages
    return { ...documentPages, firstPage: pageViewSnapshot.firstPage, lastPage: pageViewSnapshot.firstPage + pageViewSnapshot.sheets - 1 }
  }, [pageViewActive, documentPages, pageViewSnapshot])
  const sheetPageCount =
    pageViewActive && pageLines?.pagination && documentPages && sheetPages
      ? pageLines.pagination.pageCount + Math.max(0, sheetPages.lastPage - documentPages.lastPage)
      : undefined

  // A click in a sheet's margin, or on the desk between sheets, puts the caret on the nearest line.
  const handlePageViewMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!editor || event.button !== 0 || !editor.isEditable) return
    const view = editor.view
    if (view.dom.contains(event.target as Node)) return
    const box = view.dom.getBoundingClientRect()
    const hit = view.posAtCoords({
      left: Math.min(Math.max(event.clientX, box.left + 1), box.right - 1),
      top: Math.min(Math.max(event.clientY, box.top + 1), box.bottom - 1),
    })
    if (!hit) return
    event.preventDefault()
    const { doc, selection } = view.state
    const next = event.shiftKey ? TextSelection.create(doc, selection.anchor, hit.pos) : TextSelection.near(doc.resolve(hit.pos))
    view.dispatch(view.state.tr.setSelection(next))
    view.focus()
  }

  // While this editor shows the page, the room keeps it in step through the editor itself.
  useEffect(() => {
    if (!collab) return
    return collab.session.bindPage(selectedNode)
  }, [collab, selectedNode])

  // A writer let go from the room can still read the page, but not change it, and neither can an editor
  // whose room couldn't be reached (components/collab/room-lock.tsx).
  const roomLocked = useContext(EditorLockContext)
  useEffect(() => {
    if (!editor) return
    if (!collab) {
      editor.setEditable(!roomLocked)
      return
    }
    const follow = () => editor.setEditable(collab.session.status !== "denied" && !roomLocked)
    follow()
    return collab.session.onStatus(follow)
  }, [collab, editor, roomLocked])

  useEffect(() => {
    if (!editor) return
    // In a room the page's text arrives through the room, never from props.
    if (collab) return

    const incomingContent = typeof initialContent === "string" ? initialContent : ""
    const normalizedIncoming = normalizeHtmlForSync(incomingContent)
    const normalizedCurrent = normalizeHtmlForSync(editor.getHTML())
    const normalizedLastEmitted = normalizeHtmlForSync(lastEmittedContentRef.current)
    const isNodeSwitch = lastSyncedNodeRef.current !== selectedNode
    const isEchoFromLocalEdit = normalizedIncoming === normalizedLastEmitted
    const shouldApplyExternalContent =
      isNodeSwitch || (!isEchoFromLocalEdit && normalizedCurrent !== normalizedIncoming)

    if (shouldApplyExternalContent) {
      setTimeout(() => {
        try {
          // Not an edit: the page arriving from the project, so nothing is marked unsaved or counted as typed.
          editor.commands.setContent(incomingContent, { emitUpdate: false })
        } catch (error) {
          console.error("Failed to sync editor content from state:", error)
        }
      }, 0)
    }

    const nextWordCount = countWordsFromHtml(incomingContent)
    setWordCountDisplay(nextWordCount)
    editor.storage.wordCount.wordCount = nextWordCount
    lastSyncedNodeRef.current = selectedNode
  }, [selectedNode, initialContent, editor, collab])

  useEffect(() => {
    const normalized = normalizeFontSizeValue(controlledFontSize)
    preferredTypingFontSizeRef.current = normalized
    setToolbarFontSize((previous) => (previous === normalized ? previous : normalized))
  }, [controlledFontSize])

  useEffect(() => {
    if (!editor) return

    const syncFontSizeFromSelection = () => {
      const { from, to } = editor.state.selection
      if (from !== to) {
        lastEditorSelectionRef.current = { from, to }
      }

      const textStyleAttributes = editor.getAttributes("textStyle") as { fontSize?: string; fontFamily?: string }
      setToolbarFontFamily(editorFontFamilyId(textStyleAttributes.fontFamily))
      if (typeof textStyleAttributes.fontSize === "string" && textStyleAttributes.fontSize.trim()) {
        const normalized = normalizeFontSizeValue(textStyleAttributes.fontSize.replace("px", ""))
        setToolbarFontSize((previous) => (previous === normalized ? previous : normalized))
        return
      }

      if (editor.isActive("heading", { level: 1 })) {
        setToolbarFontSize("24")
      } else if (editor.isActive("heading", { level: 2 })) {
        setToolbarFontSize("20")
      } else if (editor.isActive("heading", { level: 3 })) {
        setToolbarFontSize("18")
      } else {
        const fallback = normalizeFontSizeValue(controlledFontSize)
        setToolbarFontSize((previous) => (previous === fallback ? previous : fallback))
      }
    }

    editor.on("selectionUpdate", syncFontSizeFromSelection)
    editor.on("transaction", syncFontSizeFromSelection)
    syncFontSizeFromSelection()

    return () => {
      editor.off("selectionUpdate", syncFontSizeFromSelection)
      editor.off("transaction", syncFontSizeFromSelection)
    }
  }, [editor, controlledFontSize])

  useEffect(() => {
    if (!editor) return
    editor.storage.linguisticFocus.category = linguisticFocus
    editor.view.dispatch(editor.state.tr.setMeta("linguisticFocus", linguisticFocus))
  }, [editor, linguisticFocus])

  useEffect(() => {
    if (!editor) return
    editor.storage.spotlight.mode = spotlight
    editor.view.dispatch(editor.state.tr.setMeta("spotlight", spotlight))
  }, [editor, spotlight])

  const applyStoredTypingFontSize = useCallback(
    (fontSizePx: string) => {
      if (!editor) return
      const textStyleMark = editor.state.schema.marks.textStyle
      if (!textStyleMark) return

      const existingMarks = editor.state.storedMarks ?? editor.state.selection.$from.marks()
      const nextMarks = [
        ...existingMarks.filter((mark) => mark.type !== textStyleMark),
        textStyleMark.create({ fontSize: fontSizePx }),
      ]
      editor.view.dispatch(editor.state.tr.setStoredMarks(nextMarks))
    },
    [editor],
  )

  const closeSlashMenu = useCallback(() => {
    setSlashMenu(null)
    setSlashSelectedIndex(0)
  }, [])

  const closeMentionMenu = useCallback(() => {
    setMentionMenu(null)
    setMentionSelectedIndex(0)
  }, [])

  const updateSlashMenu = useCallback(() => {
    if (!editor) return

    const { selection } = editor.state

    // Loading a document moves the selection too; only offer commands while someone is typing here.
    if (!selection.empty || !editor.isFocused) {
      setSlashMenu((prev) => (prev ? null : prev))
      return
    }

    const { $from } = selection
    const textBeforeCursor = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")
    const slashIndex = textBeforeCursor.lastIndexOf("/")

    if (slashIndex === -1) {
      setSlashMenu((prev) => (prev ? null : prev))
      return
    }

    const beforeSlash = textBeforeCursor.slice(0, slashIndex)
    if (beforeSlash.length > 0 && !/\s$/.test(beforeSlash)) {
      setSlashMenu((prev) => (prev ? null : prev))
      return
    }

    const query = textBeforeCursor.slice(slashIndex + 1)
    if (query.length > 0) {
      setSlashMenu((prev) => (prev ? null : prev))
      return
    }
    if (!/^[a-zA-Z0-9-]*$/.test(query)) {
      setSlashMenu((prev) => (prev ? null : prev))
      return
    }

    const rangeFrom = selection.from - (textBeforeCursor.length - slashIndex)
    const anchorPos = Math.min(rangeFrom + 1, selection.from)
    const coords = editor.view.coordsAtPos(anchorPos)
    const containerRect = scrollContainerRef.current?.getBoundingClientRect()
    const scrollTop = scrollContainerRef.current?.scrollTop ?? 0
    const scrollLeft = scrollContainerRef.current?.scrollLeft ?? 0

    const nextMenuState: SlashMenuState = {
      query: query.toLowerCase(),
      position: {
        top: containerRect ? coords.bottom - containerRect.top + scrollTop + 8 : coords.bottom + scrollTop + 8,
        left: containerRect ? coords.left - containerRect.left + scrollLeft : coords.left + scrollLeft,
      },
      range: {
        from: rangeFrom,
        to: selection.from,
      },
    }

    setSlashMenu((prev) => {
      if (
        prev &&
        prev.query === nextMenuState.query &&
        prev.range.from === nextMenuState.range.from &&
        prev.range.to === nextMenuState.range.to &&
        prev.position.top === nextMenuState.position.top &&
        prev.position.left === nextMenuState.position.left
      ) {
        return prev
      }
      return nextMenuState
    })
  }, [editor])

  const filteredSlashCommands = useMemo(() => {
    return SLASH_COMMANDS
  }, [])

  const executeSlashCommand = useCallback(
    (commandId: SlashCommandId) => {
      if (!editor || !slashMenu) return

      editor.chain().focus().deleteRange(slashMenu.range).run()
      let shouldRestoreTypingSize = false

      switch (commandId) {
        case "text":
          editor.chain().focus().setParagraph().run()
          shouldRestoreTypingSize = true
          break
        case "heading1":
          editor.chain().focus().setHeading({ level: 1 }).run()
          break
        case "heading2":
          editor.chain().focus().setHeading({ level: 2 }).run()
          break
        case "bulletList":
          editor.chain().focus().toggleBulletList().run()
          shouldRestoreTypingSize = true
          break
        case "orderedList":
          editor.chain().focus().toggleOrderedList().run()
          shouldRestoreTypingSize = true
          break
        case "pageBreak":
          ; (editor.chain().focus() as any).setPageBreak().run()
          shouldRestoreTypingSize = true
          break
      }

      if (shouldRestoreTypingSize) {
        applyStoredTypingFontSize(`${preferredTypingFontSizeRef.current}px`)
      }

      closeSlashMenu()
    },
    [editor, slashMenu, closeSlashMenu, applyStoredTypingFontSize],
  )

  useEffect(() => {
    if (!editor) return

    const syncSlashMenu = () => updateSlashMenu()
    const handleBlur = () => setTimeout(closeSlashMenu, 80)

    editor.on("selectionUpdate", syncSlashMenu)
    editor.on("transaction", syncSlashMenu)
    editor.on("blur", handleBlur)

    const syncOnViewportChange = () => {
      if (slashMenu) updateSlashMenu()
    }

    window.addEventListener("resize", syncOnViewportChange)
    window.addEventListener("scroll", syncOnViewportChange, true)

    return () => {
      editor.off("selectionUpdate", syncSlashMenu)
      editor.off("transaction", syncSlashMenu)
      editor.off("blur", handleBlur)
      window.removeEventListener("resize", syncOnViewportChange)
      window.removeEventListener("scroll", syncOnViewportChange, true)
    }
  }, [editor, slashMenu, updateSlashMenu, closeSlashMenu])

  useEffect(() => {
    if (!slashMenu || !editor) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (mentionMenu) return
      if (event.key === "ArrowDown") {
        event.preventDefault()
        setSlashSelectedIndex((current) => (current + 1) % Math.max(filteredSlashCommands.length, 1))
        return
      }

      if (event.key === "ArrowUp") {
        event.preventDefault()
        setSlashSelectedIndex((current) => (current - 1 + Math.max(filteredSlashCommands.length, 1)) % Math.max(filteredSlashCommands.length, 1))
        return
      }

      if (event.key === "Escape") {
        event.preventDefault()
        closeSlashMenu()
        return
      }

      if (event.key === "Enter" || event.key === "Tab") {
        const selected = filteredSlashCommands[slashSelectedIndex]
        if (!selected) return
        event.preventDefault()
        executeSlashCommand(selected.id)
      }
    }

    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [slashMenu, mentionMenu, slashSelectedIndex, filteredSlashCommands, editor, executeSlashCommand, closeSlashMenu])

  useEffect(() => {
    if (slashSelectedIndex >= filteredSlashCommands.length) {
      setSlashSelectedIndex(0)
    }
  }, [slashSelectedIndex, filteredSlashCommands.length])

  const mentionOptions = useMemo<MentionOption[]>(() => {
    const query = mentionMenu?.query ?? ""
    const matches = matchStoryEntities(
      Object.fromEntries(entities.map((entity) => [entity.id, entity])),
      query,
      8,
    )
    const options: MentionOption[] = matches.map((entity) => ({ kind: "entity", entity }))
    const trimmed = query.trim()
    if (trimmed) {
      const hasExact = matches.some((entity) => entity.name.toLowerCase() === trimmed.toLowerCase())
      if (!hasExact) {
        ;(["character", "location", "item"] as StoryEntityType[]).forEach((type) => {
          options.push({ kind: "create", type, name: trimmed })
        })
      }
    }
    return options
  }, [entities, mentionMenu?.query])

  const updateMentionMenu = useCallback(() => {
    if (!editor) return

    const { selection } = editor.state
    if (!selection.empty || !editor.isFocused) {
      setMentionMenu((prev) => (prev ? null : prev))
      return
    }

    const { $from } = selection
    const textBeforeCursor = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")
    const mentionIndex = textBeforeCursor.lastIndexOf("@")

    if (mentionIndex === -1) {
      setMentionMenu((prev) => (prev ? null : prev))
      return
    }

    const beforeMention = textBeforeCursor.slice(0, mentionIndex)
    if (beforeMention.length > 0 && !/\s$/.test(beforeMention)) {
      setMentionMenu((prev) => (prev ? null : prev))
      return
    }

    const query = textBeforeCursor.slice(mentionIndex + 1)
    if (!/^[a-zA-Z0-9' -]*$/.test(query) || query.length > 40) {
      setMentionMenu((prev) => (prev ? null : prev))
      return
    }

    const rangeFrom = selection.from - (textBeforeCursor.length - mentionIndex)
    const coords = editor.view.coordsAtPos(Math.min(rangeFrom + 1, selection.from))
    const containerRect = scrollContainerRef.current?.getBoundingClientRect()
    const scrollTop = scrollContainerRef.current?.scrollTop ?? 0
    const scrollLeft = scrollContainerRef.current?.scrollLeft ?? 0

    const nextMenuState: MentionMenuState = {
      query,
      position: {
        top: containerRect ? coords.bottom - containerRect.top + scrollTop + 8 : coords.bottom + scrollTop + 8,
        left: containerRect ? coords.left - containerRect.left + scrollLeft : coords.left + scrollLeft,
      },
      range: {
        from: rangeFrom,
        to: selection.from,
      },
    }

    setMentionMenu((prev) => {
      if (
        prev &&
        prev.query === nextMenuState.query &&
        prev.range.from === nextMenuState.range.from &&
        prev.range.to === nextMenuState.range.to &&
        prev.position.top === nextMenuState.position.top &&
        prev.position.left === nextMenuState.position.left
      ) {
        return prev
      }
      return nextMenuState
    })
  }, [editor])

  const insertEntityMention = useCallback(
    (entity: StoryEntity) => {
      if (!editor || !mentionMenu) return
      editor
        .chain()
        .focus()
        .deleteRange(mentionMenu.range)
        .insertContent([
          {
            type: "text",
            text: entity.name,
            marks: [
              {
                type: "entityMention",
                attrs: {
                  entityId: entity.id,
                  entityType: entity.type,
                },
              },
            ],
          },
          {
            type: "text",
            text: " ",
          },
        ])
        .run()
      closeMentionMenu()
    },
    [editor, mentionMenu, closeMentionMenu],
  )

  const executeMentionOption = useCallback(
    (option: MentionOption) => {
      if (option.kind === "entity") {
        insertEntityMention(option.entity)
        return
      }
      const created = onCreateEntityFromMention?.(option.type, option.name)
      if (created) insertEntityMention(created)
    },
    [insertEntityMention, onCreateEntityFromMention],
  )

  useEffect(() => {
    if (!editor) return

    const syncMentionMenu = () => updateMentionMenu()
    const handleBlur = () => setTimeout(closeMentionMenu, 80)

    editor.on("selectionUpdate", syncMentionMenu)
    editor.on("transaction", syncMentionMenu)
    editor.on("blur", handleBlur)

    return () => {
      editor.off("selectionUpdate", syncMentionMenu)
      editor.off("transaction", syncMentionMenu)
      editor.off("blur", handleBlur)
    }
  }, [editor, updateMentionMenu, closeMentionMenu])

  useEffect(() => {
    if (!mentionMenu || !editor) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown") {
        event.preventDefault()
        setMentionSelectedIndex((current) => (current + 1) % Math.max(mentionOptions.length, 1))
        return
      }
      if (event.key === "ArrowUp") {
        event.preventDefault()
        setMentionSelectedIndex(
          (current) => (current - 1 + Math.max(mentionOptions.length, 1)) % Math.max(mentionOptions.length, 1),
        )
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        closeMentionMenu()
        return
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const selected = mentionOptions[mentionSelectedIndex]
        if (!selected) return
        event.preventDefault()
        executeMentionOption(selected)
      }
    }

    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [mentionMenu, mentionSelectedIndex, mentionOptions, editor, executeMentionOption, closeMentionMenu])

  useEffect(() => {
    if (mentionSelectedIndex >= mentionOptions.length) {
      setMentionSelectedIndex(0)
    }
  }, [mentionSelectedIndex, mentionOptions.length])

  const collectFindMatches = useCallback(
    (query: string): FindMatch[] => {
      if (!editor) return []

      const normalizedQuery = query.trim().toLowerCase()
      if (!normalizedQuery) return []

      const matches: FindMatch[] = []

      editor.state.doc.descendants((node, pos) => {
        if (!node.isText || !node.text) return true

        const lowerText = node.text.toLowerCase()
        let searchIndex = 0

        while (searchIndex <= lowerText.length - normalizedQuery.length) {
          const foundAt = lowerText.indexOf(normalizedQuery, searchIndex)
          if (foundAt === -1) break

          const from = pos + foundAt
          matches.push({
            from,
            to: from + normalizedQuery.length,
          })

          searchIndex = foundAt + Math.max(normalizedQuery.length, 1)
        }

        return true
      })

      return matches
    },
    [editor],
  )

  const scrollMatchIntoView = useCallback(
    (from: number) => {
      if (!editor || !scrollContainerRef.current) return

      try {
        const coords = editor.view.coordsAtPos(from)
        const container = scrollContainerRef.current
        const containerRect = container.getBoundingClientRect()
        const offsetTop = coords.top - containerRect.top + container.scrollTop
        const targetTop = Math.max(0, offsetTop - container.clientHeight / 2)
        container.scrollTo({ top: targetTop, behavior: "smooth" })
      } catch {
        // Ignore invalid positions that can happen during rapid document updates.
      }
    },
    [editor],
  )

  // Puts the caret at a page's first word and brings that page up near the top.
  const goToPosition = useCallback(
    (target: number | "start") => {
      if (!editor) return
      const { doc } = editor.state
      const selection =
        target === "start" ? Selection.atStart(doc) : TextSelection.near(doc.resolve(Math.min(Math.max(target, 0), doc.content.size)))
      editor.view.dispatch(editor.state.tr.setSelection(selection))
      editor.view.focus()

      const container = scrollContainerRef.current
      if (!container) return
      try {
        const coords = editor.view.coordsAtPos(selection.from)
        const containerRect = container.getBoundingClientRect()
        const offsetTop = coords.top - containerRect.top + container.scrollTop
        // A jump, like Go To in a word processor; the container otherwise scrolls smoothly.
        container.scrollTo({ top: Math.max(0, offsetTop - container.clientHeight * 0.2), behavior: "instant" })
      } catch {
        // Ignore positions that moved while the document changed.
      }
    },
    [editor],
  )

  useEffect(() => {
    if (!editor || !typewriterScrolling) return

    const keepCaretCentered = () => {
      if (!scrollContainerRef.current || !editor.view.hasFocus()) return
      if (!editor.state.selection.empty) return
      try {
        const coords = editor.view.coordsAtPos(editor.state.selection.from)
        const container = scrollContainerRef.current
        const containerRect = container.getBoundingClientRect()
        const offsetTop = coords.top - containerRect.top + container.scrollTop
        const targetTop = Math.max(0, offsetTop - container.clientHeight * 0.42)
        container.scrollTo({ top: targetTop, behavior: "auto" })
      } catch {
        // Selection can be briefly invalid while documents swap.
      }
    }

    editor.on("transaction", keepCaretCentered)
    return () => {
      editor.off("transaction", keepCaretCentered)
    }
  }, [editor, typewriterScrolling])

  // Selects a match without focusing the editor, so typing stays in the find box. Closing the bar
  // focuses the editor with the match selected.
  const showFindMatch = useCallback(
    (match: FindMatch) => {
      if (!editor) return
      const size = editor.state.doc.content.size
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, Math.min(match.from, size), Math.min(match.to, size))))
      scrollMatchIntoView(match.from)
    },
    [editor, scrollMatchIntoView],
  )

  const goToFindMatch = useCallback(
    (targetIndex: number) => {
      if (!editor || findMatches.length === 0) return

      const nextIndex = ((targetIndex % findMatches.length) + findMatches.length) % findMatches.length
      showFindMatch(findMatches[nextIndex])
      setActiveFindMatchIndex(nextIndex)
    },
    [editor, findMatches, showFindMatch],
  )

  useEffect(() => {
    if (!editor) return

    const normalizedQuery = findQuery.trim()
    if (!normalizedQuery) {
      setFindMatches([])
      setActiveFindMatchIndex(0)
      return
    }

    const nextMatches = collectFindMatches(normalizedQuery)
    setFindMatches(nextMatches)

    if (nextMatches.length === 0) {
      setActiveFindMatchIndex(0)
      return
    }

    const selectionFrom = editor.state.selection.from
    const selectedMatchIndex = nextMatches.findIndex((match) => selectionFrom >= match.from && selectionFrom <= match.to)
    const initialIndex = selectedMatchIndex >= 0 ? selectedMatchIndex : 0

    showFindMatch(nextMatches[initialIndex])
    setActiveFindMatchIndex(initialIndex)
  }, [editor, findQuery, collectFindMatches, showFindMatch])

  useEffect(() => {
    if (!editor || !findBarOpen || !findQuery.trim()) return

    // Only edits move matches. Selections and highlight updates don't, and refreshing on those would loop.
    const refreshMatchesOnEdit = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return
      const nextMatches = collectFindMatches(findQuery)
      setFindMatches(nextMatches)
      setActiveFindMatchIndex((currentIndex) => {
        if (nextMatches.length === 0) return 0
        return Math.min(currentIndex, nextMatches.length - 1)
      })
    }

    editor.on("transaction", refreshMatchesOnEdit)
    return () => {
      editor.off("transaction", refreshMatchesOnEdit)
    }
  }, [editor, findBarOpen, findQuery, collectFindMatches])

  useEffect(() => {
    if (!editor) return
    const meta: FindHighlightsMeta = findBarOpen && findMatches.length > 0 ? { matches: findMatches, active: activeFindMatchIndex } : null
    editor.view.dispatch(editor.state.tr.setMeta(findHighlightsKey, meta))
  }, [editor, findBarOpen, findMatches, activeFindMatchIndex])

  useEffect(() => {
    if (!editor) return

    const handleKeyDown = (event: KeyboardEvent) => {
      const isFindShortcut = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f"
      if (isFindShortcut) {
        event.preventDefault()
        event.stopPropagation()
        closeSlashMenu()
        setFindBarOpen(true)

        // Search for what the writer highlighted. Pressed again in the find box, the selection is
        // only the current match, so the query stays as typed.
        const selectedText = editor.view.hasFocus()
          ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, " ", " ").trim()
          : ""
        if (selectedText) {
          setFindQuery(selectedText)
        }

        requestAnimationFrame(() => {
          findInputRef.current?.focus()
          findInputRef.current?.select()
        })
        return
      }

      if (!findBarOpen) return

      // Enter is the find box's own (see its onKeyDown), so it still breaks paragraphs in the page.
      if (event.key === "Escape") {
        event.preventDefault()
        setFindBarOpen(false)
        editor.chain().focus().run()
      }
    }

    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [editor, closeSlashMenu, findBarOpen])

  useEffect(() => {
    if (!editor || !focusBookmarkId) return

    let from = -1
    let to = -1
    editor.state.doc.descendants((node, pos) => {
      if (from >= 0 || !node.isText) return
      const mark = node.marks.find((entry) => entry.type.name === "bookmark" && entry.attrs.bookmarkId === focusBookmarkId)
      if (!mark) return
      from = pos
      to = pos + node.nodeSize
      return false
    })

    if (from >= 0) {
      editor.chain().focus().setTextSelection({ from, to }).scrollIntoView().run()
      scrollMatchIntoView(from)
    }
    onBookmarkFocused?.()
  }, [editor, focusBookmarkId, focusBookmarkNonce, onBookmarkFocused, scrollMatchIntoView])

  useEffect(() => {
    const node = formatToolbarRef.current
    if (!node) return

    const update = () => {
      const remaining = node.scrollWidth - node.clientWidth - node.scrollLeft
      setFormatToolbarOverflows(remaining > 8)
    }

    update()
    node.addEventListener("scroll", update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => {
      node.removeEventListener("scroll", update)
      observer.disconnect()
    }
  }, [compactMode, mounted, selectedNode])

  if (!mounted) {
    return null
  }

  const toolbarButtonClass = "soft-hover-box text-foreground"

  const rememberToolbarHighlight = () => {
    if (!editor) return
    const { from, to } = editor.state.selection
    toolbarHighlightRef.current = from < to ? { from, to } : null
  }

  const highlightedRange = () => {
    if (!editor) return null
    const current = editor.state.selection
    if (current.from < current.to) return { from: current.from, to: current.to }
    const saved = toolbarHighlightRef.current
    if (saved && saved.from < saved.to) return saved
    return null
  }

  const clearTypingStyle = () => {
    if (!editor) return
    const textStyleMark = editor.state.schema.marks.textStyle
    if (!textStyleMark) return
    const stored = (editor.state.storedMarks ?? editor.state.selection.$from.marks()).filter((mark) => mark.type !== textStyleMark)
    editor.view.dispatch(editor.state.tr.setStoredMarks(stored))
  }

  const requireHighlight = () => {
    const range = highlightedRange()
    if (range) return range
    notifyInfo("Highlight the words you want to change.")
    return null
  }

  const handleFontSizeChange = (size: string) => {
    const range = requireHighlight()
    if (!range || !editor) return
    const normalized = normalizeFontSizeValue(size)

    try {
      const applied = (editor.chain().focus().setTextSelection(range) as any).setFontSize(`${normalized}px`).run()
      if (!applied) return
      setToolbarFontSize(normalized)
      clearTypingStyle()
    } catch (error) {
      console.error("Failed to apply font size command:", error)
    }
  }

  const handleFontFamilyChange = (familyId: string) => {
    const range = requireHighlight()
    const css = editorFontFamilyCss(familyId)
    if (!range || !editor || !css) return

    try {
      const applied = (editor.chain().focus().setTextSelection(range) as any).setFontFamily(css).run()
      if (!applied) return
      setToolbarFontFamily(editorFontFamilyId(css))
      clearTypingStyle()
    } catch (error) {
      console.error("Failed to apply font type command:", error)
    }
  }

  const handleHeadingStyle = (level: 1 | 2) => {
    if (!editor) return
    const range = highlightedRange()
    if (!range) {
      editor.chain().focus().toggleHeading({ level }).run()
      return
    }

    const $from = editor.state.doc.resolve(range.from)
    const $to = editor.state.doc.resolve(range.to)
    const coversOneBlock =
      $from.sameParent($to) &&
      $from.parent.isTextblock &&
      $from.parentOffset === 0 &&
      $to.parentOffset === $to.parent.content.size

    if (coversOneBlock) {
      editor.chain().focus().setTextSelection(range).toggleHeading({ level }).run()
      return
    }

    const size = level === 1 ? "24px" : "20px"
    ;(editor.chain().focus().setTextSelection(range) as any).setFontSize(size).setBold().run()
    clearTypingStyle()
  }

  const handleSave = () => {
    void onSaveProject?.()
  }

  const handleAddComment = () => {
    if (!editor || !selectedNode || !onCommentCreate) return

    const currentSelection = editor.state.selection
    const savedSelection = lastEditorSelectionRef.current
    const nextSelection =
      !currentSelection.empty
        ? { from: currentSelection.from, to: currentSelection.to }
        : savedSelection && savedSelection.from !== savedSelection.to
          ? savedSelection
          : null
    if (!nextSelection) return

    const selectionText = editor.state.doc.textBetween(
      nextSelection.from,
      nextSelection.to,
      " ",
      " ",
    )
    setCommentSelection({
      from: nextSelection.from,
      to: nextSelection.to,
      quote: selectionText.trim(),
    })
    setCommentDraft("")
  }

  const confirmComment = () => {
    if (!editor || !commentSelection || !onCommentCreate) return
    const trimmedNote = commentDraft.trim()
    if (!trimmedNote) return

    const commentId = createCommentId()
    ;(editor.chain().focus().setTextSelection(commentSelection) as any).setComment({ commentId }).run()
    lastEditorSelectionRef.current = { from: commentSelection.from, to: commentSelection.to }
    onCommentCreate({
      id: commentId,
      text: trimmedNote,
      quote: commentSelection.quote || undefined,
    })
    setCommentSelection(null)
    setCommentDraft("")
  }

  const rangeForBookmark = () => {
    if (!editor) return null
    const { from, to, empty, $from } = editor.state.selection
    if (!empty) return { from, to }

    const parentStart = $from.start()
    const parentEnd = $from.end()
    const text = $from.parent.textContent
    const offset = $from.parentOffset
    let start = offset
    let end = offset
    while (start > 0 && /[A-Za-z0-9']/.test(text.charAt(start - 1))) start -= 1
    while (end < text.length && /[A-Za-z0-9']/.test(text.charAt(end))) end += 1
    if (start !== end) return { from: parentStart + start, to: parentStart + end }
    if (parentEnd > parentStart) return { from: parentStart, to: parentEnd }
    return null
  }

  const handleAddBookmark = () => {
    if (!editor || !selectedNode || !onBookmarkCreate) return
    const range = rangeForBookmark()
    if (!range) {
      setBookmarkHintOpen(true)
      return
    }

    const snippet = editor.state.doc.textBetween(range.from, range.to, " ", " ").replace(/\s+/g, " ").trim()
    setBookmarkSelection({ from: range.from, to: range.to, snippet })
    setBookmarkDraft(snippet.slice(0, 48) || "Bookmark")
  }

  const confirmBookmark = () => {
    if (!editor || !bookmarkSelection || !onBookmarkCreate) return
    const name = bookmarkDraft.trim()
    if (!name) return
    const bookmark = createDocumentBookmark({
      name,
      snippet: bookmarkSelection.snippet,
      from: bookmarkSelection.from,
      to: bookmarkSelection.to,
    })
    ;(editor.chain().focus().setTextSelection(bookmarkSelection) as any).setBookmark({ bookmarkId: bookmark.id }).run()
    onBookmarkCreate(bookmark)
    setBookmarkSelection(null)
    setBookmarkDraft("")
  }

  const estimatedPages = Math.ceil(wordCountDisplay / 275)

  // One menu for the shape of a paragraph (body, headings, lists), and one button for alignment.
  const paragraphStyleLabel = editor?.isActive("heading", { level: 1 })
    ? "Heading 1"
    : editor?.isActive("heading", { level: 2 })
      ? "Heading 2"
      : editor?.isActive("bulletList")
        ? "Bulleted list"
        : editor?.isActive("orderedList")
          ? "Numbered list"
          : "Body text"
  const textAlignment = editor?.isActive({ textAlign: "center" })
    ? "center"
    : editor?.isActive({ textAlign: "right" })
      ? "right"
      : editor?.isActive({ textAlign: "justify" })
        ? "justify"
        : "left"
  const AlignmentIcon = { left: AlignLeft, center: AlignCenter, right: AlignRight, justify: AlignJustify }[textAlignment]
  const modKeyLabel = getPlatform() === "macos" ? "⌘" : "Ctrl+"
  const applyParagraphStyle = (style: string) => {
    if (!editor) return
    const chain = editor.chain().focus()
    if (editor.isActive("bulletList") && style !== "Bulleted list") chain.toggleBulletList()
    if (editor.isActive("orderedList") && style !== "Numbered list") chain.toggleOrderedList()
    if (style === "Heading 1") chain.setHeading({ level: 1 })
    else if (style === "Heading 2") chain.setHeading({ level: 2 })
    else chain.setParagraph()
    if (style === "Bulleted list" && !editor.isActive("bulletList")) chain.toggleBulletList()
    if (style === "Numbered list" && !editor.isActive("orderedList")) chain.toggleOrderedList()
    chain.run()
  }

  return (
    <>
      <div className={`${compactMode && !fillContainer ? "flex min-h-[380px] flex-col pane-surface" : "flex h-full min-h-0 flex-col pane-surface"}`}>
        {!compactMode && (
          <div className="editor-toolbar-shell relative">
          <div ref={formatToolbarRef} className="editor-format-toolbar mx-auto mt-2 flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center justify-center gap-y-1 rounded-2xl border border-border bg-card/95 p-1 shadow-[0_1px_0_rgb(60_40_20/0.04)]">
          <TooltipProvider>
            <div className="flex items-center space-x-1 glass-toolbar-group">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8`}
                    onClick={() => editor?.chain().focus().undo().run()}
                    disabled={!editor?.can().undo()}
                    aria-label="Undo"
                  >
                    <Undo className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Undo</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8`}
                    onClick={() => editor?.chain().focus().redo().run()}
                    disabled={!editor?.can().redo()}
                    aria-label="Redo"
                  >
                    <Redo className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Redo</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>
          <TooltipProvider>
            <div className="flex items-center space-x-1 glass-toolbar-group">
              {onCommentCreate && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`${toolbarButtonClass} h-8 w-8`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={handleAddComment}
                      disabled={!editor || !selectedNode || !onCommentCreate}
                      aria-label="Add comment"
                    >
                      <MessageSquarePlus className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Add Comment</TooltipContent>
                </Tooltip>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8 transition-colors duration-200 ${editor?.isActive("bold") ? "bg-secondary" : ""}`}
                    onClick={() => editor?.chain().focus().toggleBold().run()}
                    aria-label="Bold"
                    aria-pressed={Boolean(editor?.isActive("bold"))}
                  >
                    <BoldIcon className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Bold</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8 ${editor?.isActive("italic") ? "bg-secondary" : ""}`}
                    onClick={() => editor?.chain().focus().toggleItalic().run()}
                    aria-label="Italic"
                    aria-pressed={Boolean(editor?.isActive("italic"))}
                  >
                    <ItalicIcon className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Italic</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8 ${editor?.isActive("underline") ? "bg-secondary" : ""}`}
                    onClick={() => editor?.chain().focus().toggleUnderline().run()}
                    aria-label="Underline"
                    aria-pressed={Boolean(editor?.isActive("underline"))}
                  >
                    <UnderlineIcon className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Underline</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>
          <div className="flex items-center glass-toolbar-group">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className={`${toolbarButtonClass} h-8 gap-1.5 rounded-lg px-2.5 text-[13px] font-medium`}
                  aria-label={`Paragraph style: ${paragraphStyleLabel}`}
                  onMouseDown={(event) => event.preventDefault()}
                >
                  {paragraphStyleLabel}
                  <ChevronDown className="h-3 w-3 opacity-70" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-52" onCloseAutoFocus={(event) => event.preventDefault()}>
                <DropdownMenuRadioGroup value={paragraphStyleLabel} onValueChange={applyParagraphStyle}>
                  <DropdownMenuRadioItem value="Body text">Body text</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="Heading 1">
                    <Heading1 className="mr-2 h-4 w-4" />
                    Heading 1
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="Heading 2">
                    <Heading2 className="mr-2 h-4 w-4" />
                    Heading 2
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="Bulleted list">
                    <List className="mr-2 h-4 w-4" />
                    Bulleted list
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="Numbered list">
                    <ListOrdered className="mr-2 h-4 w-4" />
                    Numbered list
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className={`${toolbarButtonClass} h-8 gap-0.5 rounded-lg px-2`}
                        aria-label={`Alignment: ${{ left: "left", center: "centered", right: "right", justify: "justified" }[textAlignment]}`}
                        onMouseDown={(event) => event.preventDefault()}
                      >
                        <AlignmentIcon className="h-4 w-4" />
                        <ChevronDown className="h-3 w-3 opacity-70" />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Alignment</TooltipContent>
                </Tooltip>
              </TooltipProvider>
              <DropdownMenuContent align="start" className="w-56" onCloseAutoFocus={(event) => event.preventDefault()}>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Alignment</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={textAlignment} onValueChange={(value) => editor?.chain().focus().setTextAlign(value).run()}>
                  {(
                    [
                      { value: "left", label: "Left", Icon: AlignLeft, keys: "L" },
                      { value: "center", label: "Centered", Icon: AlignCenter, keys: "E" },
                      { value: "right", label: "Right", Icon: AlignRight, keys: "R" },
                      { value: "justify", label: "Justified", Icon: AlignJustify, keys: "J" },
                    ] as const
                  ).map(({ value, label, Icon, keys }) => (
                    <DropdownMenuRadioItem key={value} value={value}>
                      <Icon className="mr-2 h-4 w-4" />
                      {label}
                      <span className="ml-auto pl-3 text-xs tracking-wide text-muted-foreground">{modKeyLabel}⇧{keys}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <TooltipProvider>
            <div className="flex items-center space-x-1 glass-toolbar-group">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8`}
                    onClick={() => (editor?.chain().focus() as any).setPageBreak().run()}
                    aria-label="Insert page break"
                  >
                    <FileBreak className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Insert Page Break</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>
          <TooltipProvider>
            <div className="flex items-center space-x-1 glass-toolbar-group">
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="soft-hover-box flex items-center rounded-md px-1" onPointerDown={rememberToolbarHighlight}>
                    <Type className="h-4 w-4 mr-1" />
                    <Select
                      value={toolbarFontFamily}
                      onValueChange={handleFontFamilyChange}
                    >
                      <SelectTrigger className="soft-hover-box h-8 w-[88px] border-none bg-transparent px-2 shadow-none focus:ring-0 focus:ring-offset-0" aria-label="Font type">
                        <SelectValue placeholder="Type" />
                      </SelectTrigger>
                      <SelectContent>
                        {EDITOR_FONT_FAMILIES.map((family) => (
                          <SelectItem key={family.id} value={family.id}>
                            {family.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={toolbarFontSize}
                      onValueChange={handleFontSizeChange}
                    >
                      <SelectTrigger className="soft-hover-box h-8 w-16 border-none bg-transparent px-2 shadow-none focus:ring-0 focus:ring-offset-0" aria-label="Font size">
                        <SelectValue placeholder="Size" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10</SelectItem>
                        <SelectItem value="12">12</SelectItem>
                        <SelectItem value="14">14</SelectItem>
                        <SelectItem value="16">16</SelectItem>
                        <SelectItem value="18">18</SelectItem>
                        <SelectItem value="20">20</SelectItem>
                        <SelectItem value="24">24</SelectItem>
                        <SelectItem value="30">30</SelectItem>
                        <SelectItem value="36">36</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </TooltipTrigger>
                <TooltipContent>Font Size</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>
          <TooltipProvider>
            <div className="flex items-center space-x-1 glass-toolbar-group">
              {onBookmarkCreate && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`${toolbarButtonClass} h-8 w-8`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={handleAddBookmark}
                      disabled={!editor || !selectedNode}
                      aria-label="Add bookmark"
                      data-add-bookmark="true"
                    >
                      <BookmarkPlus className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Add Bookmark</TooltipContent>
                </Tooltip>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8 ${typewriterScrolling ? "bg-secondary" : ""}`}
                    onClick={() => onTypewriterScrollingChange?.(!typewriterScrolling)}
                    aria-label="Typewriter scrolling"
                    aria-pressed={typewriterScrolling}
                    data-typewriter-toggle="true"
                  >
                    <TextCursor className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Typewriter scrolling</TooltipContent>
              </Tooltip>
              {pageViewAvailable ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`${toolbarButtonClass} h-8 w-8 ${pageViewOn ? "bg-secondary" : ""}`}
                      onClick={() => pageLines?.onPageViewChange(!pageViewOn)}
                      aria-label="Print layout"
                      aria-pressed={pageViewOn}
                      data-page-view-toggle="toolbar"
                    >
                      <FileIcon className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{pageViewOn && !pageViewActive ? "Print layout: shown in a wider window" : "Print layout"}</TooltipContent>
                </Tooltip>
              ) : null}
              <div className="flex items-center gap-1 px-1">
                <Highlighter className="h-3.5 w-3.5 text-muted-foreground" />
                <Select
                  value={linguisticFocus ?? "off"}
                  onValueChange={(value) => setLinguisticFocus(value === "off" ? null : (value as LinguisticFocusCategory))}
                >
                  <SelectTrigger className="h-8 w-[132px] border-none bg-transparent px-2 text-xs shadow-none focus:ring-0" aria-label="Linguistic focus" data-linguistic-focus="true">
                    <SelectValue placeholder="Language" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off">No focus</SelectItem>
                    {LINGUISTIC_FOCUS_CATEGORIES.map((category) => (
                      <SelectItem key={category} value={category}>
                        {LINGUISTIC_FOCUS_LABELS[category]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <RevisionPassControl editor={editor} ignore={storyNames} />
              <WordLookupControl editor={editor} />
              <GrammarCheckControl editor={editor} pageKey={selectedNode} />
              <ReadAloudControl editor={editor} />
              <SuggestionsControl editor={editor} context={suggestions ?? null} />
            </div>
          </TooltipProvider>
          </div>
          {formatToolbarOverflows ? (
            <div className="editor-format-scroll-cue" aria-hidden="true">
              <ChevronRight className="h-4 w-4" />
            </div>
          ) : null}
          </div>
        )}
        {compactMode && (
          <div className="flex flex-wrap items-center justify-end gap-1 border-b border-border bg-transparent p-2">
            <TooltipProvider>
              {onCommentCreate ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`${toolbarButtonClass} h-8 w-8`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={handleAddComment}
                      disabled={!editor || !selectedNode || !onCommentCreate}
                      aria-label="Add comment"
                    >
                      <MessageSquarePlus className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Add Comment</TooltipContent>
                </Tooltip>
              ) : null}
              {onBookmarkCreate ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`${toolbarButtonClass} h-8 w-8`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={handleAddBookmark}
                      disabled={!editor || !selectedNode}
                      aria-label="Add bookmark"
                      data-add-bookmark="true"
                    >
                      <BookmarkPlus className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Add Bookmark</TooltipContent>
                </Tooltip>
              ) : null}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`${toolbarButtonClass} h-8 w-8 ${typewriterScrolling ? "bg-secondary" : ""}`}
                    onClick={() => onTypewriterScrollingChange?.(!typewriterScrolling)}
                    aria-label="Typewriter scrolling"
                    aria-pressed={typewriterScrolling}
                    data-typewriter-toggle="true"
                  >
                    <TextCursor className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Typewriter scrolling</TooltipContent>
              </Tooltip>
              {pageViewAvailable ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`${toolbarButtonClass} h-8 w-8 ${pageViewOn ? "bg-secondary" : ""}`}
                      onClick={() => pageLines?.onPageViewChange(!pageViewOn)}
                      aria-label="Print layout"
                      aria-pressed={pageViewOn}
                      data-page-view-toggle="toolbar"
                    >
                      <FileIcon className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{pageViewOn && !pageViewActive ? "Print layout: shown in a wider window" : "Print layout"}</TooltipContent>
                </Tooltip>
              ) : null}
            </TooltipProvider>
            <Select
              value={linguisticFocus ?? "off"}
              onValueChange={(value) => setLinguisticFocus(value === "off" ? null : (value as LinguisticFocusCategory))}
            >
              <SelectTrigger className="h-8 w-[120px] border-none bg-transparent px-2 text-xs shadow-none focus:ring-0" aria-label="Linguistic focus" data-linguistic-focus="true">
                <SelectValue placeholder="Language" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="off">No focus</SelectItem>
                {LINGUISTIC_FOCUS_CATEGORIES.map((category) => (
                  <SelectItem key={category} value={category}>
                    {LINGUISTIC_FOCUS_LABELS[category]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <RevisionPassControl editor={editor} ignore={storyNames} />
            <WordLookupControl editor={editor} />
            <GrammarCheckControl editor={editor} pageKey={selectedNode} />
            <ReadAloudControl editor={editor} />
            <SuggestionsControl editor={editor} context={suggestions ?? null} />
          </div>
        )}
        <div
          ref={attachScrollContainer}
          className={`editor-scroll-container relative ${compactMode && !fillContainer ? "min-h-[320px] overflow-auto" : "flex-1 min-h-0 overflow-auto"} ${pageViewActive ? "overflow-x-auto" : "overflow-x-hidden"} editor-backdrop ${typewriterScrolling ? "is-typewriter" : ""}`}
        >
          {desk}
          {findBarOpen && (
            // The page scrolls under this zero-height sticky row, which keeps the bar at the top of the
            // visible page however far down the writer is.
            <div className="sticky top-0 z-[80] h-0">
              <div
                className="absolute right-4 top-4 flex w-[min(420px,calc(100%-2rem))] items-center gap-2 rounded-lg border border-border bg-popover/95 px-2 py-2 text-popover-foreground shadow-lg backdrop-blur"
              >
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                <Input
                  ref={findInputRef}
                  value={findQuery}
                  onChange={(event) => setFindQuery(event.target.value)}
                  placeholder="Find in document"
                  aria-label="Find in document"
                  className="h-8 border-none bg-transparent px-1 py-0 text-sm text-popover-foreground placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault()
                      if (event.shiftKey) {
                        goToFindMatch(activeFindMatchIndex - 1)
                      } else {
                        goToFindMatch(activeFindMatchIndex + 1)
                      }
                    }
                  }}
                />
                <span className="min-w-[52px] text-right text-xs text-muted-foreground">
                  {findMatches.length === 0 ? "0/0" : `${activeFindMatchIndex + 1}/${findMatches.length}`}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => goToFindMatch(activeFindMatchIndex - 1)}
                  onMouseDown={(event) => event.preventDefault()}
                  disabled={findMatches.length === 0}
                  aria-label="Previous match"
                >
                  <ChevronUp className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => goToFindMatch(activeFindMatchIndex + 1)}
                  onMouseDown={(event) => event.preventDefault()}
                  disabled={findMatches.length === 0}
                  aria-label="Next match"
                >
                  <ChevronDown className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => {
                    setFindBarOpen(false)
                    editor?.chain().focus().run()
                  }}
                  aria-label="Close find bar"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          <div
            ref={paperRef}
            className={`editor-wrapper relative mx-auto my-4 ${typewriterScrolling ? "is-typewriter" : ""}`}
            data-paper={paperAppearance === "manuscript" ? "manuscript" : "theme"}
            data-spotlight={spotlight === "off" ? undefined : spotlight}
            data-page-view={pageViewActive ? "true" : undefined}
            data-pv-title={pageViewActive && documentPages?.textIncluded && documentPages.opensWithTitle ? documentPages.titleAlign : undefined}
            style={pageViewActive ? pageViewStyle(pageViewScale, documentPages, pageViewSnapshot.sheets) : undefined}
            onMouseDown={pageViewActive ? handlePageViewMouseDown : undefined}
          >
            {pageViewActive ? <PageSheets snapshot={pageViewSnapshot} pages={documentPages} /> : null}
            <EditorContent editor={editor} className="editor" />
            {editor && !pageViewActive && pageLines?.showPageLines && documentPages?.textIncluded ? (
              <PageLinesOverlay editor={editor} store={pageStarts} firstPage={documentPages.firstPage} containerRef={paperRef} />
            ) : null}
          </div>
          {slashMenu && (
            <div
              className={`absolute z-[70] w-[320px] overflow-hidden rounded-xl border shadow-2xl backdrop-blur-xl border-border bg-popover/95 text-popover-foreground`}
              style={{
                top: slashMenu.position.top,
                left: slashMenu.position.left,
              }}
            >
              <div
                className="border-b border-border px-3 py-2 text-xs uppercase tracking-[0.2em] text-muted-foreground"
              >
                Commands
              </div>
              {filteredSlashCommands.length > 0 ? (
                <div className="max-h-72 overflow-auto p-1.5">
                  {filteredSlashCommands.map((command, index) => {
                    const Icon = command.icon
                    const isSelected = index === slashSelectedIndex
                    return (
                      <button
                        key={command.id}
                        type="button"
                        className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${isSelected ? "bg-overlay/10" : "hover:bg-overlay/5"}`}
                        onMouseDown={(event) => {
                          event.preventDefault()
                          executeSlashCommand(command.id)
                        }}
                      >
                        <span
                          className="mt-0.5 rounded-md bg-overlay/10 p-1 text-foreground"
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium leading-tight">{command.label}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {command.description}
                          </span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="p-3 text-sm text-muted-foreground">No matching commands.</div>
              )}
            </div>
          )}
          {mentionMenu && (
            <div
              className={`entity-mention-menu absolute z-[70] w-[320px] overflow-hidden rounded-xl border shadow-2xl backdrop-blur-xl border-border bg-popover/95 text-popover-foreground`}
              style={{
                top: mentionMenu.position.top,
                left: mentionMenu.position.left,
              }}
            >
              <div
                className="border-b border-border px-3 py-2 text-xs uppercase tracking-[0.2em] text-muted-foreground"
              >
                Story Bible
              </div>
              {mentionOptions.length > 0 ? (
                <div className="max-h-72 overflow-auto p-1.5">
                  {mentionOptions.map((option, index) => {
                    const isSelected = index === mentionSelectedIndex
                    const label = option.kind === "entity" ? option.entity.name : `Create ${STORY_ENTITY_TYPE_LABELS[option.type]} “${option.name}”`
                    const description = option.kind === "entity"
                      ? option.entity.summary || STORY_ENTITY_TYPE_LABELS[option.entity.type]
                      : `Add a new ${STORY_ENTITY_TYPE_LABELS[option.type].toLowerCase()} and tag it here.`
                    return (
                      <button
                        key={option.kind === "entity" ? option.entity.id : `create-${option.type}-${option.name}`}
                        type="button"
                        className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${isSelected ? "bg-overlay/10" : "hover:bg-overlay/5"}`}
                        onMouseDown={(event) => {
                          event.preventDefault()
                          executeMentionOption(option)
                        }}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-medium leading-tight">{label}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {description}
                          </span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="p-3 text-sm text-muted-foreground">
                  Type a name to tag or create a story-bible entry.
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-1 text-[12.5px] text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            {documentTitle ? <span className="truncate font-medium text-foreground">{documentTitle}</span> : null}
            <span>{wordCountDisplay} words</span>
            <span aria-hidden="true">·</span>
            <PageStatus
              editor={editor}
              store={pageViewActive ? pageViewController.starts : pageStarts}
              documentId={selectedNode}
              pages={sheetPages}
              estimatedPages={estimatedPages}
              scrollContainerRef={scrollContainerRef}
              onGoToPosition={goToPosition}
              pageViewAvailable={pageViewAvailable}
              pageViewActive={pageViewActive}
              pageCount={sheetPageCount}
            />
          </div>
        </div>
        <PromptDialog
          open={commentSelection !== null}
          title="Add a comment"
          description="This note stays attached to the selected text."
          label="Comment"
          value={commentDraft}
          multiline
          confirmLabel="Add comment"
          onValueChange={setCommentDraft}
          onConfirm={confirmComment}
          onCancel={() => {
            setCommentSelection(null)
            setCommentDraft("")
          }}
        />
        <PromptDialog
          open={bookmarkSelection !== null}
          title="Bookmark"
          description={bookmarkSelection?.snippet ? `“${bookmarkSelection.snippet}”` : undefined}
          label="Name"
          value={bookmarkDraft}
          confirmLabel="Add bookmark"
          onValueChange={setBookmarkDraft}
          onConfirm={confirmBookmark}
          onCancel={() => {
            setBookmarkSelection(null)
            setBookmarkDraft("")
          }}
        />
        <Dialog open={bookmarkHintOpen} onOpenChange={setBookmarkHintOpen}>
          <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
            <DialogHeader>
              <DialogTitle>Choose text to bookmark</DialogTitle>
              <DialogDescription>Place the caret in a sentence, or select text, and try again.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" onClick={() => setBookmarkHintOpen(false)}>
                OK
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </>
  )
}
