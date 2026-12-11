"use client"

import type { ReactNode } from "react"
import {
  Book,
  BookOpen,
  BookOpenText,
  Check,
  Download,
  FileText,
  FolderOpen,
  FileUp,
  Globe,
  Home,
  ImagePlus,
  List,
  Maximize,
  Minimize,
  MoreHorizontal,
  Pencil,
  Pin,
  Printer,
  Rows2,
  Rows3,
  Save,
  Search,
  Send,
  Settings,
  Snowflake,
  StickyNote,
  CalendarClock,
  Target,
  Users,
  X,
} from "lucide-react"
import { GlassIconButton } from "@/components/glass-ui"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import type { SaveStatus } from "@/lib/save-status"
import { saveStatusLabel } from "@/lib/save-status"

export type CompactViewMode = "document" | "flow" | "outliner" | "timeline" | "targets"
export type CompactPane = "binder" | "inspector" | "reference" | null

interface CompactWorkspaceProps {
  projectName: string
  documentTitle?: string
  saveStatus?: SaveStatus
  viewMode: CompactViewMode
  pane: CompactPane
  inspectorTab: "document" | "bible" | "readers"
  focusMode: boolean
  isEditingName: boolean
  editedName: string
  binder: ReactNode
  inspector: ReactNode
  reference: ReactNode
  children: ReactNode
  onPaneChange: (pane: CompactPane) => void
  onViewModeChange: (mode: CompactViewMode) => void
  onEditedNameChange: (value: string) => void
  onStartRename: () => void
  onSaveName: () => void
  onCancelRename: () => void
  onSave: () => void
  onDownloadBackup: () => void
  onCompile: () => void
  onSettings: () => void
  onImportDocx: () => void
  onNewProject: () => void
  onImportProject: () => void
  onOpenProjects: () => void
  onOpenCommunity: () => void
  onShare: () => void
  onPublish: () => void
  onCover: () => void
  // Frozen drafts and book design (Plus).
  onDrafts: () => void
  // A note to yourself for next time (components/next-time-note.tsx).
  onNextTimeNote: () => void
  onBookDesign: () => void
  onToggleFocus: () => void
  onOpenBible: () => void
  onOpenInspector: () => void
  onRead: () => void
  onSearch?: () => void
  onSplitEditor: () => void
  onToggleCopyholder: () => void
  splitActive?: boolean
  copyholderActive?: boolean
}

function NavButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string
  active?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px]",
        active ? "bg-spine-active font-semibold text-spine-foreground" : "font-medium text-spine-muted",
      )}
      aria-label={label}
      aria-current={active ? "page" : undefined}
    >
      {children}
      <span>{label}</span>
    </button>
  )
}

