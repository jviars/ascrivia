"use client"

// One page against one of its snapshots, side by side and paragraph by paragraph (Plus), opened from
// the History panel. The panel's own word-by-word view stays for everyone.

import { useMemo } from "react"
import { CompareColumns } from "@/components/drafts/compare-columns"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { comparePages } from "@/lib/draft-compare"
import type { DocumentSnapshot } from "@/lib/project-types"

interface PageCompareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  snapshot: DocumentSnapshot | null
  currentHtml: string
  onRestore?: () => void
}

export function PageCompareDialog({ open, onOpenChange, title, snapshot, currentHtml, onRestore }: PageCompareDialogProps) {
  const result = useMemo(() => (open && snapshot ? comparePages(snapshot.content, currentHtml) : null), [open, snapshot, currentHtml])
  const taken = snapshot ? new Date(snapshot.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(92dvh,860px)] w-[calc(100%-1rem)] max-w-[1100px] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 pb-3 pt-5 text-left">
          <DialogTitle className="font-serif text-[1.4rem] font-medium">{title}</DialogTitle>
          <DialogDescription>
            {snapshot ? `The snapshot from ${taken}${snapshot.note ? ` (“${snapshot.note}”)` : ""} beside the page as it is now.` : "Choose a snapshot in History."}
            {result && !result.identical ? ` ${result.paragraphsChanged} ${result.paragraphsChanged === 1 ? "paragraph" : "paragraphs"} differ · +${result.wordsAdded} / −${result.wordsRemoved} words.` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto bg-card px-5 py-4">
          {result ? (
            result.identical ? (
              <p className="py-10 text-center text-sm text-muted-foreground">The page hasn&rsquo;t changed since this snapshot.</p>
            ) : (
              <CompareColumns result={result} leftLabel={`Snapshot · ${taken}`} rightLabel="Now" />
            )
          ) : null}
        </div>
        {onRestore && snapshot && result && !result.identical ? (
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                onRestore()
                onOpenChange(false)
              }}
            >
              Restore this snapshot
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
