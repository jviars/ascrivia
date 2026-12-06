"use client"

// A classic in a grid, beside writers' books: its cover, title, author and genres.

import Link from "next/link"
import { WorkCover } from "@/components/community/work-cover"
import { coverColorFor } from "@/components/lamplight"
import { classicCoverSrcSet, classicCoverUrl, classicPath, type ClassicSummary } from "@/lib/classics/catalog"

// Standard Ebooks' cover, or a typeset one when its painting isn't free everywhere. `sizes` is how wide
// it's shown, so the browser can choose between the two cover files.
export function ClassicCover({ classic, sizes, priority, className }: { classic: ClassicSummary; sizes: string; priority?: boolean; className?: string }) {
  return (
    <WorkCover
      className={className}
      title={classic.title}
      authorName={classic.author}
      coverColor={coverColorFor(classic.id)}
      coverMediaId={null}
      imageUrl={classicCoverUrl(classic)}
      imageSrcSet={classicCoverSrcSet(classic)}
      imageSizes={sizes}
      priority={priority}
    />
  )
}

export function ClassicCard({ classic }: { classic: ClassicSummary }) {
  return (
    <Link href={classicPath(classic)} className="group block min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4">
      <ClassicCover classic={classic} sizes="(min-width: 640px) 200px, 45vw" className="transition-transform group-hover:-translate-y-1" />
      <p className="mt-3 line-clamp-2 break-words text-[15px] font-semibold leading-snug">{classic.title}</p>
      <p className="truncate text-xs text-muted-foreground">{classic.author}</p>
      <p className="mt-1 truncate text-xs text-muted-foreground">{classic.genres.join(" · ")}</p>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className="rounded-full bg-overlay/[0.07] px-2 py-px font-medium">Classic</span>
        <span>{classic.wordCount.toLocaleString()} words</span>
      </p>
    </Link>
  )
}
