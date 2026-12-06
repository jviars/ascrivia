"use client"

import Link from "next/link"
import { BookOpen, MessageSquareQuote, PenLine } from "lucide-react"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { LibraryTabs } from "@/components/community/library-tabs"
import { UserAvatar } from "@/components/community/user-avatar"
import { BookCover, coverColorFor } from "@/components/lamplight"
import { Button } from "@/components/ui/button"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { formatRelativeTime } from "@/lib/community/text"

export default function SharedWithMePage() {
  const { data, error } = useCloudQuery(() => getCommunity().listSharedWithMe(), [], { collections: ["shares", "projects", "users", "blocks"] })

  return (
    <div>
      <PageHeader title="Library" description="Manuscripts friends in the circle trusted you with, books the writers here have published, and the classics." />
      <LibraryTabs sharedCount={data?.length} />
      {data && data.length > 0 ? (
        <p className="-mt-2 mb-6 text-[15px] text-muted-foreground">
          These are drafts. Be kind, be specific, and say what you loved as well as what snagged. You read the latest saved version, so come back as it grows.
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive-text">{error.message}</p> : null}
      {data?.length === 0 ? (
        <EmptyNote icon={<BookOpen className="h-6 w-6" />} title="Nothing shared with you yet">
          When someone in the circle shares a manuscript with you, it appears here.
        </EmptyNote>
      ) : (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-5 p-0">
          {data?.map((entry) => (
            <li key={entry.shareId} className="flex gap-5 rounded-[20px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))]">
              <BookCover size="sm" color={coverColorFor(entry.shareId)} className="!h-[124px] !w-[84px]" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                  <UserAvatar user={entry.owner} size="xs" />
                  <span className="truncate">
                    {entry.owner.displayName} · {entry.chapterCount} {entry.chapterCount === 1 ? "chapter" : "chapters"}
                  </span>
                </div>
                <h2 className="truncate font-serif text-[22px] font-medium leading-tight">{entry.projectName}</h2>
                <p className="text-[13px] text-muted-foreground">Updated {formatRelativeTime(entry.updatedAt)}</p>
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1.5">
                  {entry.projectId ? (
                    <Button variant="bookcloth" size="sm" className="h-10 px-4" asChild>
                      <Link href={`/write/${entry.projectId}`}>{entry.role === "editor" ? "Open to edit" : "Write together"}</Link>
                    </Button>
                  ) : (
                    <Button variant="bookcloth" size="sm" className="h-10 px-4" asChild>
                      <Link href={`/read/${entry.shareId}`}>Start reading</Link>
                    </Button>
                  )}
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    {entry.role === "co-writer" || entry.role === "editor" ? (
                      <PenLine className="h-3.5 w-3.5" />
                    ) : entry.role === "commenter" ? (
                      <MessageSquareQuote className="h-3.5 w-3.5" />
                    ) : (
                      <BookOpen className="h-3.5 w-3.5" />
                    )}
                    {entry.role === "co-writer"
                      ? "You're a co-writer"
                      : entry.role === "editor"
                        ? "You're an editor: you suggest changes"
                        : entry.role === "commenter"
                          ? "You can leave notes"
                          : "You can read"}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
