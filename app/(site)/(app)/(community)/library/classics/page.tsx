"use client"

import { useState } from "react"
import { Library } from "lucide-react"
import { ClassicCard } from "@/components/classics/classic-card"
import { BookGrid } from "@/components/community/book-card"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { LibraryTabs } from "@/components/community/library-tabs"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { CLASSIC_GENRE_COUNTS, CLASSICS, CLASSICS_GENRE, rankClassics } from "@/lib/classics/catalog"
import { getCommunity } from "@/lib/cloud/client"
import { genreKey } from "@/lib/community/genres"
import { cn } from "@/lib/utils"

// With nothing asked for, the classics come a genre at a time, so the first row isn't all one kind of book.
const ALL_CLASSICS = rankClassics([]).rest

export default function ClassicsShelfPage() {
  const circle = useCircleName()
  const [genre, setGenre] = useState<string | null>(null)
  const { data: shared } = useCloudQuery(() => getCommunity().listSharedWithMe(), [], { collections: ["shares", "projects", "users", "blocks"] })
  const wanted = genre ? genreKey(genre) : null
  const shown = wanted ? ALL_CLASSICS.filter((classic) => classic.genres.some((entry) => genreKey(entry) === wanted)) : ALL_CLASSICS
  const genres = CLASSIC_GENRE_COUNTS.filter((entry) => genreKey(entry.name) !== genreKey(CLASSICS_GENRE))

  return (
    <div>
      <PageHeader
        title="Library"
        description={`${CLASSICS.length} classics from the public domain, free for everyone in ${circle} to read. Pick one up whenever you want a break from your own pages.`}
      />
      <LibraryTabs sharedCount={shared?.length} />
      <div className="mb-7 flex flex-wrap items-center gap-1.5">
        {genres.map((entry) => (
          <button
            key={entry.name}
            type="button"
            aria-pressed={genre === entry.name}
            onClick={() => setGenre(genre === entry.name ? null : entry.name)}
            className={cn(
              "min-h-11 rounded-full px-3 text-[13px]",
              genre === entry.name ? "bg-brand-soft font-semibold text-primary dark:bg-primary/20" : "text-muted-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:text-foreground",
            )}
          >
            {entry.name}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <EmptyNote icon={<Library className="h-6 w-6" />} title="No classics here">
          Nothing matches that genre. Choose another, or clear it to see them all.
        </EmptyNote>
      ) : (
        <BookGrid>
          {shown.map((classic) => (
            <ClassicCard key={classic.id} classic={classic} />
          ))}
        </BookGrid>
      )}
    </div>
  )
}
