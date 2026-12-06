"use client"

// A challenge's page: its goal and dates, who's in it, and joining or leaving.

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Flag, Trash2 } from "lucide-react"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { challengeTiming, formatChallengeDates, localStatus, StatusPill, useChallengeSync } from "@/components/community/challenges"
import { EmptyNote, PageHeader, Panel, SectionTitle } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { UserText } from "@/components/community/user-text"
import { GoalBar } from "@/components/lamplight"
import { Button } from "@/components/ui/button"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { formatRelativeTime } from "@/lib/community/text"
import { notifyFailure } from "@/lib/notify"

export function ChallengePage({ id }: { id: string }) {
  const router = useRouter()
  const celebrate = useBadgeCelebration()
  const [busy, setBusy] = useState(false)
  const circleName = useCircleName()
  useChallengeSync()
  const { data: detail, error, loading } = useCloudQuery(() => getCommunity().getChallenge(id), [id], {
    collections: ["challenges", "challengeEntries", "users", "blocks"],
  })

  if (error) return <p className="text-sm text-destructive-text">{error.message}</p>
  if (!detail) {
    return loading ? null : (
      <EmptyNote icon={<Flag className="h-6 w-6" />} title="This challenge isn’t here">
        It may have been taken down.{" "}
        <Link href="/challenges" className="font-semibold underline">
          See all challenges
        </Link>
      </EmptyNote>
    )
  }

  const { challenge, mine } = detail
  const status = localStatus(challenge)
  const target = challenge.goal.target

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setBusy(true)
    try {
      await action()
    } catch (caught) {
      notifyFailure(caught, failure)
    } finally {
      setBusy(false)
    }
  }

  const join = () =>
    run(async () => {
      await getCommunity().joinChallenge(challenge.id)
      // Count words already written on the challenge's days.
      await getCommunity().syncChallengeProgress()
      celebrate()
    }, "Could not join the challenge.")

  return (
    <div className="mx-auto flex max-w-[1120px] flex-wrap items-start gap-8">
      <div className="flex min-w-0 flex-[2_1_520px] flex-col gap-8">
        <PageHeader
          eyebrow={circleName}
          title={challenge.title}
          description={
            <>
              {target.toLocaleString()} words · {formatChallengeDates(challenge)} · started by{" "}
              <Link href={`/u/${detail.host.handle}`} className="font-semibold text-foreground hover:underline">
                {detail.host.displayName}
              </Link>
            </>
          }
        />
        {challenge.description ? <UserText text={challenge.description} className="-mt-4 max-w-2xl text-[15px]" /> : null}

        <section aria-labelledby="participants-title">
          <SectionTitle>
            <span id="participants-title">
              {detail.participantCount} {detail.participantCount === 1 ? "writer" : "writers"} · {detail.totalWords.toLocaleString()} words together
            </span>
          </SectionTitle>
          {detail.participants.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody has joined yet.</p>
          ) : (
            <ol className="m-0 flex list-none flex-col gap-1 p-0">
              {detail.participants.map((participant) => (
                <li key={participant.user.id} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
                  <UserAvatar user={participant.user} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <Link href={`/u/${participant.user.handle}`} className="truncate text-sm font-semibold hover:underline">
                        {participant.user.displayName}
                      </Link>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {participant.finished ? "Reached the goal · " : ""}
                        {participant.words.toLocaleString()}
                      </span>
                    </div>
                    <GoalBar value={participant.words} goal={target} tone={participant.finished ? "sage" : "spine"} className="mt-1.5" />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 lg:sticky lg:top-8 lg:max-w-[360px]">
        <Panel className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <StatusPill status={status} />
            <span className="text-sm text-muted-foreground">{challengeTiming(challenge, status)}</span>
          </div>
          {mine ? (
            <div className="space-y-2">
              <div className="font-serif text-[2.6rem] font-medium leading-none tabular-nums">{mine.words.toLocaleString()}</div>
              <p className="text-sm text-muted-foreground">
                of {target.toLocaleString()} words{mine.finishedAt ? ". You reached the goal." : ""}
              </p>
              <GoalBar value={mine.words} goal={target} tone={mine.finishedAt ? "sage" : "accent"} className="h-2" />
              <p className="text-xs text-muted-foreground">
                Counts words you add in any of your projects between these dates. Updated {formatRelativeTime(mine.progressAt)}.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {status === "ended"
                ? "This challenge is over."
                : "Join and every word you add in any project between these dates counts, including words already written since it began."}
            </p>
          )}
          {status === "ended" ? null : mine ? (
            <Button variant="ghost" className="w-full" disabled={busy} onClick={() => void run(() => getCommunity().leaveChallenge(challenge.id), "Could not leave.")}>
              Leave the challenge
            </Button>
          ) : (
            <Button className="w-full" size="lg" disabled={busy} onClick={() => void join()}>
              Join the challenge
            </Button>
          )}
        </Panel>
        {detail.canManage ? (
          <Button
            variant="ghost"
            className="self-start text-muted-foreground"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (!window.confirm("Remove this challenge for everyone? Everyone’s words stay in their projects.")) return
                await getCommunity().deleteChallenge(challenge.id)
                router.push("/challenges")
              }, "Could not remove the challenge.")
            }
          >
            <Trash2 className="h-4 w-4" />
            Remove challenge
          </Button>
        ) : null}
      </aside>
    </div>
  )
}
