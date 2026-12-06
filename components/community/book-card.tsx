"use client"

// A published book in a grid: its cover, title and author, and either why it's there (a new chapter) or its genres.

import type { ReactNode } from "react"
import Link from "next/link"
import { Heart } from "lucide-react"
import { WorkCover } from "@/components/community/work-cover"
import type { WorkSummary } from "@/lib/community/api"
import { cn } from "@/lib/utils"

// "Fantasy", "Fantasy and Romance", "Fantasy, Romance, and Mystery".
export const joinGenres = (genres: string[]) => new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(genres)

// note replaces the genres line, for why the book is there (a new chapter, on the Following shelf).
export function BookCard({ work, note }: { work: WorkSummary; note?: ReactNode }) {
  return (
    <Link href={`/books/${work.id}`} className="group block min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4">
      <WorkCover
        className="transition-transform group-hover:-translate-y-1"
        title={work.title}
        authorName={work.author.displayName}
        coverColor={work.coverColor}
        coverMediaId={work.coverMediaId}
      />
      <p className="mt-3 line-clamp-2 break-words text-[15px] font-semibold leading-snug">{work.title}</p>
      <p className="truncate text-xs text-muted-foreground">{work.author.displayName}</p>
      {note ? (
        <p className="mt-1 line-clamp-2 break-words text-xs font-medium text-primary">{note}</p>
      ) : work.genres.length > 0 ? (
        <p className="mt-1 truncate text-xs text-muted-foreground">{work.genres.join(" · ")}</p>
      ) : null}
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {work.mode === "excerpt" ? <span className="rounded-full bg-overlay/[0.07] px-2 py-px font-medium">Excerpt</span> : null}
        <span className="inline-flex items-center gap-0.5">
          <Heart className={cn("h-3 w-3", work.hearted && "fill-current text-primary")} aria-hidden="true" />
          {work.heartCount}
          <span className="sr-only">{work.heartCount === 1 ? "heart" : "hearts"}</span>
        </span>
        <span>{work.wordCount.toLocaleString()} words</span>
      </p>
    </Link>
  )
}

export function BookGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-x-4 gap-y-8 sm:gap-x-6 sm:gap-y-9", className)}>{children}</div>
}
