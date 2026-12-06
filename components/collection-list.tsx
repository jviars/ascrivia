"use client"

import { useState } from "react"
import { ChevronDown, ChevronUp, FileText, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { BinderDocumentOption } from "@/lib/binder-utils"
import type { Collection, DocumentData } from "@/lib/project-types"
import { CollectionEmptyHint, CollectionRemoveButton } from "@/components/collection-tabs"
import { PickDocumentsDialog } from "@/components/collection-dialogs"

interface CollectionListProps {
  collection: Collection
  items: BinderDocumentOption[]
  availableDocuments: BinderDocumentOption[]
  documents: Record<string, DocumentData>
  selectedNodeId: string | null
  onSelect: (id: string) => void
  onRemove: (id: string) => void
  onMove: (activeId: string, overId: string) => void
  onAdd: (id: string) => void
}

export function CollectionList({
  collection,
  items,
  availableDocuments,
  documents,
  selectedNodeId,
  onSelect,
  onRemove,
  onMove,
  onAdd,
}: CollectionListProps) {
  const isSearch = collection.kind === "search"
  const [pickerOpen, setPickerOpen] = useState(false)
  const remaining = availableDocuments.filter((entry) => !items.some((item) => item.id === entry.id))

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-collection-list={collection.id}
      data-collection-kind={collection.kind}
    >
      <div className="flex items-start justify-between gap-2 border-b border-overlay/10 px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {collection.name}
          </h2>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {isSearch ? (
              <span className="inline-flex items-center gap-1">
                <Search className="h-3 w-3" />
                {collection.search?.query || "Empty search"} · {items.length} {items.length === 1 ? "document" : "documents"}
              </span>
            ) : (
              <span>
                {items.length} {items.length === 1 ? "document" : "documents"} · order is independent of the binder
              </span>
            )}
          </p>
        </div>
        {isSearch ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2 text-[11px]"
            data-add-collection-documents="true"
            onClick={() => setPickerOpen(true)}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Add documents
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-1 py-2">
        {items.length === 0 ? (
          <CollectionEmptyHint isSearch={isSearch} />
        ) : (
          <ul className="space-y-0.5">
            {items.map((item, index) => {
              const wordCount = documents[item.id]?.wordCount ?? 0
              return (
                <li key={item.id}>
                  <div
                    className={cn(
                      "flex items-center gap-1 rounded-md px-2 py-1.5 text-sm",
                      selectedNodeId === item.id ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-overlay/5",
                    )}
                  >
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => onSelect(item.id)}>
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{item.title}</span>
                      <span className="ml-auto shrink-0 text-[10px] uppercase tracking-wide opacity-70">{wordCount} w</span>
                    </button>
                    {isSearch ? null : (
                      <span className="flex shrink-0 items-center">
                        <button
                          type="button"
                          className="editor-pane-icon"
                          disabled={index === 0}
                          aria-label={`Move ${item.title} up`}
                          onClick={() => index > 0 && onMove(item.id, items[index - 1].id)}
                        >
                          <ChevronUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className="editor-pane-icon"
                          disabled={index === items.length - 1}
                          aria-label={`Move ${item.title} down`}
                          onClick={() => index < items.length - 1 && onMove(item.id, items[index + 1].id)}
                        >
                          <ChevronDown className="h-3.5 w-3.5" />
                        </button>
                        <CollectionRemoveButton onClick={() => onRemove(item.id)} />
                      </span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {isSearch ? null : (
        <PickDocumentsDialog
          open={pickerOpen}
          collectionName={collection.name}
          documents={remaining}
          onOpenChange={setPickerOpen}
          onChoose={onAdd}
        />
      )}
    </div>
  )
}
