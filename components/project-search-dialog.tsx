"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { BookOpen, FileText, Folder, Layers, MessageSquare, Search, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { Collection, DocumentData, StoryEntity, TreeNode } from "@/lib/project-types"
import {
  PROJECT_SEARCH_FIELD_LABELS,
  PROJECT_SEARCH_SCOPES,
  searchProject,
  type ProjectSearchHit,
  type ProjectSearchScope,
} from "@/lib/project-search"

interface ProjectSearchDialogProps {
  open: boolean
  treeData: TreeNode[]
  documents: Record<string, DocumentData>
  entities: Record<string, StoryEntity>
  collections: Collection[]
  onOpenChange: (open: boolean) => void
  onSelectHit: (hit: ProjectSearchHit) => void
  onSaveAsCollection?: (query: string) => void
  // Text to search for as the dialog opens, such as what was typed into ⌘K.
  initialQuery?: string
}

const hitIcon = (hit: ProjectSearchHit) => {
  if (hit.kind === "entity") return <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
  if (hit.kind === "collection") return <Layers className="h-4 w-4 shrink-0 text-muted-foreground" />
  if (hit.kind === "folder") return <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
  if (hit.field === "comment") return <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
  if (hit.field === "notes" || hit.field === "research") return <BookOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
  return <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
}

export function ProjectSearchDialog({
  open,
  treeData,
  documents,
  entities,
  collections,
  onOpenChange,
  onSelectHit,
  onSaveAsCollection,
  initialQuery = "",
}: ProjectSearchDialogProps) {
  const [query, setQuery] = useState("")
  const [scope, setScope] = useState<ProjectSearchScope>("all")
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const hits = useMemo(
    () => searchProject(query, { tree: treeData, documents, entities, collections }, { scope }),
    [query, treeData, documents, entities, collections, scope],
  )

  useEffect(() => {
    if (!open) return
    setQuery(initialQuery)
    setScope("all")
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [open, initialQuery])

  useEffect(() => {
    setActiveIndex(0)
  }, [query, scope])

  const documentHitCount = hits.filter((hit) => hit.kind === "document").length

  const selectIndex = (index: number) => {
    const hit = hits[index]
    if (!hit) return
    onSelectHit(hit)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="project-search-dialog gap-0 p-0 sm:max-w-xl" data-project-search="true">
        <DialogHeader className="sr-only">
          <DialogTitle>Search project</DialogTitle>
          <DialogDescription>Find text across the manuscript, notes, research, comments, and story bible.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 border-b border-overlay/10 px-4 py-3 pr-12">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search manuscript, notes, research, story bible…"
            className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            data-project-search-input="true"
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault()
                setActiveIndex((current) => Math.min(current + 1, Math.max(hits.length - 1, 0)))
              } else if (event.key === "ArrowUp") {
                event.preventDefault()
                setActiveIndex((current) => Math.max(current - 1, 0))
              } else if (event.key === "Enter") {
                event.preventDefault()
                selectIndex(activeIndex)
              }
            }}
          />
        </div>
        <div className="project-search-scopes" role="tablist" aria-label="Search scope">
          {PROJECT_SEARCH_SCOPES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              className={cn("project-search-scope", scope === entry.id && "is-active")}
              aria-selected={scope === entry.id}
              data-project-search-scope={entry.id}
              onClick={() => setScope(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div className="max-h-[min(24rem,55vh)] overflow-auto px-2 py-2">
          {query.trim() ? (
            hits.length === 0 ? (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">No matches in this project.</p>
            ) : (
              <ul className="space-y-0.5">
                {hits.map((hit, index) => (
                  <li key={hit.id}>
                    <button
                      type="button"
                      className={cn("project-search-hit", index === activeIndex && "is-active")}
                      data-project-search-hit={hit.kind}
                      data-project-search-field={hit.field}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => onSelectHit(hit)}
                    >
                      {hitIcon(hit)}
                      <span className="min-w-0 flex-1 text-left">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-medium">{hit.title}</span>
                          <span className="shrink-0 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                            {PROJECT_SEARCH_FIELD_LABELS[hit.field]}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{hit.snippet}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              Search titles, manuscript text, synopses, notes, comments, research, and story bible.
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-overlay/10 px-4 py-2.5">
          <p className="text-[11px] text-muted-foreground">
            {query.trim() ? `${hits.length} ${hits.length === 1 ? "match" : "matches"}` : "Ctrl+Shift+F"}
          </p>
          {onSaveAsCollection && query.trim() && documentHitCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[11px]"
              data-project-search-save-collection="true"
              onClick={() => onSaveAsCollection(query)}
            >
              <Layers className="mr-1.5 h-3.5 w-3.5" />
              Save as collection
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
