"use client"

import type React from "react"

import { useState, useEffect, useMemo, useRef, useCallback } from "react"
import { FileText, Save, FolderOpen, Pencil, Check, X, Maximize, Minimize, Rows3, Rows2, Target, Book, ChevronLeft, FileUp, Columns2, Pin, Search, Download, Send, Flag, LayoutGrid, MoreHorizontal, PanelRight, FilePlus2, History, Timer, Globe, UserPlus, MessageSquareText, PenLine, BookUser, Paperclip, House, Settings2, ImagePlus, Snowflake, BookOpenText, StickyNote, CalendarClock, type LucideIcon } from "lucide-react"
import { StoryTimeline } from "@/components/story-timeline"
import { TheEndMoment } from "@/components/the-end"
import { DeskLucy } from "@/components/lucy/desk-lucy"
import { NextTimeNoteCard, NextTimeNoteDialog } from "@/components/next-time-note"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { TiptapEditor } from "@/components/tiptap-editor"
import { Outliner } from "@/components/outliner"
import { Inspector, type InspectorTab } from "@/components/inspector"
import { AppSpine } from "@/components/app-spine"
import { CommandPalette, type PaletteAction, type PaletteDocument } from "@/components/command-palette"
import { PublishView } from "@/components/publish-view"
import { ProjectCoverDialog } from "@/components/project-cover"
import { GoalBar, WeekDots, coverColorFor } from "@/components/lamplight"
import { whereYouLeftOff } from "@/lib/desk"
import { SETTINGS_HREF } from "@/lib/settings-links"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { useSession } from "@/components/account/session-provider"
import { FlowMode, type FlowModeDocument } from "@/components/flow-mode"
import { TargetsDashboard } from "@/components/targets-dashboard"
import { QuickReferencePane } from "@/components/quick-reference-pane"
import { CompactWorkspace, type CompactPane } from "@/components/mobile-workspace"
import { EditorWorkspace } from "@/components/editor-workspace"
import { EReader } from "@/components/e-reader"
import { useCompactLayout } from "@/hooks/use-compact-layout"
import { useTheme } from "next-themes"
import { ResizableSidebar } from "@/components/resizable"
import { SettingsDialog, type SettingsPaneId } from "@/components/settings-dialog"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { Input } from "@/components/ui/input"
import {
  type NextTimeNote,
  type AscriviaProject,
  type DocumentData,
  type DocumentComment,
  type DocumentSnapshot,
  type DocumentBookmark,
  type PageSnapshot,
  type SnapshotTrigger,
  type ResearchItem,
  type ResearchItemType,
  type TargetsSettings,
  type TreeNode,
  type CompileOutputFormat,
  type CompilePreset,
  type ProjectSettings,
  type StoryEntity,
  type StoryEntityType,
  type Collection,
  COMPILE_FORMAT_LABELS,
  COMPILE_OUTPUT_FORMATS,
} from "@/lib/project-types"
import FileSidebar from "@/components/file-sidebar"
import { CollectionTabs } from "@/components/collection-tabs"
import { CollectionList } from "@/components/collection-list"
import { ProjectSearchDialog } from "@/components/project-search-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { PromptDialog } from "@/components/prompt-dialog"
import { clearUnsyncedCopy, readUnsyncedCopy, writeUnsyncedCopy } from "@/lib/draft-backup"
import { changedDocumentIds, projectState, sameProjectState, stateFingerprint, type ProjectState } from "@/lib/project-fingerprint"
import { getCollab, getCommunity, getProjectStore } from "@/lib/cloud/client"
import { ProjectStoreError, type SaveReceipt } from "@/lib/cloud/projects"
import { EditorLockContext, ROOM_LOCK_COPY, RoomLockBanner } from "@/components/collab/room-lock"
import { applyRemoteDocuments, applyRemoteEntities, applyRemoteSettings } from "@/lib/collab/apply-remote"
import type { Peer } from "@/lib/collab/session"
import { LOCATE_EVENT } from "@/components/collab/collab-extension"
import { JoiningRoom, RoomNotice, useBinderPresence, WritersHere } from "@/components/collab/presence"
import { useWritingRoom } from "@/components/collab/use-writing-room"
import { AccountMenu } from "@/components/community/account-menu"
import { useReportContext } from "@/components/support/problem-recorder"
import { ShareDialog } from "@/components/community/share-dialog"
import { PublishDialog } from "@/components/community/publish-dialog"
import { SprintTimer } from "@/components/community/sprint-timer"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { ReaderCommentsPanel } from "@/components/community/reader-comments-panel"
import { syncChallenges } from "@/components/community/challenges"
import { notifyError, notifyInfo, notifySuccess, notifyWithUndo } from "@/lib/notify"
import { recordProblem } from "@/lib/support/report-context"
import { Atmosphere, DeskAtmosphere } from "@/components/appearance/atmosphere"
import { Companion } from "@/components/appearance/companion"
import { emitCompanionSignal } from "@/lib/appearance/companion-signals"
import { localDayKey, STREAK_WORDS_PER_DAY, reportWordsWritten } from "@/lib/appearance/writing-streak"
import {
  addToWritingRecord,
  EMPTY_ACTIVITY,
  EMPTY_WRITING_DAY,
  noteWordsBroughtIn,
  summarizeWritingRecord,
  takeWordsBroughtIn,
  type WritingActivity,
} from "@/lib/writing-record"
import { saveStatusLabel, type SaveStatus } from "@/lib/save-status"

import { describeParts, downloadProjectFile, importProjectFile, PROJECT_FILE_EXTENSION } from "@/lib/project-io"
import { saveAs } from "file-saver"
import {
  extractCurrentProject,
  normalizeProject,
  getDefaultProjectSettings,
  buildMetadataDefaults,
  findTemplateForSectionType,
  computeContentHash,
  MAX_FROZEN_DRAFTS,
  type FrozenDraft,
} from "@/lib/project-types"
import { normalizeSectionType } from "@/lib/compile-pipeline"
import { DraftsDialog, type CurrentPage } from "@/components/drafts/drafts-dialog"
import type { SuggestionContext } from "@/components/collab/suggestions"
import { loadPreferences, normalizePaperAppearance, normalizeTheme, updatePreference, type AppTheme, type PaperAppearance } from "@/lib/user-preferences"
import { cn } from "@/lib/utils"
import { GlassIconButton, GlassPanel, GlassSegmented, GlassToolbarGroup } from "@/components/glass-ui"
import { buildCompileBundle, buildCompileSegments, resolvePdfPresetId } from "@/lib/compile-pipeline"
import { buildPdfBytes, PDF_TRIMS, pdfTrimOf, type PdfTrimId } from "@/lib/compile-pdf"
import { BookDesignDialog } from "@/components/book-design/book-design-dialog"
import type { SubmissionExportOptions } from "@/components/publish/submit-path"
import { SeriesPanel } from "@/components/series/series-panel"
import { useSeriesBible } from "@/components/series/use-series-bible"
import { useManuscriptPagination } from "@/hooks/use-manuscript-pagination"
import { PageLinesContext, type PageLinesContextValue } from "@/components/page-lines"
import { PagePreviewDialog, type PagePreviewRequest } from "@/components/page-preview-dialog"
import { buildEpubBytes } from "@/lib/compile-epub"
import { buildDocxBlob } from "@/lib/compile-docx"
import {
  buildManuscriptModel,
  buildSubmissionDocx,
  buildSubmissionPdf,
  manuscriptFileName,
  manuscriptWordCount,
  submissionSegments,
} from "@/lib/submission-manuscript"
import { importDocxFromArrayBuffer, type ImportSection } from "@/lib/docx-import"
import { insertNodesUnderParent, reorderSiblingNodes, findPreferredImportParentId, listBinderDocuments, pickAlternateDocumentId } from "@/lib/binder-utils"
import { toggleSplitLayout, type EditorSplitLayout } from "@/lib/editor-panes"
import { createStoryEntity, listStoryEntities, removeStoryEntity, upsertStoryEntity } from "@/lib/story-bible"
import {
  addDocumentToCollection,
  buildCollectionCorkboardTree,
  COLLECTION_CORKBOARD_PREFIX,
  createManualCollection,
  createSearchCollection,
  isCollectionCorkboardParentId,
  nextCollectionName,
  removeDocumentFromCollection,
  renameCollection,
  reorderCollectionDocuments,
  resolveCollectionItems,
  upsertCollection,
} from "@/lib/collections"
import { isProjectSearchShortcut, type ProjectSearchHit } from "@/lib/project-search"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

import { getPlatform } from "@/lib/environment"
import { computeWordCountFromHtml, createSnapshotRecord, htmlToPlainText } from "@/lib/snapshot-utils"
import type { EditorCommentDraft } from "@/lib/comment-utils"
import { deleteFromTrash, emptyTrash, moveToTrash, restoreFromTrash, type BinderState } from "@/lib/binder-trash"

// Snapshots of pages that changed since their newest one: one for each page whose text differs from
// what `heads` (each page's newest snapshot, by text hash) says. Empty pages are skipped unless asked.
const takeSnapshots = (
  documents: Record<string, DocumentData>,
  documentIds: string[],
  trigger: SnapshotTrigger,
  heads: Record<string, string>,
  options?: { note?: string; includeEmptyDocuments?: boolean },
): PageSnapshot[] => {
  const taken: PageSnapshot[] = []
  for (const documentId of documentIds) {
    const document = documents[documentId]
    if (!document) continue
    if (!options?.includeEmptyDocuments && htmlToPlainText(document.content || "").trim().length === 0) continue
    const snapshot = createSnapshotRecord(document, { note: options?.note, trigger })
    if (heads[documentId] === snapshot.contentHash) continue
    taken.push({ documentId, snapshot })
  }
  return taken
}

// A save that the account answered with a different fingerprint from what was sent.
class SaveMismatchError extends Error {
  revision: number

  constructor(revision: number) {
    super("Your account's copy doesn't match what you wrote.")
    this.revision = revision
  }
}

const findNodeById = (nodes: TreeNode[], nodeId: string): TreeNode | null => {
  for (const node of nodes) {
    if (node.id === nodeId) return node
    if (node.children?.length) {
      const found = findNodeById(node.children, nodeId)
      if (found) return found
    }
  }
  return null
}

const clampNumber = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

// The writer's own calendar day, the same as streaks and challenges use.
const getTodayKey = (): string => localDayKey(new Date())

const calculateProjectWordCount = (sourceDocuments: Record<string, DocumentData>): number => {
  return Object.values(sourceDocuments).reduce((total, document) => total + (document.wordCount || 0), 0)
}

const insertNodeUnderParent = (nodes: TreeNode[], parentId: string | null, newNode: TreeNode): TreeNode[] => {
  if (parentId === null) {
    return [...nodes, newNode]
  }

  return nodes.map((node) => {
    if (node.id === parentId && node.type === "folder") {
      return {
        ...node,
        children: [...(node.children ?? []), newNode],
      }
    }
    if (node.children?.length) {
      return {
        ...node,
        children: insertNodeUnderParent(node.children, parentId, newNode),
      }
    }
    return node
  })
}

const inferResearchTypeFromPath = (path: string): ResearchItemType => {
  const lowerPath = path.toLowerCase()
  if (lowerPath.endsWith(".pdf")) return "pdf"
  if (
    lowerPath.endsWith(".png") ||
    lowerPath.endsWith(".jpg") ||
    lowerPath.endsWith(".jpeg") ||
    lowerPath.endsWith(".gif") ||
    lowerPath.endsWith(".webp") ||
    lowerPath.endsWith(".bmp") ||
    lowerPath.endsWith(".svg") ||
    lowerPath.endsWith(".avif") ||
    lowerPath.endsWith(".tif") ||
    lowerPath.endsWith(".tiff")
  ) {
    return "image"
  }
  return "note"
}

const stripFileExtension = (name: string): string => {
  return name.replace(/\.[^/.]+$/, "")
}

const plainTextToHtml = (value: string): string => {
  const escaped = value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

  const paragraphs = escaped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (paragraphs.length === 0) return ""
  return paragraphs.map((line) => `<p>${line}</p>`).join("")
}

const INSPECTOR_WIDTH_REM = 24

// The writing room has four modes instead of a toolbar of view buttons.
type WorkspaceMode = "write" | "plan" | "review" | "publish"
const WORKSPACE_MODES: { id: WorkspaceMode; label: string; hint: string }[] = [
  { id: "write", label: "Write", hint: "The page" },
  { id: "plan", label: "Plan", hint: "Index cards, outline and goals" },
  { id: "review", label: "Review", hint: "Notes from friends reading along" },
  { id: "publish", label: "Publish", hint: "Send it to the Library, to agents and magazines, or publish it yourself" },
]