export function CompactWorkspace({
  projectName,
  documentTitle = "",
  saveStatus = "saved",
  viewMode,
  pane,
  inspectorTab,
  focusMode,
  isEditingName,
  editedName,
  binder,
  inspector,
  reference,
  children,
  onPaneChange,
  onViewModeChange,
  onEditedNameChange,
  onStartRename,
  onSaveName,
  onCancelRename,
  onSave,
  onDownloadBackup,
  onCompile,
  onSettings,
  onImportDocx,
  onNewProject,
  onImportProject,
  onOpenProjects,
  onOpenCommunity,
  onShare,
  onPublish,
  onCover,
  onDrafts,
  onNextTimeNote,
  onBookDesign,
  onToggleFocus,
  onOpenBible,
  onOpenInspector,
  onRead,
  onSearch,
  onSplitEditor,
  onToggleCopyholder,
  splitActive = false,
  copyholderActive = false,
}: CompactWorkspaceProps) {
  const showChrome = !focusMode

  const goWrite = () => {
    onPaneChange(null)
    onViewModeChange("document")
  }

  const goCorkboard = () => {
    onPaneChange(null)
    onViewModeChange("outliner")
  }

  return (
    <>
      {showChrome ? (
        <header className="compact-top-bar shrink-0 border-b border-border bg-background px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <div className="flex items-center gap-2">
            <GlassIconButton
              className="h-10 w-10"
              aria-label="Open binder"
              active={pane === "binder"}
              onClick={() => onPaneChange(pane === "binder" ? null : "binder")}
            >
              <FolderOpen className="h-4 w-4" />
            </GlassIconButton>

            <div className="min-w-0 flex-1">
              {isEditingName ? (
                <div className="flex items-center gap-1">
                  <Input
                    value={editedName}
                    onChange={(event) => onEditedNameChange(event.target.value)}
                    className="h-9 border-0 bg-transparent text-sm font-medium shadow-none focus-visible:ring-0"
                    autoFocus
                    onKeyDown={(event) => {
                      if (event.key === "Enter") onSaveName()
                      if (event.key === "Escape") onCancelRename()
                    }}
                  />
                  <GlassIconButton className="h-9 w-9" onClick={onSaveName} aria-label="Save project name">
                    <Check className="h-4 w-4" />
                  </GlassIconButton>
                  <GlassIconButton className="h-9 w-9" onClick={onCancelRename} aria-label="Cancel renaming">
                    <X className="h-4 w-4" />
                  </GlassIconButton>
                </div>
              ) : (
                <div className="min-w-0 text-center">
                  <p className="truncate text-[15px] font-semibold">{documentTitle || projectName}</p>
                  <button
                    type="button"
                    className="flex w-full items-center justify-center gap-1 truncate text-[11px] text-muted-foreground"
                    onClick={onStartRename}
                    title="Rename project"
                  >
                    <span className="truncate">
                      {documentTitle ? `${projectName} · ` : ""}
                      <span data-save-status={saveStatus}>{saveStatusLabel(saveStatus)}</span>
                    </span>
                    <Pencil className="h-3 w-3 shrink-0 opacity-70" />
                  </button>
                </div>
              )}
            </div>

            <GlassIconButton className="h-10 w-10" onClick={onRead} aria-label="Read book">
              <Book className="h-4 w-4" />
            </GlassIconButton>
            <GlassIconButton className="h-10 w-10" onClick={onCompile} aria-label="Compile manuscript">
              <Printer className="h-4 w-4" />
            </GlassIconButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <GlassIconButton className="h-10 w-10" aria-label="More project actions">
                  <MoreHorizontal className="h-4 w-4" />
                </GlassIconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onClick={onSave}>
                  <Save className="mr-2 h-4 w-4" />
                  Save
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onDownloadBackup}>
                  <Download className="mr-2 h-4 w-4" />
                  Download backup
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onNewProject}>
                  <FileText className="mr-2 h-4 w-4" />
                  New Project
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onOpenProjects}>
                  <FolderOpen className="mr-2 h-4 w-4" />
                  Your Projects
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onImportProject}>
                  <FileUp className="mr-2 h-4 w-4" />
                  Import a backup (.ascrivia)
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onImportDocx}>
                  <FileUp className="mr-2 h-4 w-4" />
                  Import Word
                </DropdownMenuItem>
                {onSearch ? (
                  <DropdownMenuItem onClick={onSearch}>
                    <Search className="mr-2 h-4 w-4" />
                    Search Project
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onShare}>
                  <Send className="mr-2 h-4 w-4" />
                  Share with friends…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onPublish}>
                  <Globe className="mr-2 h-4 w-4" />
                  Publish…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onCover}>
                  <ImagePlus className="mr-2 h-4 w-4" />
                  Book cover…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onBookDesign}>
                  <BookOpenText className="mr-2 h-4 w-4" />
                  Book design…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onDrafts}>
                  <Snowflake className="mr-2 h-4 w-4" />
                  Drafts and comparing…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onNextTimeNote}>
                  <StickyNote className="mr-2 h-4 w-4" />
                  A note for next time…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onOpenCommunity}>
                  <Home className="mr-2 h-4 w-4" />
                  Community
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onSettings}>
                  <Settings className="mr-2 h-4 w-4" />
                  Settings
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
      ) : (
        <div className="flex justify-end px-3 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <GlassIconButton active onClick={onToggleFocus} aria-label="Exit focus mode">
            <Minimize className="h-4 w-4" />
          </GlassIconButton>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>

      {showChrome ? (
        <nav
          className="compact-bottom-nav grid shrink-0 grid-cols-5 gap-1 bg-spine px-2 pt-1.5"
          aria-label="Workspace"
        >
          <NavButton label="Binder" active={pane === "binder"} onClick={() => onPaneChange(pane === "binder" ? null : "binder")}>
            <FolderOpen className="h-5 w-5" />
          </NavButton>
          <NavButton label="Write" active={pane !== "binder" && viewMode === "document"} onClick={goWrite}>
            <FileText className="h-5 w-5" />
          </NavButton>
          <NavButton label="Plan" active={pane !== "binder" && viewMode === "outliner"} onClick={goCorkboard}>
            <List className="h-5 w-5" />
          </NavButton>
          <NavButton
            label="Bible"
            active={pane === "inspector" && inspectorTab === "bible"}
            onClick={onOpenBible}
          >
            <Users className="h-5 w-5" />
          </NavButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cn(
                  "flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-medium",
                  (pane === "inspector" && inspectorTab === "document") ||
                    pane === "reference" ||
                    viewMode === "flow" ||
                    viewMode === "timeline" ||
                    viewMode === "targets" ||
                    splitActive ||
                    copyholderActive
                    ? "bg-spine-active text-spine-foreground"
                    : "text-spine-muted",
                )}
                aria-label="More views"
              >
                <MoreHorizontal className="h-5 w-5" />
                <span>More</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" className="w-56">
              <DropdownMenuItem
                onClick={() => {
                  onPaneChange(null)
                  onViewModeChange("flow")
                }}
              >
                <Rows3 className="mr-2 h-4 w-4" />
                Flow
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  onPaneChange(null)
                  onViewModeChange("timeline")
                }}
              >
                <CalendarClock className="mr-2 h-4 w-4" />
                Timeline
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  onPaneChange(null)
                  onViewModeChange("targets")
                }}
              >
                <Target className="mr-2 h-4 w-4" />
                Targets
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onOpenInspector}>
                <BookOpen className="mr-2 h-4 w-4" />
                Inspector
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onPaneChange("reference")}>
                <BookOpen className="mr-2 h-4 w-4" />
                Quick Reference
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onSplitEditor}>
                <Rows2 className="mr-2 h-4 w-4" />
                {splitActive ? "Close Split" : "Split Editor"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onToggleCopyholder}>
                <Pin className="mr-2 h-4 w-4" />
                {copyholderActive ? "Close Copyholder" : "Copyholder"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onRead}>
                <Book className="mr-2 h-4 w-4" />
                Read Book
              </DropdownMenuItem>
              {onSearch ? (
                <DropdownMenuItem onClick={onSearch}>
                  <Search className="mr-2 h-4 w-4" />
                  Search Project
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onClick={onCompile}>
                <Printer className="mr-2 h-4 w-4" />
                Compile
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onToggleFocus}>
                {focusMode ? <Minimize className="mr-2 h-4 w-4" /> : <Maximize className="mr-2 h-4 w-4" />}
                Focus Mode
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onSettings}>
                <Settings className="mr-2 h-4 w-4" />
                Settings
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>
      ) : null}

      <Sheet open={pane === "binder"} onOpenChange={(open) => onPaneChange(open ? "binder" : null)}>
        <SheetContent side="left" className="flex h-full w-[min(20rem,88vw)] flex-col gap-0 p-0 sm:max-w-sm">
          <SheetHeader className="sr-only">
            <SheetTitle>Binder</SheetTitle>
            <SheetDescription>Browse and reorder manuscript documents.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-10">{binder}</div>
        </SheetContent>
      </Sheet>

      <Sheet open={pane === "inspector"} onOpenChange={(open) => onPaneChange(open ? "inspector" : null)}>
        <SheetContent side="right" className="flex h-full w-[min(22rem,92vw)] flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="sr-only">
            <SheetTitle>Inspector</SheetTitle>
            <SheetDescription>Document metadata and story bible.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-8">{inspector}</div>
        </SheetContent>
      </Sheet>

      <Sheet open={pane === "reference"} onOpenChange={(open) => onPaneChange(open ? "reference" : null)}>
        <SheetContent side="right" className="flex h-full w-[min(22rem,92vw)] flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="sr-only">
            <SheetTitle>Quick Reference</SheetTitle>
            <SheetDescription>Research notes and references beside the manuscript.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-8">{reference}</div>
        </SheetContent>
      </Sheet>
    </>
  )
}
