"use client"

// ⌘K in the writing room: jump to any scene or do anything by typing its name, instead of hunting
// through a row of icons.

import { useState, type ComponentType, type SVGProps } from "react"
import { Command as CommandPrimitive } from "cmdk"
import { FileText, Search } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { getPlatform } from "@/lib/environment"
import { cn } from "@/lib/utils"

export interface PaletteDocument {
  id: string
  title: string
  // Where it sits, such as its chapter.
  context?: string
}

export interface PaletteAction {
  id: string
  label: string
  group: "Do something" | "Go to"
  icon: ComponentType<SVGProps<SVGSVGElement>>
  hint?: string
  keys?: string
  // Extra words people might type for it.
  keywords?: string[]
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  documents: PaletteDocument[]
  // Shown before anything is typed, most recent first.
  recentDocumentIds: string[]
  actions: PaletteAction[]
  onOpenDocument: (id: string) => void
  // Full-text search through the whole project, for when a title isn't enough.
  onSearchText: (query: string) => void
}

const itemClass =
  "flex min-h-11 cursor-default select-none items-center gap-3 rounded-xl px-2.5 py-1.5 text-[14.5px] outline-none data-[selected=true]:bg-secondary data-[disabled=true]:opacity-50"

function ItemIcon({ icon: Icon, tone }: { icon: ComponentType<SVGProps<SVGSVGElement>>; tone: "scene" | "action" | "place" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
        tone === "scene" && "bg-ribbon-draft/20 text-[#6b4a12] dark:text-ribbon-draft",
        tone === "action" && "bg-ribbon-revised/20 text-[#24473c] dark:text-ribbon-final",
        tone === "place" && "bg-brand-soft text-primary dark:bg-primary/20",
      )}
    >
      <Icon className="h-4 w-4" />
    </span>
  )
}

export function CommandPalette({ open, onOpenChange, documents, recentDocumentIds, actions, onOpenDocument, onSearchText }: CommandPaletteProps) {
  const [query, setQuery] = useState("")
  const typed = query.trim().length > 0
  const byId = new Map(documents.map((document) => [document.id, document]))
  const recent = recentDocumentIds.map((id) => byId.get(id)).filter((document): document is PaletteDocument => Boolean(document)).slice(0, 5)
  const shownDocuments = typed ? documents : recent
  const mac = getPlatform() === "macos"

  const close = (next: boolean) => {
    onOpenChange(next)
    if (!next) setQuery("")
  }
  const choose = (run: () => void) => {
    close(false)
    // Let the dialog hand focus back before the action moves it somewhere else.
    window.setTimeout(run, 0)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="top-[14%] max-w-[640px] translate-y-0 gap-0 overflow-hidden p-0 data-[state=closed]:slide-out-to-top-[2%] data-[state=open]:slide-in-from-top-[2%] [&>button]:hidden">
        <DialogTitle className="sr-only">Search and commands</DialogTitle>
        <DialogDescription className="sr-only">Jump to a scene or type what you want to do.</DialogDescription>
        <CommandPrimitive loop className="flex max-h-[min(560px,70vh)] flex-col">
          <div className="flex min-h-[60px] items-center gap-3 border-b border-border px-[18px]">
            <Search className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <CommandPrimitive.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Search scenes, or type what you want to do"
              className="h-14 flex-1 bg-transparent text-[17px] outline-none placeholder:text-muted-foreground"
            />
            <kbd className="rounded-md bg-secondary px-2 py-0.5 text-xs text-muted-foreground">Esc</kbd>
          </div>
          <CommandPrimitive.List className="min-h-0 flex-1 overflow-y-auto p-2 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.06em] [&_[cmdk-group-heading]]:text-muted-foreground">
            <CommandPrimitive.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
              Nothing called “{query.trim()}” yet.
            </CommandPrimitive.Empty>

            {shownDocuments.length > 0 ? (
              <CommandPrimitive.Group heading={typed ? "Scenes" : "Jump back in"}>
                {shownDocuments.map((document) => (
                  <CommandPrimitive.Item
                    key={document.id}
                    value={`scene ${document.id} ${document.title}`}
                    keywords={[document.title, document.context ?? ""]}
                    onSelect={() => choose(() => onOpenDocument(document.id))}
                    className={itemClass}
                  >
                    <ItemIcon icon={FileText} tone="scene" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{document.title}</span>
                      {document.context ? <span className="block truncate text-[12.5px] text-muted-foreground">{document.context}</span> : null}
                    </span>
                  </CommandPrimitive.Item>
                ))}
              </CommandPrimitive.Group>
            ) : null}

            {typed ? (
              <CommandPrimitive.Group heading="Search">
                <CommandPrimitive.Item
                  value={`search-text ${query}`}
                  keywords={[query]}
                  onSelect={() => choose(() => onSearchText(query.trim()))}
                  className={itemClass}
                >
                  <ItemIcon icon={Search} tone="action" />
                  <span className="min-w-0 flex-1 truncate">
                    Find “{query.trim()}” in the whole project
                  </span>
                  <kbd className="rounded-md bg-secondary px-2 py-0.5 text-xs text-muted-foreground">{mac ? "⌘⇧F" : "Ctrl+Shift+F"}</kbd>
                </CommandPrimitive.Item>
              </CommandPrimitive.Group>
            ) : null}

            {(["Do something", "Go to"] as const).map((group) => (
              <CommandPrimitive.Group key={group} heading={group}>
                {actions
                  .filter((action) => action.group === group)
                  .map((action) => (
                    <CommandPrimitive.Item
                      key={action.id}
                      value={`${action.id} ${action.label}`}
                      keywords={[action.label, ...(action.keywords ?? [])]}
                      onSelect={() => choose(action.run)}
                      className={itemClass}
                    >
                      <ItemIcon icon={action.icon} tone={group === "Go to" ? "place" : "action"} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{action.label}</span>
                        {action.hint ? <span className="block truncate text-[12.5px] text-muted-foreground">{action.hint}</span> : null}
                      </span>
                      {action.keys ? <kbd className="rounded-md bg-secondary px-2 py-0.5 text-xs text-muted-foreground">{action.keys}</kbd> : null}
                    </CommandPrimitive.Item>
                  ))}
              </CommandPrimitive.Group>
            ))}
          </CommandPrimitive.List>
          <div className="flex justify-between gap-3 border-t border-border bg-secondary/60 px-[18px] py-2.5 text-[12.5px] text-muted-foreground">
            <span>Open with {mac ? "⌘K" : "Ctrl+K"} anywhere in the writing room</span>
            <span className="hidden sm:inline">↑ ↓ to move · Enter to open</span>
          </div>
        </CommandPrimitive>
      </DialogContent>
    </Dialog>
  )
}
