"use client"

import { useState, useEffect, useMemo, type ReactNode } from "react"
import { ChevronDown, Columns2, X } from "lucide-react"
import { GoalBar, StatusRibbon, statusLabel } from "@/components/lamplight"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  SECTION_TYPE_LABELS,
  SECTION_TYPE_VALUES,
  type DocumentComment,
  type DocumentData,
  type DocumentSnapshot,
  type MetadataFieldDefinition,
  type PageSnapshot,
  type MetadataTemplate,
  type MetadataValue,
  type SectionType,
  type SnapshotSettings,
  type StoryEntity,
  type StoryEntityType,
  type TreeNode,
} from "@/lib/project-types"
import { buildInlineDiff, formatSnapshotTrigger, htmlToPlainText } from "@/lib/snapshot-utils"
import { extractCommentAnchorsFromHtml, sortCommentsByCreatedAt } from "@/lib/comment-utils"
import { sortBookmarksByCreatedAt, stripBookmarkFromHtml } from "@/lib/bookmarks"
import { cn } from "@/lib/utils"
import { StoryBiblePane } from "@/components/story-bible-pane"
import { useSnapshotHistory, useSnapshotText } from "@/components/snapshot-history"
import { PageCompareDialog } from "@/components/drafts/page-compare-dialog"

export type InspectorTab = "document" | "bible" | "readers" | "reference"

interface InspectorProps {
  // The account's project, whose pages' snapshots the History section lists.
  projectId: string
  // Snapshots taken here that haven't reached the account yet.
  pendingSnapshots: PageSnapshot[]
  selectedNode: string | null
  selectedTreeNode: TreeNode | null
  documents: Record<string, DocumentData>
  snapshotSettings: SnapshotSettings
  metadataFields: MetadataFieldDefinition[]
  metadataTemplates: MetadataTemplate[]
  onDocumentUpdate?: (id: string, data: Partial<DocumentData>) => void
  onNodeUpdate?: (id: string, patch: Partial<TreeNode>) => void
  onCreateSnapshot?: (id: string, note?: string) => void
  onRestoreSnapshot?: (id: string, snapshot: DocumentSnapshot) => void
  // Drafts of the whole manuscript, from History.
  onOpenDrafts?: () => void
  onJumpToBookmark?: (bookmarkId: string) => void
  inspectorTab?: InspectorTab
  onInspectorTabChange?: (tab: InspectorTab) => void
  // Comments from friends reading a shared manuscript. The tab shows only when this is given.
  readersPanel?: ReactNode
  // How many reader comments are new, shown on the Readers tab.
  readersBadge?: number
  // Research beside the manuscript (the quick reference). The tab shows only when this is given.
  referencePanel?: ReactNode
  onClose?: () => void
  entities?: Record<string, StoryEntity>
  selectedEntityId?: string | null
  onSelectEntity?: (id: string | null) => void
  onCreateEntity?: (type: StoryEntityType) => void
  onUpdateEntity?: (id: string, patch: Partial<StoryEntity>) => void
  onDeleteEntity?: (id: string) => void
  // The book's series and its shared bible (components/series), for the story bible tab.
  bibleHeader?: ReactNode
  seriesEntityIds?: ReadonlySet<string>
  seriesReadOnly?: boolean
  onMoveEntityToSeries?: (id: string) => void
}

const stringifyMetadataValue = (value: MetadataValue): string => {
  if (Array.isArray(value)) return value.join(", ")
  if (value === null || value === undefined) return ""
  return String(value)
}

const parseMetadataValue = (field: MetadataFieldDefinition, value: string): MetadataValue => {
  if (field.type === "number") return Number(value) || 0
  if (field.type === "boolean") return value === "true"
  if (field.type === "multi-select") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
  }
  return value
}