// A small switch between two or three ways of looking at the same mode, like Page and Flow.
function SegmentedSwitch({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string; icon: LucideIcon }[]
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-xl bg-overlay/[0.07] p-[3px]">
      {options.map((option) => {
        const Icon = option.icon
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-card font-semibold text-foreground shadow-[0_1px_2px_rgb(60_40_20/0.14)]" : "font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" />
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

interface WritingAppProps {
  // The account project to open. Each project has its own URL, /write/[projectId].
  projectId: string
  // A sprint of the circle's the writer came from, to sprint along with it.
  sprintEventId?: string | null
}

export function WritingApp({ projectId, sprintEventId = null }: WritingAppProps) {
  const router = useRouter()
  const celebrateBadges = useBadgeCelebration()
  const { user: sessionUser } = useSession()
  const { streak, dailyWordGoal } = useAppearance()
  // Notes from friends reading along that the writer hasn't resolved yet, counted on Review and Readers.
  const { data: readerComments } = useCloudQuery(() => getCommunity().listProjectComments(projectId), [projectId], {
    collections: ["readerComments", "users"],
  })
  const openReaderNotes = (readerComments ?? []).filter((view) => !view.comment.resolved).length
  // Writing together: the project's room, when friends write in it too (components/collab).
  const {
    room: writingRoom,
    status: roomStatus,
    statusDetail: roomStatusDetail,
    peers: roomPeers,
    scribe: roomScribe,
    join: joinRoom,
  } = useWritingRoom()
  const roomSession = writingRoom?.session ?? null
  // Writing in someone else's project, as a co-writer or an editor: only its owner shares, publishes or renames it.
  const coWriting = writingRoom?.role === "co-writer" || writingRoom?.role === "editor"
  const editorCollab = useMemo(() => (roomSession ? { session: roomSession } : null), [roomSession])
  const binderPresence = useBinderPresence(roomPeers)
  const [viewMode, setViewMode] = useState<"document" | "flow" | "outliner" | "timeline" | "targets" | "publish">("document")
  // Review mode is the page with readers' notes in the margin; it shares the document view with Write.
  const [reviewing, setReviewing] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [projectSearchQuery, setProjectSearchQuery] = useState("")
  // Goes up to open the sprint picker: from the desk's "Start a writing sprint" and from ⌘K.
  const [sprintSignal, setSprintSignal] = useState(0)
  const [sprinting, setSprinting] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("document")
  const [mobilePane, setMobilePane] = useState<CompactPane>(null)
  const isCompact = useCompactLayout()
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null)
  const [selectedNode, setSelectedNode] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)
  const { theme, setTheme } = useTheme()

  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved")
  const [saveError, setSaveError] = useState<string | null>(null)
  const [paperAppearance, setPaperAppearance] = useState<PaperAppearance>("matched")
  const [unsavedDialogOpen, setUnsavedDialogOpen] = useState(false)
  const [linkPromptOpen, setLinkPromptOpen] = useState(false)
  const [linkPromptValue, setLinkPromptValue] = useState("https://")
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsPane, setSettingsPane] = useState<SettingsPaneId>("appearance")
  const [currentProject, setCurrentProject] = useState<AscriviaProject | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [shareDialogOpen, setShareDialogOpen] = useState(false)
  const [publishDialogOpen, setPublishDialogOpen] = useState(false)
  const [draftComplete, setDraftComplete] = useState(false)
  // The moment a draft is marked complete (components/the-end.tsx).
  const [theEnd, setTheEnd] = useState(false)
  const [coverMediaId, setCoverMediaId] = useState<string | null>(null)
  // What the account keeps beside the writing, for a .ascrivia file: when the draft was marked
  // complete, and the words the project held when it came into the account.
  const recordExtrasRef = useRef<{ draftCompleteAt: string | null; importedWords: number }>({ draftCompleteAt: null, importedWords: 0 })
  const [coverDialogOpen, setCoverDialogOpen] = useState(false)
  const [documents, setDocuments] = useState<Record<string, DocumentData>>({})
  // The pages as they are now, for timers and saves that outlive a render.
  const documentsRef = useRef(documents)
  documentsRef.current = documents
  const [entities, setEntities] = useState<Record<string, StoryEntity>>({})
  const [collections, setCollections] = useState<Collection[]>([])
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null)
  const [treeData, setTreeData] = useState<TreeNode[]>([])
  const [projectSettings, setProjectSettings] = useState<ProjectSettings>(getDefaultProjectSettings())
  // A note to yourself for next time (components/next-time-note.tsx): yours, kept with the project, and
  // pinned over the page when the project opens with one.
  const noteKey = sessionUser?.id ?? "me"
  const noteKeyRef = useRef(noteKey)
  noteKeyRef.current = noteKey
  const [nextTimeOpen, setNextTimeOpen] = useState(false)
  const [noteGreeting, setNoteGreeting] = useState<NextTimeNote | null>(null)
  const myNextTimeNote = projectSettings.nextTimeNotes?.[noteKey] ?? null
  const saveNextTimeNote = (text: string) => {
    setProjectSettings((current) => {
      const { [noteKey]: _previous, ...others } = current.nextTimeNotes ?? {}
      const notes = text ? { ...others, [noteKey]: { text, at: new Date().toISOString() } } : others
      const { nextTimeNotes: _notes, ...rest } = current
      return Object.keys(notes).length > 0 ? { ...rest, nextTimeNotes: notes } : rest
    })
    if (text) notifySuccess("Your note will be waiting for you next time.")
  }
  // Suggesting, in a writing room: who this writer is, and whether they must suggest: editors always do,
  // and co-writers when the owner asks. The owner sees their co-writers to choose.
  const roomOwner = roomSession?.me.role === "owner"
  const { data: roomShare } = useCloudQuery(() => getCommunity().getShareSettings(projectId), [projectId], { collections: ["shares"], enabled: Boolean(roomSession && roomOwner) })
  const suggestOnly = projectSettings.suggestOnly
  const suggestionContext = useMemo<SuggestionContext | null>(() => {
    if (!roomSession) return null
    const me = roomSession.me
    const asked = suggestOnly ?? []
    const forced = me.role === "editor" || (me.role !== "owner" && asked.includes(me.id))
    const coWriters =
      me.role === "owner" && roomShare?.share
        ? roomShare.share.grants
            .filter((grant) => grant.role === "co-writer")
            .map((grant) => ({ id: grant.userId, name: roomShare.friends.find((friend) => friend.id === grant.userId)?.displayName ?? "A co-writer", suggestOnly: asked.includes(grant.userId) }))
        : undefined
    return {
      me: { id: me.id, name: me.name, color: me.color },
      canSuggest: true,
      forced,
      canReview: !forced,
      coWriters,
      onSetSuggestOnly:
        me.role === "owner"
          ? (userId: string, value: boolean) =>
              setProjectSettings((current) => {
                const list = current.suggestOnly ?? []
                return { ...current, suggestOnly: value ? Array.from(new Set([...list, userId])) : list.filter((id) => id !== userId) }
              })
          : undefined,
    }
  }, [roomSession, suggestOnly, roomShare])
  // Light, dark, or system belongs to the writer's app settings, not to a project. Project files keep
  // the value they already have (older versions read it), so changing the mode never touches a project.
  const projectMode = normalizeTheme(projectSettings.theme)
  const [projectName, setProjectName] = useState("Untitled Project")
  const [fontSize, setFontSize] = useState("16")
  // The words the submission manuscript's first page counts, worked out only while Publish mode is open.
  const publishManuscriptWords = useMemo(
    () =>
      viewMode === "publish"
        ? manuscriptWordCount(
            submissionSegments(extractCurrentProject(currentProject, projectName, treeData, documents, projectMode, fontSize, projectSettings, entities, collections)),
          )
        : 0,
    [viewMode, currentProject, projectName, treeData, documents, projectMode, fontSize, projectSettings, entities, collections],
  )
  const [typewriterScrolling, setTypewriterScrolling] = useState(false)
  const [showPageLines, setShowPageLines] = useState(true)
  const [pageView, setPageView] = useState(false)
  const [pagePreview, setPagePreview] = useState<PagePreviewRequest | null>(null)
  const [compileDialogOpen, setCompileDialogOpen] = useState(false)
  const [selectedCompilePresetId, setSelectedCompilePresetId] = useState("")
  const [selectedCompileFormat, setSelectedCompileFormat] = useState<CompileOutputFormat>("docx")
  // PDFs are a US Letter manuscript, or a print-ready book in a trim size (lib/compile-pdf.ts).
  const [pdfTrim, setPdfTrim] = useState<PdfTrimId>("letter")
  // Book design (lib/book-design.ts), for print-ready PDFs and EPUBs.
  const [bookDesignOpen, setBookDesignOpen] = useState(false)
  // Frozen drafts of the whole manuscript, and comparing them.
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [isEditingProjectName, setIsEditingProjectName] = useState(false)
  const [editedProjectName, setEditedProjectName] = useState(projectName)
  const [preferencesLoaded, setPreferencesLoaded] = useState(false)
  const [isProjectBootstrapComplete, setIsProjectBootstrapComplete] = useState(false)
  // Whether the signed-in writer owns this project (projects.get says), for gathering it into a series.
  const [ownsProject, setOwnsProject] = useState(true)
  // The series this book is in, and the story bible it shares with the others (lib/cloud/series.ts). Its
  // sheets show beside the book's own, but are saved apart from the book.
  const seriesBible = useSeriesBible(projectId, isProjectBootstrapComplete)
  const allEntities = useMemo(() => ({ ...seriesBible.entities, ...entities }), [seriesBible.entities, entities])
  const seriesEntityIds = useMemo(() => new Set(Object.keys(seriesBible.entities).filter((id) => !entities[id])), [seriesBible.entities, entities])
  const [startupMessage, setStartupMessage] = useState<string | null>(null)
  // Readable but not changeable right now: an editor whose writing room couldn't be reached
  // (components/collab/room-lock.tsx).
  const [roomLock, setRoomLock] = useState(false)
  const roomLockRef = useRef(false)
  const [startupMessageDismissed, setStartupMessageDismissed] = useState(false)
  const [sessionStartedAt, setSessionStartedAt] = useState<string>(new Date().toISOString())
  const [sessionStartWordCount, setSessionStartWordCount] = useState(0)
  const [quickReferenceNodeId, setQuickReferenceNodeId] = useState<string | null>(null)
  const [readerProject, setReaderProject] = useState<AscriviaProject | null>(null)
  const [splitLayout, setSplitLayout] = useState<EditorSplitLayout | null>(null)
  const [splitDocumentId, setSplitDocumentId] = useState<string | null>(null)
  const [copyholderDocumentId, setCopyholderDocumentId] = useState<string | null>(null)
  const [projectSearchOpen, setProjectSearchOpen] = useState(false)
  const [focusBookmark, setFocusBookmark] = useState<{ documentId: string; bookmarkId: string; nonce: number } | null>(null)
  const bootstrappedProjectRef = useRef(false)
  const previousProjectWordCountRef = useRef(0)
  // Words typed (not pasted or imported) since the project opened, for sprints.
  const [typedThisVisit, setTypedThisVisit] = useState(0)
  // When words were last added, for counting sittings in the writing record.
  const writingActivityRef = useRef<WritingActivity>(EMPTY_ACTIVITY)
  const lastPersistedThemeRef = useRef<AppTheme | null>(null)
  const lastPersistedFontSizeRef = useRef<string | null>(null)
  const lastPersistedTypewriterRef = useRef<boolean | null>(null)
  const saveInProgressRef = useRef(false)
  const pendingAutoSaveRef = useRef(false)
  const pendingManualSaveRef = useRef(false)
  const applyProjectToStateRef = useRef<(project: AscriviaProject, preferredNodeId?: string | null) => void>(() => {})
  // The account's revision of this project; a save based on an older one is refused.
  const projectRevisionRef = useRef(0)
  const handleSaveProjectRef = useRef<(isAutoSave?: boolean) => Promise<{ ok: boolean; error?: string }>>(async () => ({ ok: false }))
  // What the account holds of this project, page by page, at projectRevisionRef. Null when this writer
  // can't know (someone else saved for the room); the next save then sends every page.
  const persistedStateRef = useRef<ProjectState | null>(null)
  // Snapshots taken here that haven't reached the account yet, oldest first. They're kept apart from the
  // project (lib/cloud/project-storage.ts) and sent after the save that brings their pages.
  const [pendingSnapshots, setPendingSnapshots] = useState<PageSnapshot[]>([])
  const pendingSnapshotsRef = useRef<PageSnapshot[]>([])
  // Each page's newest snapshot in the account, by text hash, so a snapshot that would only repeat it isn't taken.
  const snapshotHeadsRef = useRef<Record<string, string>>({})
  // After snapshots couldn't be sent, when to try again.
  const snapshotRetryAtRef = useRef(0)
  const flushingSnapshotsRef = useRef<Promise<boolean> | null>(null)

  const updatePendingSnapshots = useCallback((next: PageSnapshot[]) => {
    pendingSnapshotsRef.current = next
    setPendingSnapshots(next)
  }, [])

  // Each page's newest snapshot by text hash, counting ones still waiting to be sent.
  const currentSnapshotHeads = useCallback((): Record<string, string> => {
    const heads = { ...snapshotHeadsRef.current }
    for (const { documentId, snapshot } of pendingSnapshotsRef.current) heads[documentId] = snapshot.contentHash
    return heads
  }, [])

  // Adds snapshots to those waiting to be sent, leaving out one that only repeats its page's last.
  const queueSnapshots = useCallback(
    (taken: PageSnapshot[]) => {
      if (taken.length === 0) return
      const queue = [...pendingSnapshotsRef.current]
      for (const entry of taken) {
        const last = queue.findLast((item) => item.documentId === entry.documentId)
        if (last?.snapshot.contentHash === entry.snapshot.contentHash) continue
        queue.push(entry)
      }
      updatePendingSnapshots(queue)
    },
    [updatePendingSnapshots],
  )

  // Sends waiting snapshots to the account. One of a page the account doesn't have yet waits for the save
  // that brings the page; one of a page deleted here is dropped. Resolves false if they couldn't be sent.
  const flushSnapshots = useCallback((): Promise<boolean> => {
    if (flushingSnapshotsRef.current) return flushingSnapshotsRef.current
    const run = async () => {
      const pages = documentsRef.current
      let queue = pendingSnapshotsRef.current.filter((entry) => Object.hasOwn(pages, entry.documentId))
      if (queue.length !== pendingSnapshotsRef.current.length) updatePendingSnapshots(queue)
      try {
        while (queue.length > 0) {
          const batch = queue.slice(0, 100)
          const stored = new Set(await getProjectStore().addSnapshots(projectId, batch))
          const sent = batch.filter((entry) => stored.has(entry.snapshot.id))
          for (const { documentId, snapshot } of [...sent].sort((left, right) => left.snapshot.createdAt.localeCompare(right.snapshot.createdAt))) {
            snapshotHeadsRef.current = { ...snapshotHeadsRef.current, [documentId]: snapshot.contentHash }
          }
          const sentIds = new Set(sent.map((entry) => `${entry.documentId}\u0000${entry.snapshot.id}`))
          updatePendingSnapshots(pendingSnapshotsRef.current.filter((entry) => !sentIds.has(`${entry.documentId}\u0000${entry.snapshot.id}`)))
          const waiting = batch.length - sent.length
          queue = queue.slice(batch.length)
          // Pages the account doesn't have yet: their snapshots try again after a while.
          if (waiting > 0 && queue.length === 0) {
            snapshotRetryAtRef.current = Date.now() + 30_000
            return true
          }
        }
        snapshotRetryAtRef.current = 0
        return true
      } catch (error) {
        console.error("Snapshots couldn't reach the account:", error)
        snapshotRetryAtRef.current = Date.now() + 30_000
        return false
      }
    }
    const flushing = run().finally(() => {
      flushingSnapshotsRef.current = null
    })
    flushingSnapshotsRef.current = flushing
    return flushing
  }, [projectId, updatePendingSnapshots])
  const pendingReplacementRef = useRef<(() => Promise<void>) | null>(null)
  const saveWaitersRef = useRef<Array<(result: { ok: boolean; error?: string }) => void>>([])
  const linkPromptParentRef = useRef<string | null>(null)
  const researchParentRef = useRef<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const docxInputRef = useRef<HTMLInputElement>(null)
  const researchInputRef = useRef<HTMLInputElement>(null)

  // Add this useEffect to load preferences
  useEffect(() => {
    let cancelled = false

    const hydratePreferences = async () => {
      try {
        const prefs = await loadPreferences()
        if (cancelled) return

        const preferredTheme = normalizeTheme(prefs.theme)
        setTheme(preferredTheme)
        lastPersistedThemeRef.current = preferredTheme

        const preferredFontSize = normalizeFontSizeValue(prefs.fontSize)
        setFontSize(preferredFontSize)
        lastPersistedFontSizeRef.current = preferredFontSize
        setTypewriterScrolling(prefs.typewriterScrolling === true)
        lastPersistedTypewriterRef.current = prefs.typewriterScrolling === true
        setPaperAppearance(normalizePaperAppearance(prefs.paperAppearance))
        setShowPageLines(prefs.showPageLines !== false)
        setPageView(prefs.pageView === true)
      } catch (error) {
        console.error("Failed to load preferences:", error)
      } finally {
        if (!cancelled) {
          setPreferencesLoaded(true)
        }
      }
    }

    hydratePreferences()

    return () => {
      cancelled = true
    }
  }, [setTheme])

  useEffect(() => {
    if (!preferencesLoaded || !theme) return

    const normalized = normalizeTheme(theme)
    if (lastPersistedThemeRef.current === normalized) return

    updatePreference("theme", normalized).catch((error) => {
      console.error("Failed to persist theme preference:", error)
    })

    lastPersistedThemeRef.current = normalized
  }, [preferencesLoaded, theme])

  useEffect(() => {
    if (!preferencesLoaded) return

    const normalized = normalizeFontSizeValue(fontSize)
    if (fontSize !== normalized) {
      setFontSize(normalized)
      return
    }

    if (lastPersistedFontSizeRef.current === normalized) return

    updatePreference("fontSize", normalized).catch((error) => {
      console.error("Failed to persist font size preference:", error)
    })

    lastPersistedFontSizeRef.current = normalized
  }, [preferencesLoaded, fontSize])

  const handleTypewriterScrollingChange = (enabled: boolean) => {
    setTypewriterScrolling(enabled)
  }

  useEffect(() => {
    if (!preferencesLoaded) return
    if (lastPersistedTypewriterRef.current === typewriterScrolling) return
    updatePreference("typewriterScrolling", typewriterScrolling).catch((error) => {
      console.error("Failed to persist typewriter scrolling preference:", error)
    })
    lastPersistedTypewriterRef.current = typewriterScrolling
  }, [preferencesLoaded, typewriterScrolling])

  useEffect(() => {
    if (startupMessage) {
      setStartupMessageDismissed(false)
    }
  }, [startupMessage])

  useEffect(() => {
    if (projectSettings.compilePresets.length === 0) return

    const isSelectedValid = projectSettings.compilePresets.some((preset) => preset.id === selectedCompilePresetId)
    if (!isSelectedValid) {
      const fallbackId = projectSettings.defaultCompilePresetId || projectSettings.compilePresets[0].id
      setSelectedCompilePresetId(fallbackId)
      const fallbackPreset = projectSettings.compilePresets.find((preset) => preset.id === fallbackId)
      if (fallbackPreset?.outputFormat) {
        setSelectedCompileFormat(fallbackPreset.outputFormat)
      }
    }
  }, [projectSettings.compilePresets, projectSettings.defaultCompilePresetId, selectedCompilePresetId])

  const { pagination, failed: paginationFailed } = useManuscriptPagination({
    enabled: isProjectBootstrapComplete,
    projectKey: currentProject?.metadata.createdAt ?? null,
    projectName,
    treeData,
    documents,
    settings: projectSettings,
    selectedPresetId: selectedCompilePresetId || null,
  })

  const handleShowPageLinesChange = useCallback((show: boolean) => {
    setShowPageLines(show)
    updatePreference("showPageLines", show).catch((error) => {
      console.error("Failed to persist page lines preference:", error)
    })
  }, [])

  const handlePageViewChange = useCallback((on: boolean) => {
    setPageView(on)
    updatePreference("pageView", on).catch((error) => {
      console.error("Failed to persist the Page view preference:", error)
    })
  }, [])

  // Lays the compile out as PDF pages from the project as it stands right now.
  const openPagePreview = (target: { presetId?: string | null; documentId?: string | null; page?: number | null } = {}) => {
    const presetId = target.presetId || resolvePdfPresetId(projectSettings, selectedCompilePresetId)
    const { preset, segments } = buildCompileSegments({ treeStructure: treeData, documents, settings: projectSettings }, presetId)
    setPagePreview({
      presetId: preset.id,
      presetName: preset.name,
      source: { title: projectName, includeSynopsis: preset.includeSynopsis, segments },
      documentId: target.documentId ?? null,
      page: target.page ?? null,
    })
  }
  const openPagePreviewRef = useRef(openPagePreview)
  openPagePreviewRef.current = openPagePreview

  const pageLinesContext = useMemo<PageLinesContextValue>(
    () => ({
      pagination,
      failed: paginationFailed,
      showPageLines,
      onShowPageLinesChange: handleShowPageLinesChange,
      onPreviewPages: (target) => openPagePreviewRef.current(target),
      pageView,
      onPageViewChange: handlePageViewChange,
    }),
    [pagination, paginationFailed, showPageLines, handleShowPageLinesChange, pageView, handlePageViewChange],
  )

  const showNotice = (message: string) => {
    notifySuccess(message)
  }

  const normalizeProjectName = (value: unknown): string => {
    return typeof value === "string" && value.trim() ? value.trim() : "Untitled Project"
  }

  const normalizeFontSizeValue = (value: unknown): string => {
    if (typeof value !== "string") return "16"
    const parsed = Number.parseInt(value, 10)
    if (!Number.isFinite(parsed)) return "16"
    return String(Math.min(36, Math.max(10, parsed)))
  }

  const findPreferredDocumentId = (nodes: TreeNode[]): string | null => {
    let firstDocument: string | null = null

    const walk = (list: TreeNode[]): boolean => {
      for (const node of list) {
        if (node.type === "document") {
          if (!firstDocument) {
            firstDocument = node.id
          }
          if (node.label === "Scene 1") {
            firstDocument = node.id
            return true
          }
        }

        if (node.children?.length && walk(node.children)) {
          return true
        }
      }

      return false
    }

    walk(nodes)
    return firstDocument
  }

  const createDocumentForNode = (node: TreeNode, settings: ProjectSettings): DocumentData => {
    const now = new Date().toISOString()
    const isResearchNode = node.sectionType === "research"
    const template =
      (node.metadataTemplateId
        ? settings.metadataTemplates.find((entry) => entry.id === node.metadataTemplateId) ?? null
        : null) ?? findTemplateForSectionType(settings.metadataTemplates, node.sectionType ?? "scene")
    const metadata = buildMetadataDefaults(settings.metadataFields, template)

    return {
      content: "",
      synopsis: "",
      notes: "",
      wordTarget: settings.targetsSettings.defaultDocumentWordTarget,
      research: isResearchNode
        ? {
            type: "note",
            importedAt: now,
          }
        : undefined,
      comments: [],
      bookmarks: [],
      status: typeof metadata.status === "string" ? metadata.status : "to-do",
      label: typeof metadata.label === "string" ? metadata.label : "none",
      keywords: typeof metadata.keywords === "string" ? metadata.keywords : "",
      metadata,
      wordCount: 0,
      createdAt: now,
      lastModified: now,
    }
  }

  const applyProjectToState = (project: AscriviaProject, preferredNodeId?: string | null) => {
    const normalizedProject = normalizeProject(project)
    const safeName = normalizeProjectName(normalizedProject.metadata?.name)
    // Open the page the writer was last working on, so "Keep writing" lands mid-sentence.
    const selectedId = preferredNodeId ?? whereYouLeftOff(normalizedProject)?.documentId ?? findPreferredDocumentId(normalizedProject.treeStructure)
    const projectWordCount = calculateProjectWordCount(normalizedProject.documents || {})

    setCurrentProject({
      ...normalizedProject,
      metadata: {
        ...normalizedProject.metadata,
        name: safeName,
      },
    })
    setProjectName(safeName)
    setTreeData(normalizedProject.treeStructure)
    setDocuments(normalizedProject.documents || {})
    setEntities(normalizedProject.entities || {})
    setCollections(normalizedProject.collections || [])
    setActiveCollectionId(null)
    setProjectSettings(normalizedProject.settings)
    setNoteGreeting(normalizedProject.settings.nextTimeNotes?.[noteKeyRef.current] ?? null)
    setSelectedNode(selectedId)
    setSelectedEntityId(null)
    setInspectorTab("document")
    setQuickReferenceNodeId(null)
    setSessionStartedAt(new Date().toISOString())
    setSessionStartWordCount(projectWordCount)
    previousProjectWordCountRef.current = projectWordCount
    emitCompanionSignal("projectOpened")
    persistedStateRef.current = projectState(normalizedProject)
    setSaveStatus("saved")
    setSaveError(null)

    const defaultPresetId = normalizedProject.settings.defaultCompilePresetId || normalizedProject.settings.compilePresets[0]?.id || ""
    setSelectedCompilePresetId(defaultPresetId)
    const preset = normalizedProject.settings.compilePresets.find((entry) => entry.id === defaultPresetId)
    setSelectedCompileFormat((preset?.outputFormat as CompileOutputFormat) ?? "docx")

    const normalizedFontSize = normalizeFontSizeValue(normalizedProject.settings.fontSize)
    setFontSize(normalizedFontSize)
    lastPersistedFontSizeRef.current = normalizedFontSize
  }
  applyProjectToStateRef.current = applyProjectToState

  const hasUnsavedChanges = () => {
    if (!currentProject) return false
    const working = extractCurrentProject(
      currentProject,
      projectName,
      treeData,
      documents,
      projectMode,
      fontSize,
      projectSettings,
      entities,
      collections,
    )
    return !sameProjectState(projectState(working), persistedStateRef.current) || pendingSnapshotsRef.current.length > 0
  }

  const requestProjectReplacement = (action: () => Promise<void>) => {
    if (!hasUnsavedChanges()) {
      void action()
      return
    }
    pendingReplacementRef.current = action
    setUnsavedDialogOpen(true)
  }

  // Leaving this project for another one: unsaved changes are saved or discarded first.
  const goToProject = (nextProjectId: string) => {
    requestProjectReplacement(async () => {
      router.push(`/write/${nextProjectId}`)
    })
  }

  // New projects start with "What are you working on?", which lays out a binder to match.
  const handleNewProject = async () => {
    requestProjectReplacement(async () => {
      router.push("/new")
    })
  }

  const handleImportProjectFile = () => {
    fileInputRef.current?.click()
  }

  // Importing a backup adds it to the account as a new project and opens it.
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
    if (!file) return

    try {
      const { record, missing } = await importProjectFile({ projects: getProjectStore(), community: getCommunity() }, file)
      const name = record.project.metadata.name
      showNotice(
        missing.length === 0
          ? `Imported “${name}” into your projects.`
          : `Imported “${name}” into your projects, without ${describeParts(missing)}, which couldn't be added just now.`,
      )
      goToProject(record.id)
    } catch (error) {
      console.error("Failed to import project:", error)
      notifyError(`Could not import that project. ${error instanceof Error ? error.message : "Unknown error"}`)
    }
  }

  // Ensure theme is only accessed client-side to prevent hydration mismatch
  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!preferencesLoaded || bootstrappedProjectRef.current || typeof window === "undefined") return
    bootstrappedProjectRef.current = true

    let cancelled = false

    const bootstrapProject = async () => {
      try {
        const record = await getProjectStore().get(projectId)
        if (cancelled) return
        projectRevisionRef.current = record.revision
        snapshotHeadsRef.current = { ...(record.snapshotHeads ?? {}) }
        setDraftComplete(Boolean(record.draftCompleteAt))
        setCoverMediaId(record.coverMediaId ?? null)
        recordExtrasRef.current = { draftCompleteAt: record.draftCompleteAt ?? null, importedWords: record.importedWords ?? 0 }
        setOwnsProject((record.role ?? "owner") === "owner")

        // Written together: the project opens from its room, where everyone's latest writing is.
        const saved = normalizeProject(record.project)
        const savedState = projectState(saved)
        const unsynced = readUnsyncedCopy(projectId)
        const joined = await joinRoom(projectId, { project: saved, revision: record.revision })
        if (cancelled) return
        // An editor only ever suggests, and suggestions need the room: without one the page stays read-only.
        if (!joined.project && joined.role === "editor") {
          roomLockRef.current = true
          setRoomLock(true)
        }
        if (joined.project) {
          // The room keeps unsaved writing itself, so a copy kept on this device isn't needed, though
          // snapshots taken before it couldn't be sent still go to the account.
          clearUnsyncedCopy(projectId)
          applyProjectToStateRef.current(joined.project)
          queueSnapshots(unsynced?.snapshots ?? [])
          // What the account holds; if the room has more, it's saved shortly.
          persistedStateRef.current = savedState
          if (!sameProjectState(projectState(joined.project), savedState)) setSaveStatus("unsaved")
          setStartupMessage(null)
          return
        }

        // Changes that couldn't reach the account last time were kept on this device.
        if (unsynced && (!sameProjectState(projectState(unsynced.project), savedState) || unsynced.snapshots.length > 0)) {
          applyProjectToStateRef.current(unsynced.project)
          queueSnapshots(unsynced.snapshots)
          persistedStateRef.current = savedState
          setSaveStatus("unsaved")
          setStartupMessage("Recovered changes that hadn't reached your account yet. They'll be saved now.")
          return
        }
        if (unsynced) clearUnsyncedCopy(projectId)

        applyProjectToStateRef.current(record.project)
        setStartupMessage(null)
      } catch (error) {
        console.error("Failed to open project:", error)
        if (cancelled) return
        const missing = error instanceof ProjectStoreError && (error.code === "not-found" || error.code === "forbidden")
        setLoadError(
          missing
            ? "This project isn't in your account. It may belong to another account, or it was deleted."
            : `Could not open this project. ${error instanceof Error ? error.message : "Unknown error"}`,
        )
      } finally {
        if (!cancelled) {
          setIsProjectBootstrapComplete(true)
        }
      }
    }

    bootstrapProject()

    return () => {
      cancelled = true
      bootstrappedProjectRef.current = false
    }
  }, [preferencesLoaded, projectId, joinRoom, queueSnapshots])

  // Autosave follows content changes. currentProject is intentionally excluded so saving does not schedule another save.
  useEffect(() => {
    if (!currentProject || !mounted || !isProjectBootstrapComplete) return

    const working = extractCurrentProject(
      currentProject,
      projectName,
      treeData,
      documents,
      projectMode,
      fontSize,
      projectSettings,
      entities,
      collections,
    )
    const projectChanged = !sameProjectState(projectState(working), persistedStateRef.current)
    const snapshotsWaiting = pendingSnapshots.length > 0
    if (!projectChanged && !snapshotsWaiting) return

    if (projectChanged) setSaveStatus((status) => (status === "failed" ? status : "unsaved"))
    // Writing together, one writer saves for everyone (the owner when they're here), and each writer
    // sends their own snapshots.
    const savesProject = projectChanged && (!roomSession || roomScribe)
    if (!savesProject && !snapshotsWaiting) return
    // Snapshots that couldn't be sent wait a while before the next try, unless there's writing to save.
    const delay = savesProject ? 3000 : Math.max(3000, snapshotRetryAtRef.current - Date.now())
    const timer = window.setTimeout(() => {
      if (savesProject) void handleSaveProjectRef.current(true)
      else void flushSnapshots()
    }, delay)

    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saving replaces currentProject and would schedule another autosave while idle
  }, [treeData, documents, entities, collections, fontSize, projectName, projectSettings, mounted, isProjectBootstrapComplete, roomScribe, pendingSnapshots, flushSnapshots])

  // Writing together: share what changed here, and take in what changed elsewhere.
  useEffect(() => {
    if (!roomSession || !isProjectBootstrapComplete) return
    roomSession.pushLocal({ name: projectName, tree: treeData, documents, entities, collections, settings: projectSettings })
  }, [roomSession, isProjectBootstrapComplete, projectName, treeData, documents, entities, collections, projectSettings])

  useEffect(() => {
    if (!roomSession) return
    return roomSession.onRemoteChange((change) => {
      if (change.name !== undefined) setProjectName(change.name)
      if (change.tree) setTreeData(change.tree)
      if (change.collections) setCollections(change.collections)
      if (change.settings || change.targets || change.words) setProjectSettings((previous) => applyRemoteSettings(previous, change))
      if (change.entities) setEntities((previous) => applyRemoteEntities(previous, change))
      if (change.documents || change.content) setDocuments((previous) => applyRemoteDocuments(previous, change))
    })
  }, [roomSession])

  // Others see which page this writer has open.
  useEffect(() => {
    roomSession?.setPage(selectedNode)
  }, [roomSession, selectedNode])

  // When someone else saves for the room, this writer's screen says so. If this writer takes over
  // saving later, they save once to be sure nothing is missed.
  useEffect(() => {
    if (!roomSession) return
    return roomSession.onSaved((message) => {
      if (roomSession.isScribe()) return
      // This writer can't know which pages that save held, so their own next save sends every page, on
      // top of the revision it made.
      persistedStateRef.current = null
      projectRevisionRef.current = Math.max(projectRevisionRef.current, message.revision)
      setSaveStatus("saved")
      setSaveError(null)
    })
  }, [roomSession])

  useEffect(() => {
    if (!currentProject || !mounted) return

    const snapshotSettings = projectSettings.snapshotSettings
    if (!snapshotSettings.enabled || !snapshotSettings.autoOnInterval) return

    const intervalMs = snapshotSettings.intervalMinutes * 60 * 1000
    const timer = window.setInterval(() => {
      // Writing together, the writer saving for the room keeps the timed snapshots, so there's one set.
      if (roomSession && !roomScribe) return
      const pages = documentsRef.current
      queueSnapshots(takeSnapshots(pages, Object.keys(pages), "interval", currentSnapshotHeads()))
    }, intervalMs)

    return () => {
      window.clearInterval(timer)
    }
  }, [currentProject, mounted, projectSettings.snapshotSettings, roomSession, roomScribe, queueSnapshots, currentSnapshotHeads])

  useEffect(() => {
    if (!currentProject || !mounted) return

    const currentProjectWords = calculateProjectWordCount(documents)
    const previousProjectWords = previousProjectWordCountRef.current
    // Words co-writers added (or cut) arrived from the room; only this writer's own count.
    const delta = currentProjectWords - previousProjectWords - (roomSession?.takeRemoteWords() ?? 0)

    // Words pasted, dropped or restored since the last count; whatever is left is typed.
    const broughtIn = Math.min(Math.max(0, delta), takeWordsBroughtIn())
    if (delta > 0) {
      reportWordsWritten(delta)
      if (delta - broughtIn > 0) setTypedThisVisit((typed) => typed + delta - broughtIn)
      const todayKey = getTodayKey()
      const recorded = addToWritingRecord({}, todayKey, { typed: delta - broughtIn, broughtIn }, writingActivityRef.current, Date.now())
      writingActivityRef.current = recorded.activity
      const addedToday = recorded.record[todayKey]
      // Writing together, each writer's words are kept in the room, so everyone's add up and the
      // room hands back the totals.
      if (roomSession) {
        roomSession.addWords(todayKey, { words: delta, ...addedToday })
        previousProjectWordCountRef.current = currentProjectWords
        return
      }
      setProjectSettings((previousSettings) => {
        const previousToday = previousSettings.targetsSettings.dailyWordHistory[todayKey] ?? 0
        const previousRecord = previousSettings.targetsSettings.writingRecord ?? {}
        const day = previousRecord[todayKey] ?? EMPTY_WRITING_DAY
        return {
          ...previousSettings,
          targetsSettings: {
            ...previousSettings.targetsSettings,
            dailyWordHistory: {
              ...previousSettings.targetsSettings.dailyWordHistory,
              [todayKey]: previousToday + delta,
            },
            writingRecord: {
              ...previousRecord,
              [todayKey]: {
                typed: day.typed + addedToday.typed,
                broughtIn: day.broughtIn + addedToday.broughtIn,
                sessions: day.sessions + addedToday.sessions,
                minutes: day.minutes + addedToday.minutes,
              },
            },
          },
        }
      })
    }

    previousProjectWordCountRef.current = currentProjectWords
  }, [documents, currentProject, mounted, roomSession])

  // Tells the companion when the session passes another hundred words or reaches its goal.
  // Each milestone fires once per session, so deleting and retyping does not repeat it.
  const companionProgressRef = useRef<{ session: string; hundreds: number; goalReached: boolean } | null>(null)
  const sessionWordTarget = projectSettings.targetsSettings.sessionWordTarget
  useEffect(() => {
    if (!currentProject || !mounted) return
    const timer = window.setTimeout(() => {
      const sessionWords = Math.max(0, calculateProjectWordCount(documents) - sessionStartWordCount)
      const hundreds = Math.floor(sessionWords / 100)
      const goalReached = sessionWordTarget > 0 && sessionWords >= sessionWordTarget
      const session = `${currentProject.metadata.createdAt}|${sessionStartedAt}`
      const previous = companionProgressRef.current
      if (!previous || previous.session !== session) {
        companionProgressRef.current = { session, hundreds, goalReached }
        return
      }
      if (goalReached && !previous.goalReached) emitCompanionSignal("goalReached")
      else if (hundreds > previous.hundreds) emitCompanionSignal("wordMilestone")
      previous.hundreds = Math.max(previous.hundreds, hundreds)
      previous.goalReached = previous.goalReached || goalReached
    }, 800)
    return () => window.clearTimeout(timer)
  }, [documents, currentProject, mounted, sessionStartWordCount, sessionStartedAt, sessionWordTarget])

  // Sends the pages that changed since the account's copy, and checks the account wrote exactly what
  // was sent. Every page goes instead when the account is missing one or wrote something else, and,
  // writing together, on top of a save another writer made first. Answers with what the account holds.
  const saveToAccount = async (project: AscriviaProject, state: ProjectState): Promise<{ receipt: SaveReceipt; state: ProjectState }> => {
    const store = getProjectStore()
    const allIds = Object.keys(project.documents)
    const send = async (sending: AscriviaProject, sendingState: ProjectState, documentIds: string[], baseRevision: number) => {
      const documents = Object.fromEntries(documentIds.map((id) => [id, sending.documents[id]]))
      // Writing together, the server tells the room this revision is saved (a browser's word isn't taken).
      const receipt = await store.saveChanges(projectId, { project: { ...sending, documents }, documentIds: allIds }, { baseRevision, fromRoom: Boolean(roomSession) })
      if (receipt.fingerprint !== stateFingerprint(sendingState)) throw new SaveMismatchError(receipt.revision)
      return { receipt, state: sendingState }
    }
    try {
      return await send(project, state, changedDocumentIds(state, persistedStateRef.current), projectRevisionRef.current)
    } catch (error) {
      if (error instanceof ProjectStoreError && error.code === "incomplete") return send(project, state, allIds, projectRevisionRef.current)
      if (error instanceof SaveMismatchError) return send(project, state, allIds, error.revision)
      // Writing together, another writer may have saved first. The room has everyone's writing, so this
      // save goes on top, keeping a new name given on the projects page meanwhile.
      if (!roomSession || !(error instanceof ProjectStoreError) || error.code !== "conflict") throw error
      const latest = await store.get(projectId)
      const lastName = currentProject?.metadata.name
      let onTop = project
      if (latest.project.metadata.name !== lastName && project.metadata.name === lastName) {
        onTop = { ...project, metadata: { ...project.metadata, name: latest.project.metadata.name } }
        setProjectName(latest.project.metadata.name)
      }
      return send(onTop, projectState(onTop), allIds, latest.revision)
    }
  }

  const handleSaveProject = async (isAutoSave = false): Promise<{ ok: boolean; error?: string }> => {
    if (saveInProgressRef.current) {
      if (isAutoSave) pendingAutoSaveRef.current = true
      else pendingManualSaveRef.current = true
      return new Promise((resolve) => {
        saveWaitersRef.current.push(resolve)
      })
    }
    // Nothing an editor types is kept without the room; the banner says why.
    if (roomLockRef.current) {
      const message = `${ROOM_LOCK_COPY.title}. Changes here aren't saved.`
      setSaveStatus("failed")
      setSaveError(message)
      return { ok: false, error: message }
    }

    const updatedProject = extractCurrentProject(
      currentProject,
      projectName,
      treeData,
      documents,
      projectMode,
      fontSize,
      projectSettings,
      entities,
      collections,
    )
    const state = projectState(updatedProject)
    const projectChanged = !sameProjectState(state, persistedStateRef.current)
    if (isAutoSave && !projectChanged && pendingSnapshotsRef.current.length === 0) {
      return { ok: true }
    }

    saveInProgressRef.current = true
    setSaveStatus("saving")
    setSaveError(null)
    let outcome: { ok: boolean; error?: string } = { ok: false, error: "Could not save the project." }

    const fail = (message: string) => {
      setSaveStatus("failed")
      setSaveError(message)
      recordProblem("save-failed", message)
      if (!isAutoSave) notifyError(message)
      outcome = { ok: false, error: message }
      return outcome
    }

    const succeed = (savedProject: boolean) => {
      setSaveStatus("saved")
      setSaveError(null)
      if (!isAutoSave) emitCompanionSignal("saved")
      // Challenge progress counts saved words; recounted every few minutes while writing.
      if (savedProject) void syncChallenges(celebrateBadges)
      outcome = { ok: true }
      return outcome
    }

    try {
      // Pressing Save keeps a snapshot of each page that changed since its last one.
      if (!isAutoSave && projectSettings.snapshotSettings.enabled && projectSettings.snapshotSettings.autoOnManualSave) {
        queueSnapshots(takeSnapshots(documents, Object.keys(documents), "manual-save", currentSnapshotHeads()))
      }
      setCurrentProject(updatedProject)

      try {
        if (projectChanged) {
          const saved = await saveToAccount(updatedProject, state)
          projectRevisionRef.current = saved.receipt.revision
          persistedStateRef.current = saved.state
          roomSession?.reportSaved(saved.receipt.revision)
          clearUnsyncedCopy(projectId)
          celebrateBadges()
        }
        // Snapshots go once their pages are in the account. If they can't, they wait and try again,
        // and the writing is saved either way.
        await flushSnapshots()
        return succeed(projectChanged)
      } catch (error) {
        console.error("Failed to save to the account:", error)
        // Writing together, unsaved writing is kept in the room until someone saves it.
        if (roomSession) {
          const reason = error instanceof Error ? error.message : ""
          return fail(`Couldn't save to the account just now. ${reason} Your writing is kept in the room and will be saved when this works again.`.replace(/\s+/g, " ").trim())
        }
        const kept = writeUnsyncedCopy(projectId, updatedProject, pendingSnapshotsRef.current)
        const reason =
          error instanceof ProjectStoreError ? error.message : `Couldn't save to your account. ${error instanceof Error ? error.message : ""}`.trim()
        if (error instanceof ProjectStoreError && error.message.includes("kept on this device")) return fail(reason)
        return fail(
          kept.ok
            ? `${reason} Your changes are kept on this device; Save again to retry.`
            : `${reason} ${kept.error ?? "Download a backup before you close this tab."}`,
        )
      }
    } catch (error) {
      console.error("Failed to save project:", error)
      return fail(error instanceof Error ? error.message : "Could not save the project.")
    } finally {
      saveInProgressRef.current = false
      const waiters = saveWaitersRef.current
      saveWaitersRef.current = []
      if (pendingManualSaveRef.current || pendingAutoSaveRef.current) {
        const shouldRunManualSave = pendingManualSaveRef.current
        pendingManualSaveRef.current = false
        pendingAutoSaveRef.current = false
        const follow = await handleSaveProjectRef.current(!shouldRunManualSave)
        waiters.forEach((waiter) => waiter(follow))
      } else {
        waiters.forEach((waiter) => waiter(outcome))
      }
    }
  }
  handleSaveProjectRef.current = handleSaveProject

  // A .ascrivia file of the whole project, to keep or to bring into any circle. It doesn't change
  // what's saved in the account.
  const handleDownloadBackup = async () => {
    try {
      const project = extractCurrentProject(
        currentProject,
        projectName,
        treeData,
        documents,
        projectMode,
        fontSize,
        projectSettings,
        entities,
        collections,
      )
      // Every page's snapshots come along, from the account and any not sent yet.
      const missing = await downloadProjectFile(
        { projects: getProjectStore(), community: getCommunity() },
        projectId,
        project,
        { ...recordExtrasRef.current, coverMediaId },
        pendingSnapshotsRef.current,
      )
      showNotice(missing.length === 0 ? "Downloaded a backup (.ascrivia)." : `Downloaded a backup (.ascrivia) without ${describeParts(missing)}, which couldn't be read just now.`)
    } catch (error) {
      console.error("Failed to download a backup:", error)
      notifyError(`Could not download a backup. ${error instanceof Error ? error.message : "Unknown error"}`)
    }
  }

  const handleToggleDraftComplete = async () => {
    const next = !draftComplete
    try {
      await getCommunity().setDraftComplete(projectId, next)
      setDraftComplete(next)
      const extras = recordExtrasRef.current
      extras.draftCompleteAt = next ? (extras.draftCompleteAt ?? new Date().toISOString()) : null
      // The keepsake comes once the moment closes, so Lucy doesn't walk in under it.
      if (next) setTheEnd(true)
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Could not update this draft.")
    }
  }

  const handleSaveProjectName = () => {
    if (editedProjectName.trim()) {
      setProjectName(editedProjectName.trim())

      // Update the current project with the new name
      if (currentProject) {
        const updatedProject = {
          ...currentProject,
          metadata: {
            ...currentProject.metadata,
            name: editedProjectName.trim(),
            lastModified: new Date().toISOString(),
          },
        }
        setCurrentProject(updatedProject)
      }

      setIsEditingProjectName(false)
      setSaveStatus((status) => (status === "failed" ? status : "unsaved"))
    }
  }

  // Handle tree changes from the FileSidebar component
  const collectDocIds = (nodes: TreeNode[], acc: string[] = []) => {
    for (const n of nodes) {
      if (n.type === "document") acc.push(n.id)
      if (n.children?.length) collectDocIds(n.children, acc)
    }
    return acc
  }

  const collectFlowDocuments = (
    nodes: TreeNode[],
    sourceDocuments: Record<string, DocumentData>,
    acc: FlowModeDocument[] = [],
  ): FlowModeDocument[] => {
    for (const node of nodes) {
      if (node.type === "document") {
        const doc = sourceDocuments[node.id]
        acc.push({
          id: node.id,
          title: node.label || "Untitled Document",
          content: doc?.content || "",
        })
      }
      if (node.children?.length) {
        collectFlowDocuments(node.children, sourceDocuments, acc)
      }
    }
    return acc
  }

  const resolveInsertParentId = (nodes: TreeNode[], preferredParentId: string | null): string | null => {
    if (preferredParentId) {
      const candidateParent = findNodeById(nodes, preferredParentId)
      if (candidateParent?.type === "folder") {
        return preferredParentId
      }
    }

    const rootFolder = nodes.find((node) => node.type === "folder" && node.id === "root")
    if (rootFolder) return rootFolder.id

    const firstFolder = nodes.find((node) => node.type === "folder")
    return firstFolder?.id ?? null
  }

  const createResearchDocument = (
    label: string,
    itemType: ResearchItemType,
    options?: {
      sourcePath?: string
      sourceUrl?: string
      sourceName?: string
      indexedText?: string
      initialText?: string
    },
  ): { node: TreeNode; document: DocumentData } => {
    const now = new Date().toISOString()
    const documentId = `research-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const template = findTemplateForSectionType(projectSettings.metadataTemplates, "research")
    const metadata = buildMetadataDefaults(projectSettings.metadataFields, template)
    const noteText = options?.initialText?.trim() || ""
    const indexedText = options?.indexedText || (noteText ? noteText.slice(0, 4000) : undefined)
    const content = noteText ? plainTextToHtml(noteText) : ""
    const wordCount = noteText
      ? noteText
        .split(/\s+/)
        .map((entry) => entry.trim())
        .filter(Boolean).length
      : 0

    return {
      node: {
        id: documentId,
        label,
        type: "document",
        sectionType: "research",
        includeInCompile: false,
        metadataTemplateId: template?.id ?? null,
      },
      document: {
        content,
        synopsis: "",
        notes: "",
        wordTarget: projectSettings.targetsSettings.defaultDocumentWordTarget,
        research: {
          type: itemType,
          sourcePath: options?.sourcePath,
          sourceUrl: options?.sourceUrl,
          sourceName: options?.sourceName,
          indexedText,
          importedAt: now,
        },
        comments: [],
        bookmarks: [],
        status: typeof metadata.status === "string" ? metadata.status : "draft",
        label: typeof metadata.label === "string" ? metadata.label : "reference",
        keywords: typeof metadata.keywords === "string" ? metadata.keywords : "research",
        metadata,
        wordCount,
        createdAt: now,
        lastModified: now,
      },
    }
  }

  const handleCreateResearchItem = (preferredParentId: string | null, itemType: ResearchItemType, sourceUrl?: string) => {
    if (itemType === "link" && sourceUrl === undefined) {
      linkPromptParentRef.current = preferredParentId
      setLinkPromptValue("https://")
      setLinkPromptOpen(true)
      return
    }

    let label = itemType === "link" ? "Research Link" : "Research Note"
    const trimmedUrl = sourceUrl?.trim()
    if (trimmedUrl) {
      try {
        const parsed = new URL(trimmedUrl)
        if (parsed.hostname) label = parsed.hostname.replace(/^www\./, "")
      } catch {
        label = "Research Link"
      }
    }

    const { node, document } = createResearchDocument(label, itemType, {
      sourceUrl: trimmedUrl || undefined,
    })
    setTreeData((prev) => {
      const parentId = resolveInsertParentId(prev, preferredParentId)
      return insertNodeUnderParent(prev, parentId, node)
    })
    setDocuments((prev) => ({
      ...prev,
      [node.id]: document,
    }))
    setSelectedNode(node.id)
    setQuickReferenceNodeId(node.id)
    openReferenceMargin()
  }

  const insertImportedResearch = (
    preferredParentId: string | null,
    nodesToInsert: TreeNode[],
    nextDocuments: Record<string, DocumentData>,
  ) => {
    if (nodesToInsert.length === 0) return
    setTreeData((prev) => {
      const parentId = resolveInsertParentId(prev, preferredParentId)
      let updated = prev
      for (const node of nodesToInsert) {
        updated = insertNodeUnderParent(updated, parentId, node)
      }
      return updated
    })
    setDocuments((prev) => ({
      ...prev,
      ...nextDocuments,
    }))
    const firstImportedId = nodesToInsert[0].id
    setSelectedNode(firstImportedId)
    setQuickReferenceNodeId(firstImportedId)
    openReferenceMargin()
    showNotice(nodesToInsert.length === 1 ? "Research file imported." : `${nodesToInsert.length} research files imported.`)
  }

  const handleResearchFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ""
    if (files.length === 0) return

    try {
      const nodesToInsert: TreeNode[] = []
      const nextDocuments: Record<string, DocumentData> = {}
      for (const file of files) {
        const label = stripFileExtension(file.name) || "Research Item"
        const itemType = inferResearchTypeFromPath(file.name)
        let initialText = ""
        if (itemType === "note" || file.type.startsWith("text/") || /\.(txt|md|markdown|csv)$/i.test(file.name)) {
          initialText = (await file.text()).slice(0, 30000)
        }
        const { node, document } = createResearchDocument(label, itemType, {
          sourceName: file.name,
          indexedText: initialText.slice(0, 4000) || file.name,
          initialText: initialText || undefined,
        })
        nodesToInsert.push(node)
        nextDocuments[node.id] = document
      }
      insertImportedResearch(researchParentRef.current, nodesToInsert, nextDocuments)
    } catch (error) {
      console.error("Failed to import research items:", error)
      notifyError(`Could not import research. ${error instanceof Error ? error.message : "Unknown error"}`)
    }
  }

  const handleImportResearchFiles = async (preferredParentId: string | null) => {
    researchParentRef.current = preferredParentId
    researchInputRef.current?.click()
  }

  // The binder as it is now, for the Trash's Undo, which runs after later renders.
  const binderRef = useRef({ treeData, projectSettings, entities, collections })
  binderRef.current = { treeData, projectSettings, entities, collections }

  const handleTreeChange = (updatedTreeData: TreeNode[], settingsOverride?: ProjectSettings) => {
    const latest = binderRef.current
    const normalized = normalizeProject({
      metadata: currentProject?.metadata ?? {
        name: projectName,
        version: "1.2.0",
        createdAt: new Date().toISOString(),
        lastModified: new Date().toISOString(),
      },
      settings: {
        ...(settingsOverride ?? latest.projectSettings),
        theme: projectMode,
        fontSize,
      },
      treeStructure: updatedTreeData,
      documents: documentsRef.current,
      entities: latest.entities,
      collections: latest.collections,
    })

    setTreeData(normalized.treeStructure)
    setDocuments(normalized.documents)
    setCollections(normalized.collections)
    setProjectSettings(normalized.settings)

    const allowed = new Set(collectDocIds(normalized.treeStructure))
    if (selectedNode && !allowed.has(selectedNode)) {
      const firstDoc = collectDocIds(normalized.treeStructure)[0] ?? null
      setSelectedNode(firstDoc)
    }
  }

  // The binder's Trash (lib/binder-trash.ts): deleting moves an item there with its pages and history,
  // for BINDER_TRASH_DAYS, so it can be put back.
  const applyBinderState = (next: BinderState | null) => {
    if (next) handleTreeChange(next.treeStructure, next.settings)
  }
  const handleRestoreFromTrash = (id: string) => {
    const { treeData: tree, projectSettings: settings } = binderRef.current
    applyBinderState(restoreFromTrash({ treeStructure: tree, settings }, id))
  }
  const handleTrashNode = (id: string) => {
    const { treeData: tree, projectSettings: settings } = binderRef.current
    const label = findNodeById(tree, id)?.label ?? "It"
    const next = moveToTrash({ treeStructure: tree, settings }, id)
    if (!next) return
    applyBinderState(next)
    notifyWithUndo(`Moved “${label}” to the Trash, at the bottom of the binder.`, () => handleRestoreFromTrash(id))
  }
  const handleDeleteFromTrash = (id: string) => {
    const { treeData: tree, projectSettings: settings } = binderRef.current
    handleTreeChange(tree, deleteFromTrash(settings, id))
  }
  const handleEmptyTrash = () => {
    const { treeData: tree, projectSettings: settings } = binderRef.current
    handleTreeChange(tree, emptyTrash(settings))
  }

  const updateNodeById = (nodes: TreeNode[], nodeId: string, updater: (node: TreeNode) => TreeNode): TreeNode[] => {
    return nodes.map((node) => {
      if (node.id === nodeId) {
        return updater(node)
      }
      if (node.children?.length) {
        return {
          ...node,
          children: updateNodeById(node.children, nodeId, updater),
        }
      }
      return node
    })
  }

  const handleNodeUpdate = (nodeId: string, patch: Partial<TreeNode>) => {
    setTreeData((prev) => updateNodeById(prev, nodeId, (node) => ({ ...node, ...patch })))
  }

  const handleProjectSettingsUpdate = (nextSettings: ProjectSettings) => {
    const normalized = normalizeProject({
      metadata: currentProject?.metadata ?? {
        name: projectName,
        version: "1.2.0",
        createdAt: new Date().toISOString(),
        lastModified: new Date().toISOString(),
      },
      settings: {
        ...nextSettings,
        theme: projectMode,
        fontSize,
      },
      treeStructure: treeData,
      documents,
      entities,
      collections,
    })

    setProjectSettings(normalized.settings)
    setTreeData(normalized.treeStructure)
    setDocuments(normalized.documents)
    setCollections(normalized.collections)
  }

  const applyDocumentPatch = (documentId: string, data: Partial<DocumentData>) => {
    setDocuments((prev) => {
      const node = findNodeById(treeData, documentId) ?? {
        id: documentId,
        label: "Untitled Document",
        type: "document" as const,
        sectionType: "scene" as const,
        includeInCompile: true,
        metadataTemplateId: null,
      }

      const existing = prev[documentId] ?? createDocumentForNode(node, projectSettings)
      const nextMetadata = {
        ...existing.metadata,
        ...(data.metadata || {}),
      }

      if (typeof data.status === "string") nextMetadata.status = data.status
      if (typeof data.label === "string") nextMetadata.label = data.label
      if (typeof data.keywords === "string") nextMetadata.keywords = data.keywords

      const nextDoc: DocumentData = {
        ...existing,
        ...data,
        metadata: nextMetadata,
        status: typeof nextMetadata.status === "string" ? nextMetadata.status : existing.status,
        label: typeof nextMetadata.label === "string" ? nextMetadata.label : existing.label,
        keywords: typeof nextMetadata.keywords === "string" ? nextMetadata.keywords : existing.keywords,
        lastModified: new Date().toISOString(),
      }

      return {
        ...prev,
        [documentId]: nextDoc,
      }
    })
  }

  const handleEditorContentChange = (documentId: string, content: string, change?: { fromOthers: boolean }) => {
    // Writing together: two editors on one page report a change once, and words that came from
    // co-writers are set aside so they aren't counted as this writer's.
    if (roomSession && !roomSession.editorContent(documentId, content, change?.fromOthers ?? false)) return
    const wordCount = content
      .replace(/<[^>]*>/g, " ")
      .split(/\s+/)
      .filter(Boolean).length

    setDocuments((prev) => {
      if (!prev[documentId]) {
        const node = findNodeById(treeData, documentId)
        const defaults = node
          ? createDocumentForNode(node, projectSettings)
          : createDocumentForNode(
              {
                id: documentId,
                label: "Untitled Document",
                type: "document",
                sectionType: "scene",
                includeInCompile: true,
                metadataTemplateId: null,
              },
              projectSettings,
            )
        return {
          ...prev,
          [documentId]: {
            ...defaults,
            content,
            wordCount,
            lastModified: new Date().toISOString(),
          },
        }
      }

      if (prev[documentId].content !== content) {
        return {
          ...prev,
          [documentId]: {
            ...prev[documentId],
            content,
            wordCount,
            lastModified: new Date().toISOString(),
          },
        }
      }

      return prev
    })
  }

  const handleResearchItemUpdate = (documentId: string, patch: Partial<ResearchItem>) => {
    setDocuments((prev) => {
      const existingDocument = prev[documentId]
      if (!existingDocument) return prev

      const existingResearch = existingDocument.research ?? { type: "note" as const }
      const nextResearch: ResearchItem = {
        ...existingResearch,
        ...patch,
      }

      return {
        ...prev,
        [documentId]: {
          ...existingDocument,
          research: nextResearch,
          lastModified: new Date().toISOString(),
        },
      }
    })
  }

  const handleCreateDocumentComment = (documentId: string, draft: EditorCommentDraft) => {
    setDocuments((prev) => {
      const existingDocument = prev[documentId]
      if (!existingDocument) return prev

      const now = new Date().toISOString()
      const existingComments = existingDocument.comments ?? []
      const existingIndex = existingComments.findIndex((comment) => comment.id === draft.id)

      let nextComments: DocumentComment[]
      if (existingIndex >= 0) {
        nextComments = existingComments.map((comment) =>
          comment.id === draft.id
            ? {
                ...comment,
                text: draft.text,
                quote: draft.quote,
                updatedAt: now,
              }
            : comment,
        )
      } else {
        nextComments = [
          ...existingComments,
          {
            id: draft.id,
            text: draft.text,
            quote: draft.quote,
            resolved: false,
            createdAt: now,
            updatedAt: now,
          },
        ]
      }

      return {
        ...prev,
        [documentId]: {
          ...existingDocument,
          comments: nextComments,
          lastModified: now,
        },
      }
    })
  }

  const handleCreateDocumentBookmark = (documentId: string, bookmark: DocumentBookmark) => {
    setDocuments((prev) => {
      const existingDocument = prev[documentId]
      if (!existingDocument) return prev
      const existing = existingDocument.bookmarks ?? []
      if (existing.some((entry) => entry.id === bookmark.id)) return prev
      return {
        ...prev,
        [documentId]: {
          ...existingDocument,
          bookmarks: [...existing, bookmark],
          lastModified: new Date().toISOString(),
        },
      }
    })
  }

  const handleJumpToBookmark = (bookmarkId: string) => {
    if (!selectedNode) return
    setFocusBookmark({ documentId: selectedNode, bookmarkId, nonce: Date.now() })
    if (isCompact) setMobilePane(null)
  }

  const handleTargetsSettingsChange = (patch: Partial<TargetsSettings>) => {
    setProjectSettings((previousSettings) => ({
      ...previousSettings,
      targetsSettings: {
        ...previousSettings.targetsSettings,
        ...patch,
        sessionWordTarget: clampNumber(
          patch.sessionWordTarget ?? previousSettings.targetsSettings.sessionWordTarget,
          100,
          500000,
        ),
        projectWordTarget: clampNumber(
          patch.projectWordTarget ?? previousSettings.targetsSettings.projectWordTarget,
          1000,
          2000000,
        ),
        defaultDocumentWordTarget: clampNumber(
          patch.defaultDocumentWordTarget ?? previousSettings.targetsSettings.defaultDocumentWordTarget,
          100,
          500000,
        ),
        dailyWordHistory: patch.dailyWordHistory ?? previousSettings.targetsSettings.dailyWordHistory,
      },
    }))
  }

  const handleDocumentWordTargetChange = (documentId: string, target: number) => {
    const normalizedTarget = clampNumber(target, 100, 500000)
    setDocuments((previousDocuments) => {
      const existing = previousDocuments[documentId]
      if (!existing) return previousDocuments
      if (existing.wordTarget === normalizedTarget) return previousDocuments

      return {
        ...previousDocuments,
        [documentId]: {
          ...existing,
          wordTarget: normalizedTarget,
          lastModified: new Date().toISOString(),
        },
      }
    })
  }

  // The manuscript's pages in binder order: not notes, research or research files.
  const manuscriptPageIds = (): string[] => {
    const ids: string[] = []
    const walk = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        const sectionType = normalizeSectionType(node)
        if (sectionType === "notes" || sectionType === "research") continue
        if (node.type === "document" && documents[node.id] && !documents[node.id].research) ids.push(node.id)
        if (node.children?.length) walk(node.children)
      }
    }
    walk(treeData)
    return ids
  }

  const currentDraftPages = (): CurrentPage[] =>
    manuscriptPageIds().map((id) => ({
      id,
      title: findNodeById(treeData, id)?.label ?? "Untitled",
      html: documents[id]?.content ?? "",
      words: documents[id]?.wordCount ?? 0,
      hash: computeContentHash(documents[id]?.content ?? ""),
    }))

  // Freezing takes a snapshot of every page, all at once, and lists them as the draft. They're sent with
  // the next save, after the draft that keeps them.
  const handleFreezeDraft = (name: string) => {
    const createdAt = new Date().toISOString()
    const ids = manuscriptPageIds()
    const taken: PageSnapshot[] = ids.map((documentId) => ({
      documentId,
      snapshot: createSnapshotRecord(documents[documentId], { note: name, trigger: "draft", createdAt }),
    }))
    const draft: FrozenDraft = {
      id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      createdAt,
      pages: Object.fromEntries(taken.map(({ documentId, snapshot }) => [documentId, { snapshotId: snapshot.id, words: snapshot.wordCount, hash: snapshot.contentHash }])),
      order: ids,
      titles: Object.fromEntries(ids.map((id) => [id, findNodeById(treeData, id)?.label ?? "Untitled"])),
      wordCount: taken.reduce((total, entry) => total + entry.snapshot.wordCount, 0),
    }
    setProjectSettings((current) => ({ ...current, drafts: [...(current.drafts ?? []), draft].slice(-MAX_FROZEN_DRAFTS) }))
    updatePendingSnapshots([...pendingSnapshotsRef.current, ...taken])
    showNotice(`${name} is frozen: ${ids.length} ${ids.length === 1 ? "page" : "pages"}, ${draft.wordCount.toLocaleString()} words.`)
  }

  const handleRenameDraft = (id: string, name: string) =>
    setProjectSettings((current) => ({ ...current, drafts: (current.drafts ?? []).map((draft) => (draft.id === id ? { ...draft, name } : draft)) }))

  const handleDeleteDraft = (id: string) => setProjectSettings((current) => ({ ...current, drafts: (current.drafts ?? []).filter((draft) => draft.id !== id) }))

  const handleResetSessionTargets = () => {
    const currentWords = calculateProjectWordCount(documents)
    setSessionStartedAt(new Date().toISOString())
    setSessionStartWordCount(currentWords)
  }

  const handleCreateDocumentSnapshot = (documentId: string, note?: string) => {
    if (!projectSettings.snapshotSettings.enabled) return
    queueSnapshots(takeSnapshots(documents, [documentId], "manual", currentSnapshotHeads(), { note, includeEmptyDocuments: true }))
  }

  // `snapshot` comes with its text (the History panel reads it from the account first).
  const handleRestoreDocumentSnapshot = (documentId: string, snapshot: DocumentSnapshot) => {
    const snapshotSettings = projectSettings.snapshotSettings
    const targetDocument = documents[documentId]
    if (!targetDocument) return
    if (snapshotSettings.enabled && snapshotSettings.autoBeforeRestore) {
      queueSnapshots(
        takeSnapshots(documents, [documentId], "before-restore", currentSnapshotHeads(), {
          note: `Safety snapshot before restore ${new Date().toLocaleString()}`,
          includeEmptyDocuments: true,
        }),
      )
    }

    // Restored words were typed once already; they don't count as typed again.
    noteWordsBroughtIn(Math.max(0, (Number.isFinite(snapshot.wordCount) ? snapshot.wordCount : 0) - (targetDocument.wordCount || 0)))
    setDocuments((prev) => {
      const current = prev[documentId]
      if (!current) return prev
      return {
        ...prev,
        [documentId]: {
          ...current,
          content: snapshot.content,
          wordCount: Number.isFinite(snapshot.wordCount) ? snapshot.wordCount : computeWordCountFromHtml(snapshot.content),
          lastModified: new Date().toISOString(),
        },
      }
    })
  }

  // Research sits in the margin, beside the page.
  const openReferenceMargin = () => {
    setInspectorTab("reference")
    setInspectorOpen(true)
  }

  const openReader = () => {
    setMobilePane(null)
    setReaderProject(
      extractCurrentProject(
        currentProject,
        projectName,
        treeData,
        documents,
        projectMode,
        fontSize,
        projectSettings,
        entities,
        collections,
      ),
    )
  }

  // A format brings the preset made for it, so a PDF gets the PDF preset's chapter pages rather than
  // the Word preset's lines. It never brings in notes or research the current preset leaves out, and a
  // format no preset is made for keeps the current one.
  const chooseCompileFormat = (format: CompileOutputFormat) => {
    setSelectedCompileFormat(format)
    const presets = projectSettings.compilePresets
    const current = presets.find((preset) => preset.id === selectedCompilePresetId)
    if (current?.outputFormat === format) return
    const fits = (preset: CompilePreset) =>
      preset.outputFormat === format &&
      (!preset.includeNotes || Boolean(current?.includeNotes)) &&
      (!preset.includeResearch || Boolean(current?.includeResearch))
    const match =
      presets.find((preset) => preset.id === projectSettings.defaultCompilePresetId && fits(preset)) ?? presets.find(fits)
    if (match) setSelectedCompilePresetId(match.id)
  }

  const openCompileDialog = () => {
    const defaultPresetId = selectedCompilePresetId || projectSettings.defaultCompilePresetId || projectSettings.compilePresets[0]?.id || ""
    setSelectedCompilePresetId(defaultPresetId)
    const matchedPreset = projectSettings.compilePresets.find((entry) => entry.id === defaultPresetId)
    if (matchedPreset?.outputFormat) {
      setSelectedCompileFormat(matchedPreset.outputFormat)
    }
    setCompileDialogOpen(true)
  }

  const handleCorkboardReorder = (parentId: string, activeId: string, overId: string) => {
    if (isCollectionCorkboardParentId(parentId)) {
      const collectionId = parentId.slice(COLLECTION_CORKBOARD_PREFIX.length)
      setCollections((prev) => {
        const current = prev.find((entry) => entry.id === collectionId)
        if (!current || current.kind !== "manual") return prev
        return upsertCollection(prev, reorderCollectionDocuments(current, activeId, overId))
      })
      return
    }
    setTreeData((prev) => reorderSiblingNodes(prev, parentId, activeId, overId))
  }

  const handleCreateCollection = () => {
    const collection = createManualCollection(nextCollectionName(collections))
    setCollections((prev) => upsertCollection(prev, collection))
    setActiveCollectionId(collection.id)
  }

  const handleCreateCollectionFromDocument = (documentId: string) => {
    const collection = createManualCollection(nextCollectionName(collections), [documentId])
    setCollections((prev) => upsertCollection(prev, collection))
    setActiveCollectionId(collection.id)
  }

  const handleAddToCollection = (collectionId: string, documentId: string) => {
    setCollections((prev) => {
      const current = prev.find((entry) => entry.id === collectionId)
      if (!current) return prev
      return upsertCollection(prev, addDocumentToCollection(current, documentId))
    })
  }

  const handleSaveSearchAsCollection = (query: string) => {
    const trimmed = query.trim()
    if (!trimmed) return
    const collection = createSearchCollection("", trimmed)
    setCollections((prev) => upsertCollection(prev, collection))
    setActiveCollectionId(collection.id)
  }

  const handleRenameCollection = (id: string, name: string) => {
    setCollections((prev) => {
      const current = prev.find((entry) => entry.id === id)
      if (!current) return prev
      return upsertCollection(prev, renameCollection(current, name))
    })
  }

  const handleDeleteCollection = (id: string) => {
    setCollections((prev) => prev.filter((entry) => entry.id !== id))
    setActiveCollectionId((current) => (current === id ? null : current))
  }

  const handleRemoveFromCollection = (documentId: string) => {
    if (!activeCollectionId) return
    setCollections((prev) => {
      const current = prev.find((entry) => entry.id === activeCollectionId)
      if (!current) return prev
      return upsertCollection(prev, removeDocumentFromCollection(current, documentId))
    })
  }

  const handleMoveCollectionItem = (activeId: string, overId: string) => {
    if (!activeCollectionId) return
    setCollections((prev) => {
      const current = prev.find((entry) => entry.id === activeCollectionId)
      if (!current) return prev
      return upsertCollection(prev, reorderCollectionDocuments(current, activeId, overId))
    })
  }

  const handleCreateBinderDocument = (parentId: string | null) => {
    const documentId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const node: TreeNode = {
      id: documentId,
      label: "New Scene",
      type: "document",
      sectionType: "scene",
      includeInCompile: true,
      metadataTemplateId: null,
    }
    const document = createDocumentForNode(node, projectSettings)
    setTreeData((prev) => {
      const resolvedParent = parentId && findNodeById(prev, parentId)?.type === "folder"
        ? parentId
        : findPreferredImportParentId(prev, selectedNode)
      return insertNodesUnderParent(prev, resolvedParent, [node])
    })
    setDocuments((prev) => ({
      ...prev,
      [documentId]: document,
    }))
    setSelectedNode(documentId)
  }

  const handleCreateEntity = (type: StoryEntityType, name?: string): StoryEntity => {
    const entity = createStoryEntity(type, name || "")
    setEntities((prev) => upsertStoryEntity(prev, entity))
    setSelectedEntityId(entity.id)
    setInspectorTab("bible")
    setInspectorOpen(true)
    if (isCompact) setMobilePane("inspector")
    return entity
  }

  const handleUpdateEntity = (id: string, patch: Partial<StoryEntity>) => {
    if (!entities[id] && seriesBible.entities[id]) {
      seriesBible.update(id, patch)
      return
    }
    setEntities((prev) => {
      const existing = prev[id]
      if (!existing) return prev
      return upsertStoryEntity(prev, { ...existing, ...patch, id })
    })
  }

  const handleDeleteEntity = (id: string) => {
    if (!entities[id] && seriesBible.entities[id]) seriesBible.remove(id)
    else setEntities((prev) => removeStoryEntity(prev, id))
    setSelectedEntityId((current) => (current === id ? null : current))
  }

  // One of the book's own sheets, into the series bible: the same id, so @-tags in the text still reach it.
  const handleMoveEntityToSeries = async (id: string) => {
    const entity = entities[id]
    if (!entity) return
    if (await seriesBible.add(entity)) {
      setEntities((prev) => removeStoryEntity(prev, id))
      notifySuccess(`${entity.name} is in the series bible now, for every book in the series.`)
    }
  }

  const handleEntityClick = (entityId: string) => {
    setSelectedEntityId(entityId)
    setInspectorTab("bible")
    setInspectorOpen(true)
    if (isCompact) setMobilePane("inspector")
  }

  const handleProjectSearchSelect = (hit: ProjectSearchHit) => {
    setProjectSearchOpen(false)

    if (hit.kind === "entity" && hit.entityId) {
      handleEntityClick(hit.entityId)
      return
    }

    if (hit.kind === "collection" && hit.collectionId) {
      setActiveCollectionId(hit.collectionId)
      if (isCompact) setMobilePane("binder")
      return
    }

    if (hit.kind === "folder" && hit.folderId) {
      setActiveCollectionId(null)
      setSelectedNode(hit.folderId)
      setViewMode("outliner")
      if (isCompact) setMobilePane(null)
      return
    }

    if (!hit.documentId) return
    setActiveCollectionId(null)
    setSelectedNode(hit.documentId)
    setViewMode("document")
    setInspectorTab("document")
    const openInspector = hit.field === "comment" || hit.field === "notes" || hit.field === "synopsis"
    if (openInspector) {
      setInspectorOpen(true)
      if (isCompact) setMobilePane("inspector")
      return
    }
    if (isCompact) setMobilePane(null)
  }

  const handleBinderNodeSelect = (id: string) => {
    setSelectedNode(id)
    if (!isCompact) return
    const node = findNodeById(treeData, id)
    if (node?.type === "document") {
      setViewMode("document")
      setMobilePane(null)
    }
  }

  const openMobileBible = () => {
    setInspectorTab("bible")
    setMobilePane("inspector")
  }

  const openMobileInspector = () => {
    setInspectorTab("document")
    setMobilePane("inspector")
  }

  const openSplitEditor = (layout: EditorSplitLayout, documentId?: string) => {
    const nextLayout = toggleSplitLayout(splitLayout, layout)
    if (!nextLayout) {
      setSplitLayout(null)
      setSplitDocumentId(null)
      return
    }

    setSplitLayout(nextLayout)
    setViewMode("document")
    if (isCompact) setMobilePane(null)
    setSplitDocumentId(documentId ?? splitDocumentId ?? pickAlternateDocumentId(treeData, selectedNode))
  }

  const toggleCopyholder = (documentId?: string) => {
    if (copyholderDocumentId && !documentId) {
      setCopyholderDocumentId(null)
      return
    }

    setCopyholderDocumentId(documentId ?? copyholderDocumentId ?? pickAlternateDocumentId(treeData, selectedNode))
    setViewMode("document")
    if (isCompact) setMobilePane(null)
  }

  const handleOpenInSplit = (documentId: string) => {
    setSplitLayout((current) => current ?? (isCompact ? "stacked" : "side-by-side"))
    setSplitDocumentId(documentId)
    setViewMode("document")
    if (isCompact) setMobilePane(null)
  }

  const handlePinCopyholder = (documentId: string) => {
    setCopyholderDocumentId(documentId)
    setViewMode("document")
    if (isCompact) setMobilePane(null)
  }

  const handleSwapSplit = () => {
    if (!selectedNode || !splitDocumentId) return
    const primary = selectedNode
    setSelectedNode(splitDocumentId)
    setSplitDocumentId(primary)
  }

  const buildNodesFromImportSections = (sections: ImportSection[]): { nodes: TreeNode[]; documents: Record<string, DocumentData> } => {
    const importedDocuments: Record<string, DocumentData> = {}
    let sequence = 0
    const nextId = (prefix: string) => {
      sequence += 1
      return `${prefix}-${Date.now()}-${sequence}-${Math.random().toString(36).slice(2, 6)}`
    }

    const walk = (items: ImportSection[]): TreeNode[] => {
      return items.map((section) => {
        if (section.children?.length) {
          return {
            id: nextId("folder"),
            label: section.title,
            type: "folder" as const,
            sectionType: "chapter" as const,
            includeInCompile: true,
            children: walk(section.children),
          }
        }

        const documentId = nextId("doc")
        const node: TreeNode = {
          id: documentId,
          label: section.title,
          type: "document",
          sectionType: "scene",
          includeInCompile: true,
          metadataTemplateId: null,
        }
        const document = createDocumentForNode(node, projectSettings)
        importedDocuments[documentId] = {
          ...document,
          content: section.html || "",
          wordCount: computeWordCountFromHtml(section.html || ""),
        }
        return node
      })
    }

    return { nodes: walk(sections), documents: importedDocuments }
  }

  const handleImportDocxBuffer = async (buffer: ArrayBuffer, fileName: string) => {
    try {
      const imported = await importDocxFromArrayBuffer(buffer, { splitMode: "auto", fileName })
      const { nodes, documents: importedDocuments } = buildNodesFromImportSections(imported.sections)
      if (nodes.length === 0) {
        notifyError("No readable chapters were found in that Word file.")
        return
      }

      noteWordsBroughtIn(Object.values(importedDocuments).reduce((total, document) => total + (document.wordCount || 0), 0))
      const parentId = findPreferredImportParentId(treeData, selectedNode)
      setTreeData((prev) => insertNodesUnderParent(prev, parentId, nodes))
      setDocuments((prev) => ({ ...prev, ...importedDocuments }))

      const firstDocument = nodes.find((node) => node.type === "document") ?? nodes[0]
      if (firstDocument) setSelectedNode(firstDocument.id)
      setViewMode("outliner")
      showNotice("Word document imported.")
    } catch (error) {
      console.error("Failed to import Word document:", error)
      notifyError(`Could not import that Word document. ${error instanceof Error ? error.message : "Unknown error"}`)
    }
  }

  const handleImportDocx = async () => {
    docxInputRef.current?.click()
  }

  const saveCompiledBinary = async (bytes: Uint8Array, fileNameBase: string, extension: string, mimeType: string) => {
    saveAs(new Blob([Uint8Array.from(bytes)], { type: mimeType }), `${fileNameBase}.${extension}`)
    return true
  }

  const handleCompile = async (override?: { presetId: string; format: CompileOutputFormat }) => {
    try {
      const projectForCompile = extractCurrentProject(
        currentProject,
        projectName,
        treeData,
        documents,
        projectMode,
        fontSize,
        projectSettings,
        entities,
        collections,
      )

      const bundle = buildCompileBundle(
        projectForCompile,
        override?.presetId ?? selectedCompilePresetId,
        override?.format ?? selectedCompileFormat,
      )
      const format = bundle.outputFormat
      const extension = format === "markdown" ? "md" : format

      // A book design that's on shapes book-size PDFs and EPUBs.
      const design = projectForCompile.settings.bookDesign?.enabled ? projectForCompile.settings.bookDesign : null
      const author = design?.author.trim() || sessionUser?.displayName?.trim() || ""
      if (format === "docx") {
        saveAs(await buildDocxBlob(bundle), `${bundle.fileNameBase}.docx`)
      } else if (format === "pdf") {
        const pdfBytes = await buildPdfBytes(bundle, { trim: pdfTrim, design, author })
        const saved = await saveCompiledBinary(pdfBytes, bundle.fileNameBase, "pdf", "application/pdf")
        if (!saved) return
      } else if (format === "epub") {
        const epubBytes = await buildEpubBytes(bundle, { design, author })
        const saved = await saveCompiledBinary(epubBytes, bundle.fileNameBase, "epub", "application/epub+zip")
        if (!saved) return
      } else {
        const content = format === "markdown" ? bundle.markdown : format === "html" ? bundle.html : bundle.text
        const mimeType = format === "html" ? "text/html;charset=utf-8" : "text/plain;charset=utf-8"

        const blob = new Blob([content], { type: mimeType })
        saveAs(blob, `${bundle.fileNameBase}.${extension}`)
      }

      setCurrentProject(projectForCompile)
      setProjectSettings(projectForCompile.settings)
      setCompileDialogOpen(false)
      showNotice("Manuscript compiled.")
    } catch (error) {
      console.error("Compile error:", error)
      notifyError(`Could not compile the project. ${error instanceof Error ? error.message : "Unknown error"}`)
    }
  }

  // The manuscript agents and magazines ask for (lib/submission-manuscript.ts), from what's on screen.
  const projectForExport = () =>
    extractCurrentProject(currentProject, projectName, treeData, documents, projectMode, fontSize, projectSettings, entities, collections)

  const handleExportManuscript = async (format: "docx" | "pdf", options: SubmissionExportOptions) => {
    const model = buildManuscriptModel({ title: projectName, segments: submissionSegments(projectForExport()), contact: options.contact, headerTitle: options.headerTitle })
    if (format === "docx") saveAs(await buildSubmissionDocx(model, options.paper), `${manuscriptFileName(model)}.docx`)
    else await saveCompiledBinary(await buildSubmissionPdf(model, options.paper), manuscriptFileName(model), "pdf", "application/pdf")
    showNotice(options.contact.name.trim() || options.contact.email.trim() ? "Manuscript made." : "Manuscript made. Add your name and email for the first page.")
  }

  // One piece of the submission package (a query letter, a synopsis) as a plain Word file.
  const handleExportPiece = async (title: string, text: string) => {
    const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    const html = text
      .split(/\n{2,}/)
      .map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, "<br>")}</p>`)
      .join("")
    saveAs(await buildDocxBlob({ title, html }), `${title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "Submission"}.docx`)
  }

  // Saves what's unsaved when the editor closes (another page, another project), and warns
  // before the tab closes with changes that haven't reached the account yet.
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges)
  hasUnsavedChangesRef.current = hasUnsavedChanges
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChangesRef.current()) return
      void handleSaveProjectRef.current(true)
      event.preventDefault()
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload)
      if (hasUnsavedChangesRef.current()) void handleSaveProjectRef.current(true)
    }
  }, [])

  // Saves before leaving the editor through the account menu.
  const saveBeforeLeaving = async (): Promise<boolean> => {
    if (!hasUnsavedChanges()) return true
    const result = await handleSaveProject(false)
    // Writing together, unsaved writing waits in the room for the next save, so leaving is safe.
    return result.ok || Boolean(roomSession)
  }

  // Writing together: open the page a co-writer is on and bring their caret into view.
  const findWriter = (peer: Peer) => {
    if (peer.page && findNodeById(treeData, peer.page)) {
      setViewMode("document")
      setSelectedNode(peer.page)
    }
    window.setTimeout(() => window.dispatchEvent(new CustomEvent(LOCATE_EVENT, { detail: { userId: peer.user.id } })), 120)
  }

  // Sharing can start or end writing together; the project reopens the right way when it does.
  const handleShared = async () => {
    celebrateBadges()
    try {
      const access = await getCollab().openRoom(projectId)
      if (access.together === Boolean(roomSession)) return
      await handleSaveProjectRef.current(true)
      notifyInfo(access.together ? "Opening the writing room…" : "Back to writing on your own…")
      window.location.reload()
    } catch (error) {
      console.error("Couldn't check whether this project is written together:", error)
    }
  }

  // Only the owner shares, publishes, or calls the draft complete.
  const ownerOnly = (action: () => void) => () => {
    if (coWriting) notifyInfo(`Only ${writingRoom?.owner.name ?? "the owner"} can do that for this project.`)
    else action()
  }

  // Leaves the editor for another page, saving first, like leaving through the account menu.
  const leaveTo = async (href: string) => {
    if (!(await saveBeforeLeaving())) {
      notifyError("Your latest changes aren't saved yet, so you're staying here. Try Save first.")
      return
    }
    router.push(href)
  }

  useEffect(() => {
    if (viewMode !== "document") return
    if (!selectedNode) return
    const selectedTreeNode = findNodeById(treeData, selectedNode)
    if (!selectedTreeNode || selectedTreeNode.type !== "document") return
    const selectedDocument = documents[selectedNode]
    if (selectedTreeNode.sectionType === "research" || selectedDocument?.research) {
      setQuickReferenceNodeId(selectedNode)
      setInspectorTab("reference")
      setInspectorOpen(true)
    }
  }, [selectedNode, treeData, documents, viewMode])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === ",") {
        event.preventDefault()
        setSettingsOpen(true)
        return
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setCommandOpen((prev) => !prev)
        return
      }
      if (!isProjectSearchShortcut(event)) return
      event.preventDefault()
      event.stopPropagation()
      setProjectSearchQuery("")
      setProjectSearchOpen(true)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  // Esc leaves focus, unless a dialog or menu is using it.
  useEffect(() => {
    if (!focusMode) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (document.querySelector("[role=dialog], [role=menu], [role=listbox]")) return
      setFocusMode(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [focusMode])

  // "Start a writing sprint" on the desk links here with ?sprint=1. Open the picker, then tidy the address.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get("sprint") !== "1") return
    setSprintSignal((value) => value + 1)
    params.delete("sprint")
    const rest = params.toString()
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`)
  }, [])

  const activeCollection = useMemo(
    () => collections.find((entry) => entry.id === activeCollectionId) ?? null,
    [collections, activeCollectionId],
  )
  const collectionItems = useMemo(() => {
    if (!activeCollection) return []
    return resolveCollectionItems(activeCollection, treeData, documents)
  }, [activeCollection, treeData, documents])
  const corkboardTree = useMemo(() => {
    if (!activeCollection) return treeData
    return buildCollectionCorkboardTree(activeCollection, collectionItems, treeData)
  }, [activeCollection, collectionItems, treeData])

  const confirmDiscardReplacement = () => {
    const action = pendingReplacementRef.current
    pendingReplacementRef.current = null
    setUnsavedDialogOpen(false)
    void action?.()
  }

  const confirmSaveReplacement = async () => {
    const result = await handleSaveProject(false)
    if (!result.ok) return
    const action = pendingReplacementRef.current
    pendingReplacementRef.current = null
    setUnsavedDialogOpen(false)
    await action?.()
  }

  const confirmResearchLink = () => {
    const parentId = linkPromptParentRef.current
    const url = linkPromptValue.trim()
    setLinkPromptOpen(false)
    handleCreateResearchItem(parentId, "link", url)
  }

  // What a problem report sent from here says about the editor: titles and counts, never the writing.
  // Above the loading and error screens, so a report about a project that won't open still says which.
  const reportedNode = selectedNode ? findNodeById(treeData, selectedNode) : null
  useReportContext("writing", {
    projectId,
    project: projectName,
    opening: !preferencesLoaded || !isProjectBootstrapComplete || !currentProject,
    loadError,
    view: viewMode,
    reviewing,
    document: reportedNode?.type === "document" ? reportedNode.label : null,
    documentId: selectedNode,
    documentWords: selectedNode ? (documents[selectedNode]?.wordCount ?? null) : null,
    documents: Object.keys(documents).length,
    saveStatus,
    saveError,
    focusMode,
    inspector: inspectorOpen ? inspectorTab : "closed",
    splitLayout,
    writingRoom: writingRoom ? { role: writingRoom.role, status: roomStatus, othersHere: roomPeers.length } : null,
  })

  if (loadError) {
    return (
      <div className="app-shell app-workspace flex items-center justify-center p-4">
        <GlassPanel className="w-full max-w-md space-y-4 rounded-2xl p-6 text-center">
          <h1 className="text-lg font-semibold">Can't open this project</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{loadError}</p>
          <Button asChild>
            <Link href="/projects">Go to your projects</Link>
          </Button>
        </GlassPanel>
      </div>
    )
  }

  if (!preferencesLoaded || !isProjectBootstrapComplete || !currentProject || isCompact === undefined) {
    if (writingRoom && !isProjectBootstrapComplete) return <JoiningRoom status={roomStatus} detail={roomStatusDetail} />
    return <div className="app-shell app-workspace" />
  }

  const commandShortcutLabel = getPlatform() === "macos" ? "⌘K" : "Ctrl+K"
  const selectedTreeNode = selectedNode ? findNodeById(treeData, selectedNode) : null
  const isDocumentSelected = selectedTreeNode?.type === "document"
  const inspectorVisible = !isCompact && !focusMode && inspectorOpen
  const flowDocuments = collectFlowDocuments(treeData, documents)
  const quickReferenceParentId = selectedTreeNode?.type === "folder" ? selectedTreeNode.id : null

  const quickReferenceBody = (
    <QuickReferencePane
      treeData={treeData}
      documents={documents}
      selectedReferenceId={quickReferenceNodeId}
      onSelectReference={setQuickReferenceNodeId}
      onCreateResearchNote={() => handleCreateResearchItem(quickReferenceParentId, "note")}
      onCreateResearchLink={() => handleCreateResearchItem(quickReferenceParentId, "link")}
      onImportResearchFiles={() => void handleImportResearchFiles(quickReferenceParentId)}
      onUpdateResearchItem={handleResearchItemUpdate}
    />
  )

  // The margin beside the page: the scene's card and notes, readers, the story bible and research.
  const inspectorBody = (
    <Inspector
      projectId={projectId}
      pendingSnapshots={pendingSnapshots}
      selectedNode={selectedNode || ""}
      selectedTreeNode={selectedTreeNode}
      documents={documents}
      snapshotSettings={projectSettings.snapshotSettings}
      metadataFields={projectSettings.metadataFields}
      metadataTemplates={projectSettings.metadataTemplates}
      onDocumentUpdate={applyDocumentPatch}
      onNodeUpdate={handleNodeUpdate}
      onCreateSnapshot={handleCreateDocumentSnapshot}
      onRestoreSnapshot={handleRestoreDocumentSnapshot}
      onOpenDrafts={() => setDraftsOpen(true)}
      onJumpToBookmark={handleJumpToBookmark}
      inspectorTab={inspectorTab}
      onInspectorTabChange={setInspectorTab}
      readersPanel={<ReaderCommentsPanel projectId={projectId} onShare={() => setShareDialogOpen(true)} />}
      readersBadge={openReaderNotes || undefined}
      referencePanel={isCompact ? undefined : quickReferenceBody}
      onClose={isCompact ? undefined : () => setInspectorOpen(false)}
      entities={allEntities}
      selectedEntityId={selectedEntityId}
      onSelectEntity={setSelectedEntityId}
      onCreateEntity={handleCreateEntity}
      onUpdateEntity={handleUpdateEntity}
      onDeleteEntity={handleDeleteEntity}
      seriesEntityIds={seriesEntityIds}
      seriesReadOnly={!seriesBible.canEdit}
      onMoveEntityToSeries={seriesBible.series && seriesBible.canEdit ? (id) => void handleMoveEntityToSeries(id) : undefined}
      bibleHeader={
        <SeriesPanel
          projectId={projectId}
          projectName={projectName}
          series={seriesBible.series}
          isOwner={ownsProject}
          onChanged={seriesBible.reload}
        />
      }
    />
  )

  // Sidebar content
  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden pane-surface">
      <CollectionTabs
        collections={collections}
        activeCollectionId={activeCollectionId}
        onSelectBinder={() => setActiveCollectionId(null)}
        onSelectCollection={setActiveCollectionId}
        onCreateCollection={handleCreateCollection}
        onRenameCollection={handleRenameCollection}
        onDeleteCollection={handleDeleteCollection}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeCollection ? (
          <CollectionList
            collection={activeCollection}
            items={collectionItems}
            availableDocuments={listBinderDocuments(treeData)}
            documents={documents}
            selectedNodeId={selectedNode}
            onSelect={handleBinderNodeSelect}
            onRemove={handleRemoveFromCollection}
            onMove={handleMoveCollectionItem}
            onAdd={(documentId) => handleAddToCollection(activeCollection.id, documentId)}
          />
        ) : (
          <FileSidebar
            initialTree={treeData || []}
            onTreeChange={handleTreeChange}
            selectedNode={selectedNode || ""}
            onNodeSelect={handleBinderNodeSelect}
            documents={documents}
            onCreateResearchItem={handleCreateResearchItem}
            onImportResearchFiles={handleImportResearchFiles}
            onOpenInSplit={handleOpenInSplit}
            onPinCopyholder={handlePinCopyholder}
            collections={collections}
            onAddToCollection={handleAddToCollection}
            onCreateCollectionFromDocument={handleCreateCollectionFromDocument}
            onSaveSearchAsCollection={handleSaveSearchAsCollection}
            presence={binderPresence}
            trash={projectSettings.binderTrash}
            onTrash={handleTrashNode}
            onRestoreFromTrash={handleRestoreFromTrash}
            onDeleteFromTrash={handleDeleteFromTrash}
            onEmptyTrash={handleEmptyTrash}
          />
        )}
      </div>
    </div>
  )

  // Main content - remove the corkboard view
  const editorStageContent = (
      <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        {viewMode === "document" && (
          <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden view-transition entered">
            <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
              {isDocumentSelected || splitDocumentId || copyholderDocumentId ? (
                <EditorWorkspace
                  compact={Boolean(isCompact)}
                  primaryDocumentId={isDocumentSelected ? selectedNode : null}
                  primaryTitle={selectedTreeNode?.label || "Editor"}
                  splitLayout={splitLayout}
                  splitDocumentId={splitDocumentId}
                  copyholderDocumentId={copyholderDocumentId}
                  documents={listBinderDocuments(treeData)}
                  onSplitDocumentChange={setSplitDocumentId}
                  onCopyholderDocumentChange={setCopyholderDocumentId}
                  onCloseSplit={() => {
                    setSplitLayout(null)
                    setSplitDocumentId(null)
                  }}
                  onCloseCopyholder={() => setCopyholderDocumentId(null)}
                  onSwapSplit={handleSwapSplit}
                  renderEditor={(documentId, role) => (
                    <TiptapEditor
                      key={`${role}-${documentId}`}
                      selectedNode={documentId}
                      fillContainer
                      compactMode={role === "copyholder"}
                      fontSize={fontSize}
                      onContentChange={(content, change) => handleEditorContentChange(documentId, content, change)}
                      initialContent={documents[documentId]?.content}
                      collab={editorCollab}
                      suggestions={suggestionContext}
                      onCommentCreate={(draft) => handleCreateDocumentComment(documentId, draft)}
                      onBookmarkCreate={(bookmark) => handleCreateDocumentBookmark(documentId, bookmark)}
                      typewriterScrolling={typewriterScrolling}
                      onTypewriterScrollingChange={handleTypewriterScrollingChange}
                      focusBookmarkId={focusBookmark?.documentId === documentId ? focusBookmark.bookmarkId : null}
                      focusBookmarkNonce={focusBookmark?.documentId === documentId ? focusBookmark.nonce : 0}
                      onBookmarkFocused={() => setFocusBookmark(null)}
                      entities={listStoryEntities(allEntities)}
                      onEntityClick={handleEntityClick}
                      onCreateEntityFromMention={handleCreateEntity}
                      onSaveProject={() => handleSaveProject(false)}
                      paperAppearance={paperAppearance}
                      documentTitle={selectedTreeNode?.type === "document" && selectedNode === documentId ? selectedTreeNode.label : findNodeById(treeData, documentId)?.label || ""}
                      desk={role === "copyholder" ? undefined : <DeskAtmosphere />}
                    />
                  )}
                />
              ) : (
                <div className="flex flex-1 min-h-0 items-center justify-center p-6">
                  <div className="max-w-xl rounded-2xl border border-dashed border-overlay/20 bg-overlay/5 px-8 py-10 text-center shadow-sm">
                    <p className="text-base font-semibold text-foreground">Select a document to start writing.</p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      Folders organize your binder. Choose a paper node or create a new file to edit content.
                    </p>
                  </div>
                </div>
              )}
            </div>

          </div>
        )}
        {viewMode === "flow" && (
          <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden view-transition entered">
            <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
              <FlowMode
                documents={flowDocuments}
                fontSize={fontSize}
                onDocumentChange={(documentId, content) => {
                  const wordCount = content
                    .replace(/<[^>]*>/g, " ")
                    .split(/\s+/)
                    .filter(Boolean).length

                  setDocuments((prev) => {
                    const existingDocument = prev[documentId]
                    if (!existingDocument) return prev
                    if (existingDocument.content === content) return prev
                    return {
                      ...prev,
                      [documentId]: {
                        ...existingDocument,
                        content,
                        wordCount,
                        lastModified: new Date().toISOString(),
                      },
                    }
                  })
                }}
                onCommentCreate={handleCreateDocumentComment}
                onBookmarkCreate={handleCreateDocumentBookmark}
                typewriterScrolling={typewriterScrolling}
                onTypewriterScrollingChange={handleTypewriterScrollingChange}
                entities={listStoryEntities(allEntities)}
                onEntityClick={handleEntityClick}
                onCreateEntityFromMention={handleCreateEntity}
                onSaveProject={() => handleSaveProject(false)}
                paperAppearance={paperAppearance}
              />
            </div>
          </div>
        )}
        {viewMode === "targets" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden view-transition entered">
            <TargetsDashboard
              treeData={treeData}
              documents={documents}
              selectedDocumentId={selectedTreeNode?.type === "document" ? selectedNode : null}
              targetsSettings={projectSettings.targetsSettings}
              sessionStartedAt={sessionStartedAt}
              sessionStartWordCount={sessionStartWordCount}
              onTargetsSettingsChange={handleTargetsSettingsChange}
              onDocumentTargetChange={handleDocumentWordTargetChange}
              onResetSession={handleResetSessionTargets}
            />
          </div>
        )}
        {viewMode === "outliner" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden view-transition entered">
            <Outliner
              treeData={corkboardTree}
              documents={documents}
              selectedNode={selectedNode || ""}
              onNodeSelect={(id) => {
                if (isCollectionCorkboardParentId(id)) return
                setSelectedNode(id)
              }}
              onDocumentUpdate={applyDocumentPatch}
              onReorder={activeCollection?.kind === "search" ? undefined : handleCorkboardReorder}
              onOpenDocument={() => {
                setViewMode("document")
                if (isCompact) setMobilePane(null)
              }}
              onCreateCard={activeCollection ? undefined : handleCreateBinderDocument}
              allowReorder={!activeCollection || activeCollection.kind === "manual"}
              emptyMessage={
                activeCollection
                  ? activeCollection.kind === "search"
                    ? "No documents match this saved search."
                    : "Right-click a binder document and choose Add to Collection."
                  : undefined
              }
              footerHint={
                activeCollection
                  ? activeCollection.kind === "search"
                    ? "This corkboard follows a saved search and cannot be reordered."
                    : "Drag a card title bar, or use the arrows, to change collection order. Binder order is unchanged."
                  : undefined
              }
            />
          </div>
        )}
        {viewMode === "timeline" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden view-transition entered">
            <StoryTimeline
              treeData={treeData}
              documents={documents}
              selectedNode={selectedNode}
              onNodeSelect={setSelectedNode}
              onDocumentUpdate={applyDocumentPatch}
              onOpenDocument={(id) => {
                setSelectedNode(id)
                setViewMode("document")
                if (isCompact) setMobilePane(null)
              }}
            />
          </div>
        )}
        {viewMode === "publish" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden view-transition entered">
            <PublishView
              projectId={projectId}
              projectName={projectName}
              authorName={sessionUser?.displayName ?? ""}
              coverColor={coverColorFor(projectId)}
              coverMediaId={coverMediaId}
              wordCount={calculateProjectWordCount(documents)}
              presets={projectSettings.compilePresets}
              presetId={selectedCompilePresetId}
              format={selectedCompileFormat}
              onPresetChange={(value) => {
                setSelectedCompilePresetId(value)
                const matched = projectSettings.compilePresets.find((preset) => preset.id === value)
                if (matched?.outputFormat) setSelectedCompileFormat(matched.outputFormat)
              }}
              onFormatChange={chooseCompileFormat}
              pdfTrim={pdfTrim}
              onPdfTrimChange={setPdfTrim}
              bookDesign={projectSettings.bookDesign}
              onOpenBookDesign={() => setBookDesignOpen(true)}
              onExport={() => void handleCompile({ presetId: selectedCompilePresetId, format: selectedCompileFormat })}
              onBeforeSend={saveBeforeLeaving}
              onPreviewPages={() =>
                // A designed book previews in the designer, page for page; the manuscript in the page preview.
                pdfTrimOf(pdfTrim).print && projectSettings.bookDesign?.enabled
                  ? setBookDesignOpen(true)
                  : openPagePreview({ presetId: selectedCompilePresetId })
              }
              onEditPresets={() => {
                setSettingsPane("compile")
                setSettingsOpen(true)
              }}
              onOpenLibraryPublish={() => setPublishDialogOpen(true)}
              publishPath={projectSettings.publishPath}
              onPublishPathChange={(next) => {
                setProjectSettings((current) => {
                  const { publishPath: _previous, ...rest } = current
                  return next ? { ...rest, publishPath: next } : rest
                })
                // Publishing it yourself starts from the print-ready PDF.
                if (next === "self") {
                  chooseCompileFormat("pdf")
                  if (!pdfTrimOf(pdfTrim).print) setPdfTrim("6x9")
                }
              }}
              manuscriptWords={publishManuscriptWords}
              submissionPackage={projectSettings.submissionPackage}
              onSubmissionPackageChange={(next) => setProjectSettings((current) => ({ ...current, submissionPackage: next }))}
              onExportManuscript={handleExportManuscript}
              onExportPiece={handleExportPiece}
              onShare={() => setShareDialogOpen(true)}
            />
          </div>
        )}
      </div>
  )

  const editorStage = <PageLinesContext value={pageLinesContext}>{editorStageContent}</PageLinesContext>

  const projectWordCount = calculateProjectWordCount(documents)
  const workspaceMode: WorkspaceMode =
    viewMode === "publish" ? "publish" : viewMode === "outliner" || viewMode === "timeline" || viewMode === "targets" ? "plan" : reviewing ? "review" : "write"
  const goalLeft = Math.max(0, dailyWordGoal - streak.todayWords)
  const documentTitle = selectedTreeNode?.type === "document" ? selectedTreeNode.label : ""

  const switchMode = (next: WorkspaceMode) => {
    setMobilePane(null)
    if (next === "write") {
      setReviewing(false)
      if (viewMode !== "document" && viewMode !== "flow") setViewMode("document")
      if (inspectorTab === "readers") setInspectorTab("document")
    } else if (next === "plan") {
      setReviewing(false)
      setFocusMode(false)
      if (viewMode !== "outliner" && viewMode !== "timeline" && viewMode !== "targets") setViewMode("outliner")
    } else if (next === "review") {
      setReviewing(true)
      setFocusMode(false)
      setViewMode("document")
      setInspectorTab("readers")
      setInspectorOpen(true)
    } else {
      setReviewing(false)
      setFocusMode(false)
      setViewMode("publish")
    }
  }

  const stageBar =
    workspaceMode === "publish" ? null : (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 pb-1 pt-3 text-[13px]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {workspaceMode === "plan" ? (
            <SegmentedSwitch
              label="Plan view"
              value={viewMode === "targets" || viewMode === "timeline" ? viewMode : "outliner"}
              onChange={(value) => setViewMode(value as "outliner" | "timeline" | "targets")}
              options={[
                { value: "outliner", label: "Index cards", icon: LayoutGrid },
                { value: "timeline", label: "Timeline", icon: CalendarClock },
                { value: "targets", label: "Goals", icon: Target },
              ]}
            />
          ) : workspaceMode === "review" ? (
            <span className="text-muted-foreground">Notes from friends reading along sit in the margin, beside the page.</span>
          ) : (
            <>
              <span className="font-semibold">Today</span>
              {dailyWordGoal > 0 ? <GoalBar value={streak.todayWords} goal={dailyWordGoal} className="w-36" /> : null}
              <span className="tabular-nums">
                <strong className="font-semibold">{streak.todayWords.toLocaleString()}</strong>
                {dailyWordGoal > 0 ? ` of ${dailyWordGoal.toLocaleString()} words` : streak.todayWords === 1 ? " word" : " words"}
              </span>
              {dailyWordGoal > 0 ? (
                <span className="text-muted-foreground">{goalLeft > 0 ? `${goalLeft.toLocaleString()} to go` : "Goal met. Lovely."}</span>
              ) : null}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {workspaceMode === "write" && streak.days > 0 ? (
            <span className="hidden items-center gap-2 text-muted-foreground xl:inline-flex">
              <WeekDots week={streak.week} threshold={STREAK_WORDS_PER_DAY} />
              {streak.days === 1 ? "1 day" : `${streak.days} days`} in a row
            </span>
          ) : null}
          {workspaceMode === "write" && !focusMode ? (
            <SegmentedSwitch
              label="Write view"
              value={viewMode === "flow" ? "flow" : "document"}
              onChange={(value) => setViewMode(value as "document" | "flow")}
              options={[
                { value: "document", label: "Page", icon: FileText },
                { value: "flow", label: "Flow", icon: Rows3 },
              ]}
            />
          ) : null}
          {!focusMode ? (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={inspectorOpen}
              aria-label="Margin"
              title="Margin: scene card, readers, story bible and research"
              onClick={() => setInspectorOpen((prev) => !prev)}
              className={cn("h-9 rounded-xl px-3 font-medium text-muted-foreground", inspectorOpen && "bg-overlay/5 text-foreground")}
            >
              <PanelRight />
              <span className="hidden 2xl:inline">Margin</span>
            </Button>
          ) : null}
          {workspaceMode === "write" ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFocusMode((prev) => !prev)}
              aria-pressed={focusMode}
              className="h-9 rounded-xl px-3 font-medium"
            >
              {focusMode ? <Minimize /> : <Maximize />}
              {focusMode ? "Leave focus" : "Focus"}
            </Button>
          ) : null}
        </div>
      </div>
    )

  // ⌘K: every scene by title, and everything the writing room can do, by name.
  const paletteDocuments: PaletteDocument[] = []
  const collectPaletteDocuments = (nodes: TreeNode[], parent: string | null) => {
    for (const node of nodes) {
      if (node.type === "document") paletteDocuments.push({ id: node.id, title: node.label.trim() || "Untitled", context: parent ?? undefined })
      if (node.children) collectPaletteDocuments(node.children, node.label)
    }
  }
  collectPaletteDocuments(treeData, null)
  const inBinder = new Set(collectDocIds(treeData))
  const recentDocumentIds = Object.entries(documents)
    .filter(([id, document]) => !document.research && inBinder.has(id))
    .sort(([, left], [, right]) => (left.lastModified < right.lastModified ? 1 : -1))
    .map(([id]) => id)
    .slice(0, 8)
  const paletteActions: PaletteAction[] = [
    { id: "new-scene", label: "New scene", group: "Do something", icon: FilePlus2, keywords: ["add", "chapter", "document"], run: () => handleCreateBinderDocument(selectedTreeNode?.type === "folder" ? selectedTreeNode.id : null) },
    ...(isDocumentSelected && selectedNode
      ? [{ id: "snapshot", label: "Take a snapshot of this scene", group: "Do something" as const, icon: History, keywords: ["save", "version", "backup"], run: () => handleCreateDocumentSnapshot(selectedNode) }]
      : []),
    { id: "sprint", label: "Start a writing sprint", group: "Do something", icon: Timer, keywords: ["timer"], run: () => setSprintSignal((value) => value + 1) },
    { id: "focus", label: focusMode ? "Leave focus" : "Focus", hint: "Just the page", group: "Do something", icon: Maximize, keywords: ["distraction", "fullscreen"], run: () => { switchMode("write"); setFocusMode((prev) => !prev) } },
    ...(coWriting
      ? []
      : [
          { id: "share", label: "Share with friends", group: "Do something" as const, icon: Send, keywords: ["readers", "beta", "co-writer"], run: () => setShareDialogOpen(true) },
          { id: "publish-library", label: "Publish to the Library", group: "Do something" as const, icon: Globe, run: () => setPublishDialogOpen(true) },
        ]),
    { id: "export", label: "Export a file", hint: "Word, PDF, EPUB and more", group: "Do something", icon: Download, keywords: ["compile", "docx", "pdf", "epub"], run: () => switchMode("publish") },
    { id: "read", label: "Read it like a book", group: "Do something", icon: Book, keywords: ["reader", "preview"], run: openReader },
    { id: "split", label: "Split side by side", group: "Do something", icon: Columns2, run: () => openSplitEditor("side-by-side") },
    { id: "copyholder", label: "Copyholder", hint: "Pin a page beside this one", group: "Do something", icon: Pin, run: () => toggleCopyholder() },
    { id: "character", label: "Add a character", group: "Do something", icon: UserPlus, keywords: ["story bible", "person"], run: () => { setInspectorTab("bible"); setInspectorOpen(true); handleCreateEntity("character") } },
    { id: "backup", label: "Download a backup", hint: "The whole project in a .ascrivia file, for any circle", group: "Do something", icon: Download, run: () => void handleDownloadBackup() },
    { id: "import-docx", label: "Import a Word document", group: "Do something", icon: FileUp, run: () => void handleImportDocx() },
    ...(coWriting
      ? []
      : [{ id: "draft", label: draftComplete ? "Reopen the draft" : "Mark the draft complete", group: "Do something" as const, icon: Flag, run: () => void handleToggleDraftComplete() }]),
    ...WORKSPACE_MODES.map((entry) => ({ id: `mode-${entry.id}`, label: entry.label, hint: entry.hint, group: "Go to" as const, icon: entry.id === "plan" ? LayoutGrid : entry.id === "review" ? MessageSquareText : entry.id === "publish" ? Globe : PenLine, run: () => switchMode(entry.id) })),
    { id: "bible", label: "Story Bible", group: "Go to", icon: BookUser, keywords: ["characters", "places"], run: () => { setInspectorTab("bible"); setInspectorOpen(true) } },
    { id: "research", label: "Research", group: "Go to", icon: Paperclip, keywords: ["reference", "notes", "links"], run: openReferenceMargin },
    { id: "desk", label: "Your desk", group: "Go to", icon: House, keywords: ["home"], run: () => void leaveTo("/home") },
    { id: "projects", label: "Your projects", group: "Go to", icon: FolderOpen, run: () => void leaveTo("/projects") },
    { id: "settings", label: "Settings", group: "Go to", icon: Settings2, keys: getPlatform() === "macos" ? "⌘," : "Ctrl+,", keywords: ["preferences", "theme", "appearance"], run: () => setSettingsOpen(true) },
  ]

  const mainContent = (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-desk">
        {stageBar}
        {editorStage}
      </div>
      <div
        className="min-h-0 border-l border-border bg-background transition-[width,opacity] duration-300 ease-out"
        style={{
          width: inspectorVisible ? `${INSPECTOR_WIDTH_REM}rem` : "0px",
          opacity: inspectorVisible ? 1 : 0,
          overflow: "hidden",
        }}
        aria-hidden={!inspectorVisible}
        {...(inspectorVisible ? {} : { inert: true })}
      >
        {inspectorVisible ? (
          <aside aria-label="Margin" className="h-full min-h-0" style={{ width: `${INSPECTOR_WIDTH_REM}rem` }}>
            {inspectorBody}
          </aside>
        ) : null}
      </div>
    </>
  )

  return (
    <EditorLockContext.Provider value={roomLock}>
    <div className={cn("app-shell flex min-h-0 bg-background", isCompact && "compact-layout")} data-compact-layout={isCompact ? "true" : "false"}>
      {roomLock ? <RoomLockBanner /> : null}
      {/* While writing, the atmosphere is on the editor's desk instead. */}
      {viewMode === "document" ? null : <Atmosphere />}
      {!isCompact && !focusMode ? (
        <AppSpine
          onNavigate={(href) => void leaveTo(href)}
          beforeLeave={saveBeforeLeaving}
          onOpenSettings={() => {
            setSettingsPane("appearance")
            setSettingsOpen(true)
          }}
        />
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <RoomNotice status={roomStatus} detail={roomStatusDetail} />
      {saveStatus === "failed" && saveError ? (
        <div role="alert" className="shrink-0 border-b border-destructive/60 bg-destructive px-4 py-2 text-sm text-destructive-foreground">
          {saveError}
        </div>
      ) : null}
      {isCompact ? (
        <CompactWorkspace
          projectName={projectName}
          documentTitle={selectedTreeNode?.type === "document" ? selectedTreeNode.label : ""}
          saveStatus={saveStatus}
          viewMode={viewMode === "publish" ? "document" : viewMode}
          pane={mobilePane}
          inspectorTab={inspectorTab === "reference" ? "document" : inspectorTab}
          focusMode={focusMode}
          isEditingName={isEditingProjectName}
          editedName={editedProjectName}
          binder={sidebarContent}
          inspector={<div className="h-full min-h-0 overflow-hidden bg-background">{inspectorBody}</div>}
          reference={quickReferenceBody}
          onPaneChange={setMobilePane}
          onViewModeChange={(next) => {
            setReviewing(false)
            setViewMode(next)
          }}
          onEditedNameChange={setEditedProjectName}
          onStartRename={() => {
            setIsEditingProjectName(true)
            setEditedProjectName(projectName)
          }}
          onSaveName={handleSaveProjectName}
          onCancelRename={() => setIsEditingProjectName(false)}
          onSave={() => handleSaveProject(false)}
          onDownloadBackup={() => void handleDownloadBackup()}
          onCompile={openCompileDialog}
          onSettings={() => setSettingsOpen(true)}
          onImportDocx={() => void handleImportDocx()}
          onNewProject={handleNewProject}
          onImportProject={handleImportProjectFile}
          onOpenProjects={() => void leaveTo("/projects")}
          onOpenCommunity={() => void leaveTo("/home")}
          onShare={ownerOnly(() => setShareDialogOpen(true))}
          onPublish={ownerOnly(() => setPublishDialogOpen(true))}
          onCover={ownerOnly(() => setCoverDialogOpen(true))}
          onDrafts={() => setDraftsOpen(true)}
          onNextTimeNote={() => setNextTimeOpen(true)}
          onBookDesign={() => setBookDesignOpen(true)}
          onToggleFocus={() => setFocusMode((prev) => !prev)}
          onOpenBible={openMobileBible}
          onOpenInspector={openMobileInspector}
          onRead={openReader}
          onSearch={() => setCommandOpen(true)}
          onSplitEditor={() => openSplitEditor("stacked")}
          onToggleCopyholder={() => toggleCopyholder()}
          splitActive={Boolean(splitLayout)}
          copyholderActive={Boolean(copyholderDocumentId)}
        >
          {editorStage}
        </CompactWorkspace>
      ) : (
        <>
      <header
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 transition-opacity",
          focusMode ? "bg-desk opacity-60 hover:opacity-100 focus-within:opacity-100" : "border-b border-border bg-background",
        )}
      >
        <div className="flex min-w-0 flex-[1_1_240px] items-center gap-1">
          {focusMode ? (
            <Button variant="ghost" size="sm" className="h-9 rounded-xl px-2.5 font-medium" onClick={() => setFocusMode(false)}>
              <ChevronLeft />
              Leave focus
              <kbd className="rounded-md bg-overlay/10 px-1.5 text-[11px] font-normal">Esc</kbd>
            </Button>
          ) : isEditingProjectName ? (
            <div className="flex min-w-0 items-center gap-1">
              <Input
                aria-label="Project name"
                value={editedProjectName}
                onChange={(e) => setEditedProjectName(e.target.value)}
                className="h-9 w-[min(320px,100%)] font-serif text-lg"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    handleSaveProjectName()
                  } else if (e.key === "Escape") {
                    setIsEditingProjectName(false)
                  }
                }}
              />
              <Button variant="ghost" size="icon" className="h-9 w-9" onClick={handleSaveProjectName} aria-label="Save project name">
                <Check />
              </Button>
              <Button variant="ghost" size="icon" className="h-9 w-9" onClick={() => setIsEditingProjectName(false)} aria-label="Cancel editing project name">
                <X />
              </Button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="group flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-overlay/5"
                onClick={() => {
                  setIsEditingProjectName(true)
                  setEditedProjectName(projectName)
                }}
                title="Rename project"
              >
                <span className="truncate font-serif text-[21px] font-medium leading-tight">{projectName}</span>
                <Pencil className="h-3.5 w-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />
              </button>
              <span className="hidden whitespace-nowrap text-[12.5px] text-muted-foreground 2xl:inline">
                {projectWordCount.toLocaleString()} {projectWordCount === 1 ? "word" : "words"}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className={cn("h-9 w-9", myNextTimeNote ? "text-foreground" : "text-muted-foreground")}
                aria-label={myNextTimeNote ? "Your note for next time" : "Leave a note for next time"}
                title={myNextTimeNote ? `Your note for next time: ${myNextTimeNote.text}` : "Leave a note for next time"}
                onClick={() => setNextTimeOpen(true)}
              >
                <StickyNote />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground" aria-label="Project options" title="Project options">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuItem onClick={handleNewProject}>
                    <FileText className="mr-2 h-4 w-4" />
                    <span>New project</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void leaveTo("/projects")}>
                    <LayoutGrid className="mr-2 h-4 w-4" />
                    <span>Your projects</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => handleSaveProject(false)}>
                    <Save className="mr-2 h-4 w-4" />
                    <span>Save now</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void handleDownloadBackup()}>
                    <Download className="mr-2 h-4 w-4" />
                    <span>Download a backup (.ascrivia)</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleImportProjectFile}>
                    <FolderOpen className="mr-2 h-4 w-4" />
                    <span>Import a backup (.ascrivia)</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void handleImportDocx()}>
                    <FileUp className="mr-2 h-4 w-4" />
                    <span>Import a Word document</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={openReader}>
                    <Book className="mr-2 h-4 w-4" />
                    <span>Read it like a book</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setDraftsOpen(true)}>
                    <Snowflake className="mr-2 h-4 w-4" />
                    <span>Drafts and comparing…</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setBookDesignOpen(true)}>
                    <BookOpenText className="mr-2 h-4 w-4" />
                    <span>Book design…</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openSplitEditor("side-by-side")}>
                    <Columns2 className="mr-2 h-4 w-4" />
                    <span>Split side by side</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openSplitEditor("stacked")}>
                    <Rows2 className="mr-2 h-4 w-4" />
                    <span>Split top and bottom</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => toggleCopyholder()}>
                    <Pin className="mr-2 h-4 w-4" />
                    <span>Copyholder</span>
                  </DropdownMenuItem>
                  {coWriting ? null : (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => setCoverDialogOpen(true)}>
                        <ImagePlus className="mr-2 h-4 w-4" />
                        <span>Book cover…</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => void handleToggleDraftComplete()}>
                        <Flag className="mr-2 h-4 w-4" />
                        <span>{draftComplete ? "Reopen the draft" : "Mark the draft complete"}</span>
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>

        {focusMode ? (
          <div className="hidden min-w-0 truncate font-serif text-[15px] italic text-muted-foreground md:block">{documentTitle}</div>
        ) : (
          <nav aria-label="Workspace mode" className="order-last flex w-full justify-center lg:order-none lg:w-auto">
            <div className="flex rounded-full bg-secondary p-1 shadow-[inset_0_0_0_1px_hsl(var(--border))]">
              {WORKSPACE_MODES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={workspaceMode === entry.id}
                  onClick={() => switchMode(entry.id)}
                  title={entry.hint}
                  className={cn(
                    "inline-flex min-h-9 items-center rounded-full px-[18px] text-[13.5px] transition-[background-color,color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    workspaceMode === entry.id
                      ? "bg-card font-semibold text-foreground shadow-[0_1px_2px_rgb(60_40_20/0.14)]"
                      : "font-medium text-muted-foreground hover:text-foreground",
                  )}
                >
                  {entry.label}
                  {entry.id === "review" && openReaderNotes > 0 ? (
                    <span
                      className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground"
                      aria-label={`${openReaderNotes} open ${openReaderNotes === 1 ? "note" : "notes"}`}
                    >
                      {openReaderNotes}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </nav>
        )}

        <div className="flex flex-[1_1_240px] items-center justify-end gap-1">
          {!focusMode && roomSession ? (
            <WritersHere
              peers={roomPeers}
              status={roomStatus}
              pageTitle={(page) => findNodeById(treeData, page)?.label ?? null}
              onFind={findWriter}
            />
          ) : null}
          {!focusMode ? (
            <button
              type="button"
              onClick={() => handleSaveProject(false)}
              title="Save now"
              className="inline-flex h-9 items-center rounded-full px-2.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-overlay/5 hover:text-foreground"
            >
              <span data-save-status={saveStatus} role={saveStatus === "failed" ? "alert" : "status"} aria-live="polite">
                {saveStatusLabel(saveStatus)}
              </span>
            </button>
          ) : null}
          {!focusMode ? (
            <Button variant="ghost" size="sm" className="h-9 gap-2 rounded-full px-3 font-medium text-muted-foreground" onClick={() => setCommandOpen(true)} aria-label="Search or run a command">
              <Search />
              <span className="hidden xl:inline">Search</span>
              <kbd className="hidden rounded-md bg-overlay/10 px-1.5 text-[11px] font-normal xl:inline">{commandShortcutLabel}</kbd>
            </Button>
          ) : null}
          <SprintTimer
            openSignal={sprintSignal}
            projectId={projectId}
            projectName={projectName}
            typedWords={typedThisVisit}
            groupSprintId={sprintEventId}
            onFinished={celebrateBadges}
            onRunningChange={setSprinting}
          />
          {!focusMode && coWriting ? (
            <span className="ml-1 hidden h-9 items-center whitespace-nowrap rounded-full bg-secondary px-3.5 text-[12.5px] text-muted-foreground xl:inline-flex">
              {writingRoom?.owner.name}&rsquo;s project
            </span>
          ) : !focusMode ? (
            <Button size="sm" className="ml-1 h-9 px-4" onClick={() => setShareDialogOpen(true)}>
              <Send />
              Share
            </Button>
          ) : null}
        </div>
      </header>

      <ResizableSidebar sidebarContent={sidebarContent} isCollapsed={focusMode} defaultWidth={288} minWidth={220} maxWidth={460}>
        {mainContent}
      </ResizableSidebar>
        </>
      )}
      </div>

      {startupMessage && !startupMessageDismissed && (
        <div className="fixed bottom-4 left-4 z-[90] flex w-[min(720px,calc(100vw-2rem))] items-start gap-3 rounded-md border border-warning/60 bg-popover px-4 py-3 text-sm text-popover-foreground shadow-xl compact-toast">
          <p className="flex-1 leading-relaxed">{startupMessage}</p>
          <div className="flex items-center gap-1">
            <Link
              href="/projects"
              className="rounded-md px-2 py-1 text-xs font-medium text-warning-text transition-colors hover:bg-warning/15"
            >
              Your projects
            </Link>
            <button
              type="button"
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-overlay/10 hover:text-foreground"
              onClick={() => setStartupMessageDismissed(true)}
              aria-label="Dismiss startup message"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <Dialog open={compileDialogOpen} onOpenChange={setCompileDialogOpen}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>Compile Project</DialogTitle>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.15em] text-muted-foreground">Preset</p>
              <Select
                value={selectedCompilePresetId}
                onValueChange={(value) => {
                  setSelectedCompilePresetId(value)
                  const matched = projectSettings.compilePresets.find((preset) => preset.id === value)
                  if (matched?.outputFormat) {
                    setSelectedCompileFormat(matched.outputFormat)
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select compile preset" />
                </SelectTrigger>
                <SelectContent>
                  {projectSettings.compilePresets.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {(() => {
                const matched = projectSettings.compilePresets.find((preset) => preset.id === selectedCompilePresetId)
                if (!matched) return null
                return (
                  <p className="text-xs text-muted-foreground">
                    {matched.description ? `${matched.description} ` : ""}
                    <button
                      type="button"
                      className="font-medium text-foreground underline-offset-2 hover:underline"
                      onClick={() => {
                        setCompileDialogOpen(false)
                        setSettingsPane("compile")
                        setSettingsOpen(true)
                      }}
                    >
                      Edit presets and section layouts
                    </button>
                  </p>
                )
              })()}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.15em] text-muted-foreground">Output Format</p>
              <Select value={selectedCompileFormat} onValueChange={(value) => chooseCompileFormat(value as CompileOutputFormat)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select output format" />
                </SelectTrigger>
                <SelectContent>
                  {COMPILE_OUTPUT_FORMATS.map((format) => (
                    <SelectItem key={format} value={format}>
                      {COMPILE_FORMAT_LABELS[format]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {selectedCompileFormat === "pdf" ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.15em] text-muted-foreground">Page size</p>
                <Select value={pdfTrim} onValueChange={(value) => setPdfTrim(value as PdfTrimId)}>
                  <SelectTrigger>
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
                <p className="text-xs text-muted-foreground">
                  Book sizes are laid out for printing: mirrored margins with the wider one at the spine, page numbers, and each chapter on a right-hand page.
                </p>
              </div>
            ) : null}
            {selectedCompileFormat === "pdf" || selectedCompileFormat === "epub" ? (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-secondary/70 px-3 py-2.5">
                <p className="text-xs text-muted-foreground">
                  {projectSettings.bookDesign?.enabled
                    ? selectedCompileFormat === "pdf" && !pdfTrimOf(pdfTrim).print
                      ? "Your book design applies to book sizes and EPUBs; the manuscript stays plain."
                      : "Designed: chapter openings, ornaments and front and back matter from your book design."
                    : "Chapter openings, ornaments, drop caps, a title page and more, from a book design."}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCompileDialogOpen(false)
                    setBookDesignOpen(true)
                  }}
                >
                  Book design
                </Button>
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCompileDialogOpen(false)}>
              Cancel
            </Button>
            {selectedCompileFormat === "pdf" ? (
              <Button
                variant="outline"
                onClick={() => {
                  setCompileDialogOpen(false)
                  openPagePreview({ presetId: selectedCompilePresetId })
                }}
              >
                Preview pages
              </Button>
            ) : null}
            <Button onClick={() => void handleCompile()}>Compile</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProjectSearchDialog
        open={projectSearchOpen}
        initialQuery={projectSearchQuery}
        treeData={treeData}
        documents={documents}
        entities={allEntities}
        collections={collections}
        onOpenChange={setProjectSearchOpen}
        onSelectHit={handleProjectSearchSelect}
        onSaveAsCollection={(query) => {
          handleSaveSearchAsCollection(query)
          setProjectSearchOpen(false)
          if (isCompact) setMobilePane("binder")
        }}
      />

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        documents={paletteDocuments}
        recentDocumentIds={recentDocumentIds}
        actions={paletteActions}
        onOpenDocument={(id) => {
          switchMode(workspaceMode === "plan" || workspaceMode === "publish" ? "write" : workspaceMode)
          handleBinderNodeSelect(id)
        }}
        onSearchText={(query) => {
          setProjectSearchQuery(query)
          setProjectSearchOpen(true)
        }}
      />

      <Companion />
      <DeskLucy sprinting={sprinting} />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        pane={settingsPane}
        onPaneChange={setSettingsPane}
        projectName={projectName}
        projectSettings={projectSettings}
        onProjectSettingsChange={handleProjectSettingsUpdate}
        typewriterScrolling={typewriterScrolling}
        onTypewriterScrollingChange={handleTypewriterScrollingChange}
        paperAppearance={paperAppearance}
        onPaperAppearanceChange={(appearance) => {
          const next = normalizePaperAppearance(appearance)
          setPaperAppearance(next)
          void updatePreference("paperAppearance", next)
        }}
        showPageLines={showPageLines}
        onShowPageLinesChange={handleShowPageLinesChange}
        pageView={pageView}
        onPageViewChange={handlePageViewChange}
        accountProjectId={projectId}
        onOpenProject={(nextProjectId) => {
          setSettingsOpen(false)
          goToProject(nextProjectId)
        }}
        onDownloadBackup={() => void handleDownloadBackup()}
        onOpenAllSettings={() => {
          setSettingsOpen(false)
          void leaveTo(SETTINGS_HREF)
        }}
      />
      <PromptDialog
        open={linkPromptOpen}
        title="Research link"
        description="Add a web address to keep beside the manuscript."
        label="URL"
        value={linkPromptValue}
        placeholder="https://"
        confirmLabel="Add link"
        onValueChange={setLinkPromptValue}
        onConfirm={confirmResearchLink}
        onCancel={() => setLinkPromptOpen(false)}
      />
      <AlertDialog open={unsavedDialogOpen} onOpenChange={setUnsavedDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save this project first?</AlertDialogTitle>
            <AlertDialogDescription>
              This project has changes that are not saved yet. Save them before switching projects, or discard those changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button type="button" variant="outline" onClick={confirmDiscardReplacement}>
              Discard changes
            </Button>
            <Button type="button" onClick={() => void confirmSaveReplacement()}>
              Save
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Hidden file input for importing .ascrivia backups into the account */}
      <input type="file" ref={fileInputRef} className="hidden" accept={PROJECT_FILE_EXTENSION} onChange={handleFileChange} />
      <input
        type="file"
        ref={researchInputRef}
        className="hidden"
        multiple
        accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.bmp,.svg,.avif,.txt,.md,.markdown,.csv,text/plain"
        onChange={(event) => void handleResearchFileChange(event)}
      />
      <input
        type="file"
        ref={docxInputRef}
        className="hidden"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (!file) return
          const buffer = await file.arrayBuffer()
          await handleImportDocxBuffer(buffer, file.name)
        }}
      />
      {readerProject ? <EReader project={readerProject} onClose={() => setReaderProject(null)} /> : null}
      <DraftsDialog
        open={draftsOpen}
        onOpenChange={setDraftsOpen}
        projectId={projectId}
        drafts={projectSettings.drafts ?? []}
        pending={pendingSnapshots}
        getCurrentPages={currentDraftPages}
        onFreeze={handleFreezeDraft}
        onRename={handleRenameDraft}
        onDelete={handleDeleteDraft}
        onRestorePage={(documentId, snapshot) => {
          handleRestoreDocumentSnapshot(documentId, snapshot)
          showNotice("The page is back as the draft had it. A safety snapshot of how it was is in History.")
        }}
      />
      {theEnd ? (
        <TheEndMoment
          projectName={projectName}
          words={projectWordCount}
          startedAt={currentProject?.metadata.createdAt ?? ""}
          onRead={() => {
            setTheEnd(false)
            celebrateBadges()
            openReader()
          }}
          onClose={() => {
            setTheEnd(false)
            celebrateBadges()
          }}
        />
      ) : null}
      <NextTimeNoteDialog open={nextTimeOpen} onOpenChange={setNextTimeOpen} note={myNextTimeNote} onSave={saveNextTimeNote} />
      {noteGreeting && !nextTimeOpen ? (
        <NextTimeNoteCard
          note={noteGreeting}
          onKeep={() => setNoteGreeting(null)}
          onDone={() => {
            setNoteGreeting(null)
            saveNextTimeNote("")
          }}
        />
      ) : null}
      <BookDesignDialog
        open={bookDesignOpen}
        onOpenChange={setBookDesignOpen}
        design={projectSettings.bookDesign}
        onSave={(bookDesign) => {
          setProjectSettings((current) => ({ ...current, bookDesign }))
          showNotice("Book design saved.")
        }}
        getBundle={() => {
          const presetId = selectedCompilePresetId || resolvePdfPresetId(projectSettings, selectedCompilePresetId)
          const { preset, segments } = buildCompileSegments({ treeStructure: treeData, documents, settings: projectSettings }, presetId)
          return { title: projectName, preset, segments }
        }}
        fallbackAuthor={sessionUser?.displayName ?? ""}
        trim={pdfTrim}
        onTrimChange={setPdfTrim}
      />
      <PagePreviewDialog
        request={pagePreview}
        onClose={() => setPagePreview(null)}
        onExport={(request) => handleCompile({ presetId: request.presetId, format: "pdf" })}
      />
      <ShareDialog
        open={shareDialogOpen}
        onOpenChange={setShareDialogOpen}
        projectId={projectId}
        projectName={projectName}
        beforeShare={saveBeforeLeaving}
        onShared={() => void handleShared()}
      />
      <PublishDialog
        writingRecord={publishDialogOpen ? summarizeWritingRecord({ settings: projectSettings }) : null}
        open={publishDialogOpen}
        onOpenChange={setPublishDialogOpen}
        projectId={projectId}
        projectName={projectName}
        coverMediaId={coverMediaId}
        beforePublish={saveBeforeLeaving}
        onPublished={celebrateBadges}
      />
      <ProjectCoverDialog
        open={coverDialogOpen}
        onOpenChange={setCoverDialogOpen}
        project={{ id: projectId, name: projectName, coverMediaId }}
        onChanged={setCoverMediaId}
      />
    </div>
    </EditorLockContext.Provider>
  )
}
