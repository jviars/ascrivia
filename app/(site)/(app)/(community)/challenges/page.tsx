"use client"

import { useState } from "react"
import { Flag, Plus } from "lucide-react"
import { ChallengeCard, CreateChallengeDialog, localStatus, useChallengeSync } from "@/components/community/challenges"
import { EmptyNote, PageHeader, SectionTitle } from "@/components/community/community-shell"
import { Button } from "@/components/ui/button"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { ChallengeView } from "@/lib/community/api"

function Shelf({ title, views }: { title: string; views: ChallengeView[] }) {
  if (views.length === 0) return null
  return (
    <section>
      <SectionTitle>{title}</SectionTitle>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-5">
        {views.map((view) => (
          <ChallengeCard key={view.challenge.id} view={view} />
        ))}
      </div>
    </section>
  )
}

export default function ChallengesPage() {
  const [createOpen, setCreateOpen] = useState(false)
  useChallengeSync()
  const { data, error } = useCloudQuery(() => getCommunity().listChallenges(), [], {
    collections: ["challenges", "challengeEntries", "users", "blocks"],
  })

  const views = data ?? []
  const over = views.filter((view) => localStatus(view.challenge) === "ended")
  const mine = views.filter((view) => view.mine && !over.includes(view))
  const open = views.filter((view) => !view.mine && !over.includes(view))

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-10">
      <PageHeader
        title="Challenges"
        description="Take on a goal with the others in the circle between two dates. Words you type in the editor count themselves (pasted or imported words don’t), and cutting words during revision never costs you progress."
        actions={
          <Button variant="bookcloth" className="rounded-xl" onClick={() => setCreateOpen(true)}>
            <Plus />
            Start a challenge
          </Button>
        }
      />
      {error ? <p className="text-sm text-destructive-text">{error.message}</p> : null}
      {data && views.length === 0 ? (
        <EmptyNote icon={<Flag className="h-6 w-6" />} title="No challenges yet">
          Start one and the others in the circle can join you.
        </EmptyNote>
      ) : null}
      <Shelf title="You’re in" views={mine} />
      <Shelf title="Open to join" views={open} />
      <Shelf title="Finished" views={over} />
      <CreateChallengeDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  )
}
