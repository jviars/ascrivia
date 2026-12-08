"use client"

// A Library book's cover, whichever shelf it came from: a classic's picture, a published book's, or an
// upload's own (or a typeset one in a color of its own).

import { ClassicCover } from "@/components/classics/classic-card"
import { WorkCover } from "@/components/community/work-cover"
import { coverColorFor } from "@/components/lamplight"
import type { LibraryItem } from "@/lib/library-view"

export function LibraryCover({ item, coverId, sizes, className }: { item: LibraryItem; coverId?: string | null; sizes: string; className?: string }) {
  if (item.classic) return <ClassicCover classic={item.classic} sizes={sizes} className={className} />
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
