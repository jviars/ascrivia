"use client"

// A Library book's cover: a published book's picture, or an upload's own (or a typeset one in a color of
// its own).

import { WorkCover } from "@/components/community/work-cover"
import { coverColorFor } from "@/components/lamplight"
import type { LibraryItem } from "@/lib/library-view"

export function LibraryCover({ item, coverId, className }: { item: LibraryItem; coverId?: string | null; className?: string }) {
  return (
    <WorkCover
      className={className}
      title={item.title}
      authorName={item.author}
      coverColor={item.work?.coverColor ?? coverColorFor(item.id)}
      coverMediaId={coverId !== undefined ? coverId : (item.work?.coverMediaId ?? item.upload?.coverId ?? null)}
    />
  )
}