export function Inspector({
  projectId,
  pendingSnapshots,
  selectedNode,
  selectedTreeNode,
  documents,
  snapshotSettings,
  metadataFields,
  metadataTemplates,
  onDocumentUpdate,
  onNodeUpdate,
  onCreateSnapshot,
  onRestoreSnapshot,
  onOpenDrafts,
  onJumpToBookmark,
  inspectorTab = "document",
  onInspectorTabChange,
  entities = {},
  selectedEntityId = null,
  onSelectEntity,
  onCreateEntity,
  onUpdateEntity,
  onDeleteEntity,
  bibleHeader,
  seriesEntityIds,
  seriesReadOnly,
  onMoveEntityToSeries,
  readersPanel,
  readersBadge,
  referencePanel,
  onClose,
}: InspectorProps) {
  const [notes, setNotes] = useState("")
  const [synopsis, setSynopsis] = useState("")
  const [metadata, setMetadata] = useState<Record<string, MetadataValue>>({})
  const [snapshotNote, setSnapshotNote] = useState("")
  const [compareOpen, setCompareOpen] = useState(false)
  const [selectedSnapshotId, setSelectedSnapshotId] = useState("")

  useEffect(() => {
    if (selectedNode && documents[selectedNode]) {
      const doc = documents[selectedNode]
      setNotes(doc.notes || "")
      setSynopsis(doc.synopsis || "")
      setMetadata(doc.metadata || {})
      setSnapshotNote("")
    } else {
      setNotes("")
      setSynopsis("")
      setMetadata({})
      setSnapshotNote("")
    }
  }, [selectedNode, documents])

  // Another page shows its newest snapshot first.
  useEffect(() => {
    setSelectedSnapshotId("")
  }, [selectedNode])

  const handleDocUpdate = (patch: Partial<DocumentData>) => {
    if (!selectedNode || !onDocumentUpdate || selectedTreeNode?.type !== "document") return
    onDocumentUpdate(selectedNode, patch)
  }

  const handleCoreTextUpdate = (field: "notes" | "synopsis", value: string) => {
    if (field === "notes") setNotes(value)
    if (field === "synopsis") setSynopsis(value)
    handleDocUpdate({ [field]: value })
  }

  const handleMetadataUpdate = (field: MetadataFieldDefinition, rawValue: string) => {
    const parsedValue = parseMetadataValue(field, rawValue)
    const nextMetadata = {
      ...metadata,
      [field.id]: parsedValue,
    }
    setMetadata(nextMetadata)

    const legacyPatch: Partial<DocumentData> = {
      metadata: nextMetadata,
    }

    if (field.id === "status" && typeof parsedValue === "string") {
      legacyPatch.status = parsedValue
    }
    if (field.id === "label" && typeof parsedValue === "string") {
      legacyPatch.label = parsedValue
    }
    if (field.id === "keywords" && typeof parsedValue === "string") {
      legacyPatch.keywords = parsedValue
    }

    handleDocUpdate(legacyPatch)
  }

  const handleNodeSettingUpdate = (patch: Partial<TreeNode>) => {
    if (!selectedNode || !onNodeUpdate) return
    onNodeUpdate(selectedNode, patch)
  }

  const panelClass =
    "rounded-lg border border-input bg-card text-foreground shadow-none transition-all focus-visible:ring-1 focus-visible:ring-primary/35"

  const selectedTemplateValue = selectedTreeNode?.metadataTemplateId || "none"
  const selectedSectionType = (selectedTreeNode?.sectionType || "scene") as SectionType
  const isDocumentSelected = selectedTreeNode?.type === "document"
  const selectedDocument = selectedNode ? documents[selectedNode] : null
  const sortedComments = useMemo(() => {
    const comments = selectedDocument?.comments ?? []
    return sortCommentsByCreatedAt(comments)
  }, [selectedDocument?.comments])
  const sortedBookmarks = useMemo(() => {
    return sortBookmarksByCreatedAt(selectedDocument?.bookmarks ?? [])
  }, [selectedDocument?.bookmarks])
  const commentAnchors = useMemo(() => {
    return extractCommentAnchorsFromHtml(selectedDocument?.content || "")
  }, [selectedDocument?.content])

  const history = useSnapshotHistory(projectId, isDocumentSelected ? selectedNode : null, pendingSnapshots, isDocumentSelected && snapshotSettings.enabled)
  const sortedSnapshots = history.entries

  const selectedSummary = useMemo(() => {
    if (sortedSnapshots.length === 0) return null
    if (!selectedSnapshotId) return sortedSnapshots[0]
    return sortedSnapshots.find((snapshot) => snapshot.id === selectedSnapshotId) || sortedSnapshots[0]
  }, [sortedSnapshots, selectedSnapshotId])
  // The chosen snapshot with its text, read from the account when it's chosen.
  const selectedText = useSnapshotText(projectId, isDocumentSelected ? selectedNode : null, selectedSummary, pendingSnapshots)
  const selectedSnapshot = selectedText.snapshot

  const snapshotPlainText = useMemo(() => {
    if (!selectedSnapshot) return ""
    return htmlToPlainText(selectedSnapshot.content)
  }, [selectedSnapshot])

  const currentPlainText = useMemo(() => {
    if (!selectedDocument) return ""
    return htmlToPlainText(selectedDocument.content)
  }, [selectedDocument])

  const inlineDiff = useMemo(() => {
    if (!selectedSnapshot || !selectedDocument) return []
    return buildInlineDiff(snapshotPlainText, currentPlainText)
  }, [selectedSnapshot, selectedDocument, snapshotPlainText, currentPlainText])

  const diffCounts = useMemo(() => {
    return inlineDiff.reduce(
      (acc, segment) => {
        if (segment.type === "insert") acc.inserted += segment.text.length
        if (segment.type === "delete") acc.deleted += segment.text.length
        return acc
      },
      { inserted: 0, deleted: 0 },
    )
  }, [inlineDiff])

  const handleCreateSnapshot = () => {
    if (!selectedNode || !onCreateSnapshot) return
    onCreateSnapshot(selectedNode, snapshotNote.trim() || undefined)
    setSnapshotNote("")
  }

  const handleRestoreSnapshot = () => {
    if (!selectedNode || !selectedSnapshot || !onRestoreSnapshot) return
    const confirmRestore = window.confirm(
      `Restore snapshot from ${new Date(selectedSnapshot.createdAt).toLocaleString()}? A safety snapshot of your current content will be created first.`,
    )
    if (!confirmRestore) return
    onRestoreSnapshot(selectedNode, selectedSnapshot)
  }

  const handleCommentUpdate = (commentId: string, patch: Partial<DocumentComment>) => {
    if (!selectedDocument) return
    const nextComments = (selectedDocument.comments ?? []).map((comment) =>
      comment.id === commentId
        ? {
            ...comment,
            ...patch,
            updatedAt: new Date().toISOString(),
          }
        : comment,
    )
    handleDocUpdate({ comments: nextComments })
  }

  const handleDeleteBookmark = (bookmarkId: string) => {
    if (!selectedDocument) return
    handleDocUpdate({
      bookmarks: (selectedDocument.bookmarks ?? []).filter((bookmark) => bookmark.id !== bookmarkId),
      content: stripBookmarkFromHtml(selectedDocument.content || "", bookmarkId),
    })
  }

  const tabs: { id: InspectorTab; label: string; badge?: number }[] = [
    { id: "document", label: "Scene" },
    ...(readersPanel ? [{ id: "readers" as const, label: "Readers", badge: readersBadge }] : []),
    { id: "bible", label: "Story Bible" },
    ...(referencePanel ? [{ id: "reference" as const, label: "Research" }] : []),
  ]
  const activeTab = tabs.some((tab) => tab.id === inspectorTab) ? inspectorTab : "document"
  const sectionTitle = "text-[13.5px] font-semibold text-foreground"
  const openComments = (selectedDocument?.comments ?? []).filter((comment) => !comment.resolved).length
  const wordTarget = selectedDocument?.wordTarget ?? 0
  const wordCount = selectedDocument?.wordCount ?? 0

  const renderField = (field: MetadataFieldDefinition) => {
    const value = metadata[field.id]
    const displayValue = stringifyMetadataValue(value)
    const selectOptions = field.options || []
    const id = `inspector-field-${field.id}`
    return (
      <div key={field.id} className="grid grid-cols-[104px_minmax(0,1fr)] items-center gap-3">
        <Label htmlFor={id} className="text-[13px] font-normal text-muted-foreground">
          {field.name}
        </Label>
        {field.type === "long-text" ? (
          <Textarea
            id={id}
            value={displayValue}
            disabled={!isDocumentSelected}
            className={panelClass}
            onChange={(e) => handleMetadataUpdate(field, e.target.value)}
            placeholder={field.placeholder}
          />
        ) : field.type === "select" && selectOptions.length > 0 ? (
          <Select
            value={displayValue || "__empty__"}
            disabled={!isDocumentSelected}
            onValueChange={(nextValue) => handleMetadataUpdate(field, nextValue === "__empty__" ? "" : nextValue)}
          >
            <SelectTrigger id={id} className={cn(panelClass, "h-9")}>
              <SelectValue placeholder={field.placeholder || "Select value"} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__empty__">None</SelectItem>
              {selectOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  {field.id === "status" ? (
                    <span className="inline-flex items-center gap-2">
                      <StatusRibbon status={option} />
                      {statusLabel(option)}
                    </span>
                  ) : (
                    option
                  )}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : field.type === "boolean" ? (
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input
              id={id}
              type="checkbox"
              checked={value === true}
              disabled={!isDocumentSelected}
              onChange={(e) => handleMetadataUpdate(field, e.target.checked ? "true" : "false")}
              className="h-4 w-4 accent-[hsl(var(--spine))]"
            />
            Yes
          </label>
        ) : (
          <Input
            id={id}
            type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
            value={displayValue}
            disabled={!isDocumentSelected}
            className={cn(panelClass, "h-9")}
            onChange={(e) => handleMetadataUpdate(field, e.target.value)}
            placeholder={field.placeholder}
          />
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-end gap-0.5 border-b border-border px-2" role="tablist" aria-label="Margin">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => onInspectorTabChange?.(tab.id)}
            className={cn(
              "-mb-px inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap px-2.5 text-[13.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              activeTab === tab.id
                ? "font-semibold text-foreground shadow-[inset_0_-2px_0_hsl(var(--primary))]"
                : "font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
            {tab.badge ? (
              <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground">
                {tab.badge}
              </span>
            ) : null}
          </button>
        ))}
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the margin"
            title="Close the margin"
            className="mb-1.5 ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-overlay/5 hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {activeTab === "reference" && referencePanel ? (
        <div className="min-h-0 flex-1 overflow-hidden">{referencePanel}</div>
      ) : activeTab === "readers" && readersPanel ? (
        <ScrollArea className="flex-1 min-h-0 px-4 pb-4">
          <div className="pt-4">{readersPanel}</div>
        </ScrollArea>
      ) : activeTab === "bible" ? (
        <ScrollArea className="flex-1 min-h-0 px-4 pb-4">
          <div className="pt-4">
            <StoryBiblePane
              entities={entities}
              selectedEntityId={selectedEntityId}
              onSelectEntity={(id) => onSelectEntity?.(id)}
              onCreateEntity={(type) => onCreateEntity?.(type)}
              onUpdateEntity={(id, patch) => onUpdateEntity?.(id, patch)}
              onDeleteEntity={(id) => onDeleteEntity?.(id)}
              header={bibleHeader}
              seriesEntityIds={seriesEntityIds}
              seriesReadOnly={seriesReadOnly}
              onMoveToSeries={onMoveEntityToSeries}
            />
          </div>
        </ScrollArea>
      ) : (
        <ScrollArea className="flex-1 min-h-0 px-4 pb-6">
          <div className="space-y-7 pt-4">
            {!selectedTreeNode ? (
              <p className="text-sm text-muted-foreground">Pick a scene in the binder to see its card, notes and snapshots.</p>
            ) : null}

            {isDocumentSelected ? (
              <div className="rounded-xl bg-card px-4 pb-4 pt-3 shadow-[0_0_0_1px_hsl(var(--border)),0_1px_0_rgb(60_40_20/0.05)]">
                <div className="mb-2.5 border-b border-primary/25 pb-2">
                  <Label htmlFor="inspector-synopsis" className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Index card
                  </Label>
                </div>
                <Textarea
                  id="inspector-synopsis"
                  placeholder="What happens here, in a sentence or two."
                  className="min-h-[92px] resize-none rounded-none border-0 bg-transparent p-0 font-serif text-base leading-normal shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                  value={synopsis}
                  onChange={(e) => handleCoreTextUpdate("synopsis", e.target.value)}
                />
              </div>
            ) : null}

            {isDocumentSelected && metadataFields.length > 0 ? (
              <div className="space-y-2.5">
                <h3 className={sectionTitle}>Details</h3>
                {metadataFields.map(renderField)}
              </div>
            ) : null}

            {isDocumentSelected && wordTarget > 0 ? (
              <div>
                <div className="mb-2 flex justify-between text-[13.5px]">
                  <span className="font-semibold">Scene target</span>
                  <span className="tabular-nums text-muted-foreground">
                    {wordCount.toLocaleString()} / {wordTarget.toLocaleString()}
                  </span>
                </div>
                <GoalBar value={wordCount} goal={wordTarget} tone="sage" />
                <p className="mt-1.5 text-[12.5px] text-muted-foreground">
                  {wordCount >= wordTarget ? "Target reached." : `${(wordTarget - wordCount).toLocaleString()} words to go`}
                </p>
              </div>
            ) : null}

            {isDocumentSelected ? (
              <div className="space-y-2">
                <Label htmlFor="inspector-notes" className={sectionTitle}>
                  Notes to self
                </Label>
                <Textarea
                  id="inspector-notes"
                  placeholder="Only you see these."
                  className={`min-h-[140px] ${panelClass}`}
                  value={notes}
                  onChange={(e) => handleCoreTextUpdate("notes", e.target.value)}
                />
              </div>
            ) : null}

            {isDocumentSelected && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className={sectionTitle}>Comments</h3>
                  <span className="text-xs text-muted-foreground">{openComments} open</span>
                </div>
                {sortedComments.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">Select text in the page and press Note to start a thread.</p>
                ) : (
                  <div className="space-y-3">
                    {sortedComments.map((comment) => {
                      const anchors = commentAnchors[comment.id] || []
                      return (
                        <div key={comment.id} className={cn("space-y-2 rounded-xl bg-card p-3 shadow-[0_0_0_1px_hsl(var(--border))]", comment.resolved && "opacity-70")}>
                          {anchors.length > 0 ? (
                            <p className="font-serif text-[14.5px] italic text-muted-foreground">“{anchors[0]}”</p>
                          ) : (
                            <p className="text-xs text-muted-foreground">The passage this was on has been changed.</p>
                          )}
                          <Textarea
                            value={comment.text}
                            aria-label="Comment"
                            onChange={(event) => handleCommentUpdate(comment.id, { text: event.target.value })}
                            className="min-h-[64px] resize-none rounded-lg border-0 bg-secondary/70 text-sm shadow-none"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-muted-foreground">{new Date(comment.createdAt).toLocaleDateString()}</span>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-8 text-primary"
                              onClick={() => handleCommentUpdate(comment.id, { resolved: !comment.resolved })}
                            >
                              {comment.resolved ? "Reopen" : "Resolve"}
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {isDocumentSelected && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className={sectionTitle}>Bookmarks</h3>
                  <span className="text-xs text-muted-foreground">{sortedBookmarks.length}</span>
                </div>
                {sortedBookmarks.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">Place the caret in a sentence and use the bookmark button in the toolbar.</p>
                ) : (
                  <div className="space-y-2">
                    {sortedBookmarks.map((bookmark) => (
                      <div key={bookmark.id} className="space-y-2 rounded-xl bg-card p-3 shadow-[0_0_0_1px_hsl(var(--border))]" data-bookmark-item={bookmark.id}>
                        <p className="text-sm font-semibold">{bookmark.name}</p>
                        {bookmark.snippet ? <p className="font-serif text-[14px] text-muted-foreground">“{bookmark.snippet}”</p> : null}
                        <div className="flex items-center gap-1">
                          <Button type="button" size="sm" variant="ghost" className="h-8 text-primary" data-jump-bookmark={bookmark.id} onClick={() => onJumpToBookmark?.(bookmark.id)}>
                            Jump there
                          </Button>
                          <Button type="button" size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => handleDeleteBookmark(bookmark.id)}>
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {isDocumentSelected && (
              <div className="space-y-3 border-t border-border pt-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className={sectionTitle}>Snapshots</h3>
                    <p className="text-[12.5px] text-muted-foreground">
                      {!snapshotSettings.enabled
                        ? "Turned off in Settings"
                        : history.loading
                          ? "Looking for snapshots…"
                          : sortedSnapshots.length === 0
                            ? history.error
                              ? "Couldn't load this page's snapshots."
                              : "None kept yet"
                            : `${sortedSnapshots.length} kept · latest ${new Date(sortedSnapshots[0].createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`}
                    </p>
                  </div>
                  {history.error && snapshotSettings.enabled ? (
                    <Button type="button" variant="ghost" size="sm" onClick={history.reload}>
                      Try again
                    </Button>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <Input
                    value={snapshotNote}
                    onChange={(event) => setSnapshotNote(event.target.value)}
                    placeholder="A note, if you like"
                    aria-label="Snapshot note"
                    className={cn(panelClass, "h-9")}
                    disabled={!snapshotSettings.enabled}
                  />
                  <Button type="button" variant="outline" size="sm" onClick={handleCreateSnapshot} disabled={!snapshotSettings.enabled}>
                    Take one
                  </Button>
                </div>

                {sortedSnapshots.length > 0 ? (
                  <div className="space-y-3">
                    <Select value={selectedSummary?.id || ""} onValueChange={setSelectedSnapshotId}>
                      <SelectTrigger className={cn(panelClass, "h-9")} aria-label="Snapshot to compare">
                        <SelectValue placeholder="Select snapshot" />
                      </SelectTrigger>
                      <SelectContent>
                        {sortedSnapshots.map((snapshot) => (
                          <SelectItem key={snapshot.id} value={snapshot.id}>
                            {new Date(snapshot.createdAt).toLocaleString()}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {selectedSummary && (
                      <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                        <div>Kept: {formatSnapshotTrigger(selectedSummary.trigger)}</div>
                        <div>Words: {selectedSummary.wordCount.toLocaleString()}</div>
                        <div className="sm:col-span-2">Note: {selectedSummary.note || "None"}</div>
                      </div>
                    )}

                    {selectedSummary && !selectedSnapshot ? (
                      <p className="text-xs text-muted-foreground" aria-live="polite">
                        {selectedText.error ?? "Reading this snapshot…"}
                      </p>
                    ) : null}

                    {selectedSnapshot && (
                      <>
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-muted-foreground">
                            Changes since then
                            <span className="ml-2 font-normal">
                              +{diffCounts.inserted} / −{diffCounts.deleted}
                            </span>
                          </p>
                          <div className="max-h-[180px] overflow-auto rounded-xl bg-secondary/70 p-3 font-serif text-[13.5px] leading-relaxed">
                            {inlineDiff.length === 0 ? (
                              <span className="text-muted-foreground">No differences.</span>
                            ) : (
                              inlineDiff.map((segment, index) => (
                                <span
                                  key={`${segment.type}-${index}`}
                                  className={cn(
                                    segment.type === "insert" && "rounded bg-success/20 text-success-text",
                                    segment.type === "delete" && "rounded bg-destructive/15 text-destructive-text line-through",
                                  )}
                                >
                                  {segment.text}
                                </span>
                              ))
                            )}
                          </div>
                        </div>

                        <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => setCompareOpen(true)}>
                          <Columns2 />
                          Compare side by side
                        </Button>

                        <Button type="button" variant="secondary" size="sm" onClick={handleRestoreSnapshot} disabled={!selectedSnapshot}>
                          Restore this snapshot
                        </Button>
                        <PageCompareDialog
                          open={compareOpen}
                          onOpenChange={setCompareOpen}
                          title={selectedTreeNode?.label ?? "This page"}
                          snapshot={selectedSnapshot}
                          currentHtml={selectedDocument?.content ?? ""}
                          onRestore={() => selectedNode && selectedSnapshot && onRestoreSnapshot?.(selectedNode, selectedSnapshot)}
                        />
                      </>
                    )}
                  </div>
                ) : null}
                {onOpenDrafts ? (
                  <button type="button" onClick={onOpenDrafts} className="text-left text-[12px] font-semibold text-foreground underline-offset-2 hover:underline">
                    Drafts: freeze and compare the whole manuscript
                  </button>
                ) : null}
              </div>
            )}

            {selectedTreeNode ? (
              <details className="group border-t border-border pt-5" open={!isDocumentSelected}>
                <summary className={cn(sectionTitle, "cursor-pointer select-none list-none")}>
                  <span className="inline-flex items-center gap-1.5">
                    Section settings
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground transition-transform group-open:rotate-180" />
                  </span>
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-[104px_minmax(0,1fr)] items-center gap-3">
                    <Label htmlFor="inspector-section-type" className="text-[13px] font-normal text-muted-foreground">
                      Kind
                    </Label>
                    <Select value={selectedSectionType} onValueChange={(value) => handleNodeSettingUpdate({ sectionType: value as SectionType })}>
                      <SelectTrigger id="inspector-section-type" className={cn(panelClass, "h-9")}>
                        <SelectValue placeholder="Section type" />
                      </SelectTrigger>
                      <SelectContent>
                        {SECTION_TYPE_VALUES.map((sectionType) => (
                          <SelectItem key={sectionType} value={sectionType}>
                            {SECTION_TYPE_LABELS[sectionType]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {isDocumentSelected && (
                    <div className="grid grid-cols-[104px_minmax(0,1fr)] items-center gap-3">
                      <Label htmlFor="inspector-template" className="text-[13px] font-normal text-muted-foreground">
                        Template
                      </Label>
                      <Select
                        value={selectedTemplateValue}
                        onValueChange={(value) => handleNodeSettingUpdate({ metadataTemplateId: value === "none" ? null : value })}
                      >
                        <SelectTrigger id="inspector-template" className={cn(panelClass, "h-9")}>
                          <SelectValue placeholder="Metadata template" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No template</SelectItem>
                          {metadataTemplates.map((template) => (
                            <SelectItem key={template.id} value={template.id}>
                              {template.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <label className="flex min-h-9 items-center gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[hsl(var(--spine))]"
                      checked={selectedTreeNode?.includeInCompile ?? true}
                      onChange={(e) => handleNodeSettingUpdate({ includeInCompile: e.target.checked })}
                    />
                    Include when exporting and publishing
                  </label>
                </div>
              </details>
            ) : null}
          </div>
        </ScrollArea>
      )}
    </div>
  )
}
