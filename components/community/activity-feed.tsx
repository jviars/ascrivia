"use client"

import Link from "next/link"
import { BookOpen, Flag, HandHeart, PartyPopper, Trophy } from "lucide-react"
import { BadgeMedal } from "@/components/community/badge-icon"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { EmptyNote } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { Button } from "@/components/ui/button"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { useCircleName } from "@/hooks/use-circle"
import { getCommunity } from "@/lib/cloud/client"
import type { ActivityView } from "@/lib/community/api"
import { getBadge } from "@/lib/community/badges"
import { formatRelativeTime } from "@/lib/community/text"
import { notifyFailure } from "@/lib/notify"
import { cn } from "@/lib/utils"

function ActivityLine({ view, circleName }: { view: ActivityView; circleName: string }) {
  const { event, actor, workTitle } = view
  const name = (
    <Link href={`/u/${actor.handle}`} className="font-semibold hover:underline">
      {view.canCheer ? actor.displayName : "You"}
    </Link>
  )
  switch (event.kind) {
    case "badge": {
      const badge = event.badgeId ? getBadge(event.badgeId) : null
      return (
        <>
          {name} earned <span className="font-semibold">{badge?.name ?? "a keepsake"}</span>
          {badge ? <span className="block text-xs text-muted-foreground">{badge.description}</span> : null}
        </>
      )
    }
    case "draft-complete":
      return (
        <>
          {name} finished a draft of <span className="font-semibold">{event.projectName ?? "a project"}</span>
        </>
      )
    case "published":
      return (
        <>
          {name} published{" "}
          {event.workId ? (
            <Link href={`/books/${event.workId}`} className="font-semibold hover:underline">
              {workTitle ?? "a book"}
            </Link>
          ) : (
            "a book"
          )}
        </>
      )
    case "joined":
      return (
        <>
          {name} joined <Link href="/community" className="font-semibold hover:underline">{circleName}</Link>
        </>
      )
    case "challenge-finished":
      return (
        <>
          {name} reached the goal of{" "}
          {event.challengeId ? (
            <Link href={`/challenges/${event.challengeId}`} className="font-semibold hover:underline">
              {event.challengeTitle ?? "a challenge"}
            </Link>
          ) : (
            "a challenge"
          )}
        </>
      )
    default:
      return name
  }
}

function ActivityIcon({ view }: { view: ActivityView }) {
  const { event } = view
  if (event.kind === "badge" && event.badgeId) return <BadgeMedal badgeId={event.badgeId} size="sm" />
  const Icon =
    event.kind === "published" ? BookOpen : event.kind === "draft-complete" ? Flag : event.kind === "challenge-finished" ? Trophy : HandHeart
  return (
    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-overlay/5">
      <Icon className="h-4 w-4" />
    </span>
  )
}

// What the circle has been up to, with a Cheer button. Cheering is how writers here keep each other going;
// for someone who has just joined, it's a hello.
export function ActivityFeed() {
  const celebrate = useBadgeCelebration()
  const circleName = useCircleName()
  const { data, error } = useCloudQuery(() => getCommunity().listActivity(), [], {
    collections: ["activity", "blocks", "users", "published"],
  })

  const cheer = async (eventId: string) => {
    try {
      await getCommunity().toggleCheer(eventId)
      celebrate()
    } catch (caught) {
      notifyFailure(caught)
    }
  }

  if (error) return <p className="text-sm text-destructive-text">{error.message}</p>
  if (data?.length === 0) {
    return (
      <EmptyNote icon={<PartyPopper className="h-6 w-6" />} title="Nothing to cheer for yet">
        When someone in {circleName} earns a keepsake, finishes a draft, or publishes, it shows up here.
      </EmptyNote>
    )
  }

  return (
    <ul className="divide-y divide-border/70">
      {data?.map((view) => {
        const cheerControl = view.canCheer ? (
          <Button
            variant="secondary"
            size="sm"
            className={cn("h-9 gap-1.5 px-3.5", view.cheered && "bg-brand-soft text-primary hover:bg-brand-soft/80 dark:bg-primary/20")}
            aria-pressed={view.cheered}
            onClick={() => void cheer(view.event.id)}
          >
            {view.event.kind === "joined" ? <HandHeart className="h-3.5 w-3.5" /> : <PartyPopper className="h-3.5 w-3.5" />}
            {view.event.kind === "joined" ? (view.cheered ? "Said hello" : "Say hello") : view.cheered ? "Cheered" : "Cheer"}
            {view.cheerCount > 0 ? <span className="tabular-nums opacity-70">· {view.cheerCount}</span> : null}
          </Button>
        ) : view.cheerCount > 0 ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <PartyPopper className="h-3.5 w-3.5" />
            {view.cheerCount}
          </span>
        ) : null
        return (
          <li key={view.event.id} className="flex items-center gap-3.5 py-3.5">
            <Link href={`/u/${view.actor.handle}`} aria-hidden="true" tabIndex={-1}>
              <UserAvatar user={view.actor} />
            </Link>
            <div className="min-w-0 flex-1 text-[14.5px] leading-snug">
              <ActivityLine view={view} circleName={circleName} />
              <p className="mt-1 text-xs text-muted-foreground">{formatRelativeTime(view.event.createdAt)}</p>
              {/* On phones the Cheer button sits under the line, so the line keeps the width. */}
              {cheerControl ? <div className="mt-2 sm:hidden">{cheerControl}</div> : null}
            </div>
            <ActivityIcon view={view} />
            {cheerControl ? <div className="hidden sm:block">{cheerControl}</div> : null}
          </li>
        )
      })}
    </ul>
  )
}
