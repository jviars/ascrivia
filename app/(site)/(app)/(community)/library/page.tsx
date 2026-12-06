"use client"

import { Suspense, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Library } from "lucide-react"
import { BookCard, BookGrid } from "@/components/community/book-card"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { LibraryTabs } from "@/components/community/library-tabs"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { countGenres } from "@/lib/community/genres"
import { formatRelativeTime } from "@/lib/community/text"
import { cn } from "@/lib/utils"

const FILTERS = { newest: "Newest", following: "Following" } as const
type Filter = keyof typeof FILTERS

// Books the reader follows, and books by writers they follow, newest chapter first.
function FollowingShelf() {
  const { data, error } = useCloudQuery(() => getCommunity().listFollowedBooks(), [], { collections: ["follows", "published", "users", "blocks"] })
  if (error) return <p className="text-sm text-destructive-text">{error.message}</p>
  if (!data) return null
  if (data.works.length === 0 && data.writers.length === 0) {
    return (
      <EmptyNote icon={<Library className="h-6 w-6" />} title="Nothing followed yet">
        Follow a book from its page, or a writer from theirs, and their new chapters show up here.
      </EmptyNote>
    )
  }
  return (
    <div className="space-y-8">
      {data.writers.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-sm text-muted-foreground">Writers you follow</span>
          {data.writers.map((writer) => (
            <Link
              key={writer.id}
              href={`/u/${writer.handle}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-medium shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-secondary"
            >
              <UserAvatar user={writer} size="xs" />
              {writer.displayName}
            </Link>
          ))}
        </div>
      ) : null}
      {data.works.length === 0 ? (
        <p className="text-sm text-muted-foreground">The writers you follow haven’t published anything you can read yet.</p>
      ) : (
        <BookGrid>
          {data.works.map((work) => (
            <BookCard
              key={work.id}
              work={work}
              note={work.newChapters.length > 0 ? `New: ${work.newChapters[0].title} · ${formatRelativeTime(work.newChapters[0].at)}` : undefined}
            />
          ))}
        </BookGrid>
      )}
    </div>
  )
}

export default function LibraryPage() {
  return (
    <Suspense fallback={null}>
      <LibraryShelves />
    </Suspense>
  )
}

function LibraryShelves() {
  const circle = useCircleName()
  const shelf = useSearchParams().get("shelf")
  const [filter, setFilter] = useState<Filter>(shelf === "following" ? "following" : "newest")
  const [genre, setGenre] = useState<string | null>(null)
  const { data: works, error } = useCloudQuery(() => getCommunity().listLibrary({ genre }), [genre], {
    collections: ["published", "blocks", "users"],
    enabled: filter !== "following",
  })
  const { data: allWorks } = useCloudQuery(() => getCommunity().listLibrary(), [], { collections: ["published"] })
  const { data: shared } = useCloudQuery(() => getCommunity().listSharedWithMe(), [], { collections: ["shares", "projects", "users", "blocks"] })
  const genres = countGenres(allWorks ?? [])
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right))

  return (
    <div>
      <PageHeader title="Library" description={`${circle}’s shelf: books the writers here have published, and the classics. Leave a note for the author when one stays with you.`} />
      <LibraryTabs sharedCount={shared?.length} />
      <div className="mb-7 flex flex-wrap items-center gap-1.5">
        {(Object.keys(FILTERS) as Filter[]).map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={filter === entry}
            onClick={() => setFilter(entry)}
            className={cn(
              "min-h-11 rounded-full px-3.5 text-sm",
              filter === entry ? "bg-foreground font-semibold text-background" : "font-medium text-foreground shadow-[inset_0_0_0_1px_hsl(var(--input))] hover:bg-secondary",
            )}
          >
            {FILTERS[entry]}
          </button>
        ))}
        {genres.length > 0 && filter !== "following" ? <span className="mx-2 h-5 w-px bg-border" aria-hidden="true" /> : null}
        {(filter === "following" ? [] : genres).map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={genre === entry}
            onClick={() => setGenre(genre === entry ? null : entry)}
            className={cn(
              "min-h-11 rounded-full px-3 text-[13px]",
              genre === entry ? "bg-brand-soft font-semibold text-primary dark:bg-primary/20" : "text-muted-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:text-foreground",
            )}
          >
            {entry}
          </button>
        ))}
      </div>
      {filter === "following" ? (
        <FollowingShelf />
      ) : error ? (
        <p className="text-sm text-destructive-text">{error.message}</p>
      ) : works?.length === 0 ? (
        <EmptyNote icon={<Library className="h-6 w-6" />} title="No books here yet">
          {genre ? "Nothing on the shelf matches that genre." : "When someone in the circle publishes a book, it goes on this shelf. To put yours here, open a project and choose Publish."}
        </EmptyNote>
      ) : (
        <BookGrid>
          {works?.map((work) => (
            <BookCard key={work.id} work={work} />
          ))}
        </BookGrid>
      )}
    </div>
  )
}
