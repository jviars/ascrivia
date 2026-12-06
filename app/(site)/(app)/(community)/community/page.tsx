"use client"

import { useEffect, useState } from "react"
import { MessagesSquare, Search, X } from "lucide-react"
import { CircleSidebar } from "@/components/circle/sidebar"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { ComposerPrompt, ThreadCard, ThreadComposerDialog, ThreadFeed } from "@/components/community/threads"
import { Input } from "@/components/ui/input"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { formatCount } from "@/lib/community/text"

const useDebounced = (value: string, delay = 300) => {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value.trim()), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return settled
}

// The circle's board: its threads, newest first, with who's here, the next sprints and the circle's
// pages beside them.
export default function CirclePage() {
  const circleName = useCircleName()
  const [composerOpen, setComposerOpen] = useState(false)
  const [query, setQuery] = useState("")
  const search = useDebounced(query)
  const { data: detail } = useCloudQuery(() => getCommunity().getCircle(), [], { collections: ["groups", "users"] })
  const { data: pinned } = useCloudQuery(() => getCommunity().listPinnedThreads(), [], { collections: ["threads"] })
  const members = detail?.memberCount

  return (
    <div className="mx-auto max-w-[1120px]">
      <PageHeader
        title={circleName}
        eyebrow={members ? `${formatCount(members)} ${members === 1 ? "writer" : "writers"}` : undefined}
        description={detail?.circle.description || "Say hello, share a win, ask a question, or put up pages you’d like eyes on."}
      />
      <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <ComposerPrompt onOpen={() => setComposerOpen(true)} placeholder={`Start a thread in ${circleName}`} />
          <label className="relative block">
            <span className="sr-only">Search the board</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={query} placeholder="Search the board" className="min-h-11 rounded-full pl-9 pr-10" onChange={(event) => setQuery(event.target.value)} />
            {query ? (
              <button
                type="button"
                className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </label>
          {pinned && pinned.length > 0 && !search ? (
            <section aria-label="Pinned threads" className="flex flex-col gap-3">
              {pinned.map((view) => (
                <ThreadCard key={view.thread.id} view={view} />
              ))}
            </section>
          ) : null}
          <ThreadFeed
            search={search}
            hidePinned
            empty={
              <EmptyNote icon={<MessagesSquare className="h-6 w-6" />} title="The board is quiet">
                Start the first thread: say hello, or share what you’re working on.
              </EmptyNote>
            }
          />
        </div>
        <CircleSidebar />
      </div>
      <ThreadComposerDialog open={composerOpen} onOpenChange={setComposerOpen} />
    </div>
  )
}
