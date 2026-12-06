"use client"

import type { ReactNode } from "react"
import { ArrowLeftRight, X } from "lucide-react"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { BinderDocumentOption } from "@/lib/binder-utils"
import { resolveSplitLayout, type EditorSplitLayout } from "@/lib/editor-panes"

interface EditorWorkspaceProps {
  compact: boolean
  primaryDocumentId: string | null
  primaryTitle: string
  splitLayout: EditorSplitLayout | null
  splitDocumentId: string | null
  copyholderDocumentId: string | null
  documents: BinderDocumentOption[]
  onSplitDocumentChange: (id: string) => void
  onCopyholderDocumentChange: (id: string) => void
  onCloseSplit: () => void
  onCloseCopyholder: () => void
  onSwapSplit: () => void
  renderEditor: (documentId: string, role: "primary" | "split" | "copyholder") => ReactNode
}

function PaneHeader({
  label,
  documentId,
  documents,
  onDocumentChange,
  onClose,
  onSwap,
}: {
  label: string
  documentId: string | null
  documents: BinderDocumentOption[]
  onDocumentChange: (id: string) => void
  onClose: () => void
  onSwap?: () => void
}) {
  return (
    <div className="editor-pane-header">
      <span className="editor-pane-kicker">{label}</span>
      <Select value={documentId ?? undefined} onValueChange={onDocumentChange}>
        <SelectTrigger className="h-8 min-w-0 flex-1 border-overlay/10 bg-transparent text-xs shadow-none">
          <SelectValue placeholder="Choose a document" />
        </SelectTrigger>
        <SelectContent>
          {documents.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              {entry.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {onSwap ? (
        <button type="button" className="editor-pane-icon" onClick={onSwap} aria-label="Swap with main editor">
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </button>
      ) : null}
      <button type="button" className="editor-pane-icon" onClick={onClose} aria-label={`Close ${label.toLowerCase()}`}>
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

function EditorSlot({
  documentId,
  role,
  emptyLabel,
  renderEditor,
}: {
  documentId: string | null
  role: "primary" | "split" | "copyholder"
  emptyLabel: string
  renderEditor: EditorWorkspaceProps["renderEditor"]
}) {
  if (!documentId) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center px-6 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </div>
    )
  }

  return <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">{renderEditor(documentId, role)}</div>
}

export function EditorWorkspace({
  compact,
  primaryDocumentId,
  primaryTitle,
  splitLayout,
  splitDocumentId,
  copyholderDocumentId,
  documents,
  onSplitDocumentChange,
  onCopyholderDocumentChange,
  onCloseSplit,
  onCloseCopyholder,
  onSwapSplit,
  renderEditor,
}: EditorWorkspaceProps) {
  const layout = resolveSplitLayout(splitLayout, compact)
  const showSplit = Boolean(layout)
  const showCopyholder = Boolean(copyholderDocumentId)

  const primaryPane = (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden" data-editor-pane="primary">
      {(showSplit || showCopyholder) && primaryTitle ? (
        <div className="editor-pane-header">
          <span className="editor-pane-kicker">Editor</span>
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{primaryTitle}</span>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-hidden">
        <EditorSlot
          documentId={primaryDocumentId}
          role="primary"
          emptyLabel="Select a document to start writing."
          renderEditor={renderEditor}
        />
      </div>
    </div>
  )

  const splitPane = (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden" data-editor-pane="split">
      <PaneHeader
        label="Split"
        documentId={splitDocumentId}
        documents={documents}
        onDocumentChange={onSplitDocumentChange}
        onClose={onCloseSplit}
        onSwap={primaryDocumentId && splitDocumentId ? onSwapSplit : undefined}
      />
      <div className="min-h-0 flex-1 overflow-hidden">
        <EditorSlot
          documentId={splitDocumentId}
          role="split"
          emptyLabel="Choose a document for this split."
          renderEditor={renderEditor}
        />
      </div>
    </div>
  )

  const copyholderPane = (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden" data-editor-pane="copyholder">
      <PaneHeader
        label="Copyholder"
        documentId={copyholderDocumentId}
        documents={documents}
        onDocumentChange={onCopyholderDocumentChange}
        onClose={onCloseCopyholder}
      />
      <div className="min-h-0 flex-1 overflow-hidden">
        <EditorSlot
          documentId={copyholderDocumentId}
          role="copyholder"
          emptyLabel="Pin a binder document here for reference."
          renderEditor={renderEditor}
        />
      </div>
    </div>
  )

  const writingSurface = showSplit ? (
    <ResizablePanelGroup
      direction={layout === "side-by-side" ? "horizontal" : "vertical"}
      className={cn("h-full min-h-0", layout === "stacked" && "flex-col")}
    >
      <ResizablePanel defaultSize={58} minSize={28}>
        {primaryPane}
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize={42} minSize={24}>
        {splitPane}
      </ResizablePanel>
    </ResizablePanelGroup>
  ) : (
    primaryPane
  )

  if (!showCopyholder) {
    return (
      <div className="h-full min-h-0 min-w-0" data-editor-workspace="true" data-split-layout={layout ?? "none"}>
        {writingSurface}
      </div>
    )
  }

  return (
    <div className="h-full min-h-0 min-w-0" data-editor-workspace="true" data-split-layout={layout ?? "none"} data-copyholder="true">
      <ResizablePanelGroup direction="vertical" className="h-full min-h-0 flex-col">
        <ResizablePanel defaultSize={layout === "stacked" ? 78 : 70} minSize={42}>
          {writingSurface}
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize={layout === "stacked" ? 22 : 30} minSize={16}>
          {copyholderPane}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}
