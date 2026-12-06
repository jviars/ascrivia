"use client"

import { Check, FileText, Layers, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { BinderDocumentOption } from "@/lib/binder-utils"
import type { Collection } from "@/lib/project-types"

export function PickCollectionDialog({
  open,
  documentTitle,
  documentId,
  collections,
  onOpenChange,
  onChoose,
  onCreate,
}: {
  open: boolean
  documentTitle: string
  documentId: string
  collections: Collection[]
  onOpenChange: (open: boolean) => void
  onChoose: (collectionId: string) => void
  onCreate: () => void
}) {
  const manual = collections.filter((collection) => collection.kind === "manual")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px]" data-add-to-collection-dialog="true">
        <DialogHeader>
          <DialogTitle>Add to Collection</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">Choose a collection for “{documentTitle}”.</p>
        <div className="max-h-64 space-y-1 overflow-auto py-2">
          {manual.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">No collections yet.</p>
          ) : (
            manual.map((collection) => {
              const added = collection.documentIds.includes(documentId)
              return (
                <button
                  key={collection.id}
                  type="button"
                  disabled={added}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-black/5 disabled:opacity-50 dark:hover:bg-overlay/5"
                  data-collection-choice={collection.id}
                  onClick={() => {
                    onChoose(collection.id)
                    onOpenChange(false)
                  }}
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Layers className="h-4 w-4 shrink-0" />
                    <span className="truncate">{collection.name}</span>
                  </span>
                  {added ? <Check className="h-4 w-4 shrink-0" /> : null}
                </button>
              )
            })
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            data-create-collection-from-document="true"
            onClick={() => {
              onCreate()
              onOpenChange(false)
            }}
          >
            <Plus className="mr-2 h-4 w-4" />
            New Collection...
          </Button>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PickDocumentsDialog({
  open,
  collectionName,
  documents,
  onOpenChange,
  onChoose,
}: {
  open: boolean
  collectionName: string
  documents: BinderDocumentOption[]
  onOpenChange: (open: boolean) => void
  onChoose: (documentId: string) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px]" data-add-documents-dialog="true">
        <DialogHeader>
          <DialogTitle>Add to {collectionName}</DialogTitle>
        </DialogHeader>
        <div className="max-h-72 space-y-1 overflow-auto py-2">
          {documents.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">Every binder document is already in this collection.</p>
          ) : (
            documents.map((doc) => (
              <button
                key={doc.id}
                type="button"
                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-overlay/5"
                data-collection-document-choice={doc.id}
                onClick={() => onChoose(doc.id)}
              >
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{doc.title}</span>
              </button>
            ))
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
