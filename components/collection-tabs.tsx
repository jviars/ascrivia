"use client"

import { useState } from "react"
import { Check, Layers, Plus, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { cn } from "@/lib/utils"
import type { Collection } from "@/lib/project-types"

interface CollectionTabsProps {
  collections: Collection[]
  activeCollectionId: string | null
  onSelectBinder: () => void
  onSelectCollection: (id: string) => void
  onCreateCollection: () => void
  onRenameCollection: (id: string, name: string) => void
  onDeleteCollection: (id: string) => void
}

export function CollectionTabs({
  collections,
  activeCollectionId,
  onSelectBinder,
  onSelectCollection,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
}: CollectionTabsProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState("")
  const [pendingClose, setPendingClose] = useState<Collection | null>(null)

  const startRename = (collection: Collection) => {
    setEditingId(collection.id)
    setDraftName(collection.name)
  }

  const commitRename = () => {
    if (!editingId) return
    onRenameCollection(editingId, draftName)
    setEditingId(null)
  }

  // Closing a tab removes the collection. Documents always stay in the binder,
  // so only a hand-built list is worth a second look before it goes.
  const requestClose = (collection: Collection) => {
    if (collection.kind === "manual" && collection.documentIds.length > 0) {
      setPendingClose(collection)
      return
    }
    onDeleteCollection(collection.id)
  }

  const pendingCount = pendingClose?.documentIds.length ?? 0

  return (
    <div className="collection-tabs" role="tablist" aria-label="Binder collections" data-collection-tabs="true">
      <button
        type="button"
        role="tab"
        className={cn("collection-tab", !activeCollectionId && "is-active")}
        aria-selected={!activeCollectionId}
        data-collection-tab="binder"
        onClick={onSelectBinder}
      >
        Binder
      </button>
      {collections.map((collection) => (
        <ContextMenu key={collection.id}>
          <ContextMenuTrigger asChild>
            <div
              role="presentation"
              className={cn("collection-tab collection-tab-closable", activeCollectionId === collection.id && "is-active")}
              data-collection-tab={collection.id}
              data-collection-kind={collection.kind}
            >
              <button
                type="button"
                role="tab"
                className="collection-tab-select"
                aria-selected={activeCollectionId === collection.id}
                onClick={() => onSelectCollection(collection.id)}
                onDoubleClick={() => startRename(collection)}
                title={collection.kind === "search" ? `Search: ${collection.search?.query || collection.name}` : collection.name}
              >
                {collection.kind === "search" ? <Search className="h-3 w-3 shrink-0 opacity-70" /> : <Layers className="h-3 w-3 shrink-0 opacity-70" />}
                {editingId === collection.id ? (
                  <span className="flex min-w-0 items-center gap-1">
                    <Input
                      value={draftName}
                      onChange={(event) => setDraftName(event.target.value)}
                      className="h-6 w-28 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
                      autoFocus
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") commitRename()
                        if (event.key === "Escape") setEditingId(null)
                      }}
                      onBlur={commitRename}
                    />
                    <Check className="h-3 w-3" />
                  </span>
                ) : (
                  <span className="truncate">{collection.name}</span>
                )}
              </button>
              {editingId !== collection.id && (
                <button
                  type="button"
                  className="collection-tab-close"
                  data-collection-close={collection.id}
                  onClick={() => requestClose(collection)}
                  aria-label={`Close ${collection.name}`}
                  title="Close collection"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={() => startRename(collection)}>Rename</ContextMenuItem>
            <ContextMenuItem className="text-destructive-text" onClick={() => requestClose(collection)}>
              Delete
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="collection-tab-add h-7 w-7"
        data-new-collection="true"
        onClick={onCreateCollection}
        aria-label="New collection"
        title="New collection"
      >
        <Plus className="h-3.5 w-3.5" />
      </Button>
      <AlertDialog open={pendingClose !== null} onOpenChange={(open) => !open && setPendingClose(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close {pendingClose?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the collection and its order.{" "}
              {pendingCount === 1 ? "The document in it stays" : `The ${pendingCount} documents in it stay`} in your binder.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (pendingClose) onDeleteCollection(pendingClose.id)
                setPendingClose(null)
              }}
            >
              Close collection
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

export function CollectionEmptyHint({ isSearch }: { isSearch: boolean }) {
  return (
    <div className="px-4 py-8 text-center text-sm text-muted-foreground">
      {isSearch ? (
        <p>No documents match this saved search.</p>
      ) : (
        <p>Use Add documents to fill this collection, or choose Add to Collection from a binder document.</p>
      )}
    </div>
  )
}

export function CollectionRemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="editor-pane-icon" onClick={onClick} aria-label="Remove from collection">
      <X className="h-3.5 w-3.5" />
    </button>
  )
}
