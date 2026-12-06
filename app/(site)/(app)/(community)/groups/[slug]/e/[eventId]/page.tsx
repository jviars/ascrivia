"use client"

import { use, useState } from "react"
import Link from "next/link"
import { ArrowLeft, CalendarClock, Feather, Timer } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { formatClock, useNow } from "@/components/community/sprints"
import { UserAvatar } from "@/components/community/user-avatar"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity, getProjectStore } from "@/lib/cloud/client"
import { CIRCLE_HREF } from "@/lib/community/groups"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

export default function SprintPage({ params }: { params: Promise<{ slug: string; eventId: string }> }) {
  const { eventId } = use(params)
  const { status, user } = useSession()
  const now = useNow()
  const circleName = useCircleName()
  const [projectId, setProjectId] = useState("")
  const { data: detail, loading } = useCloudQuery(() => getCommunity().getGroupEvent(eventId), [eventId], { collections: ["groupEvents", "eventRsvps"] })
  const { data: projects } = useCloudQuery(() => getProjectStore().list(), [], { collections: ["projects"], enabled: status === "signed-in" })

  if (!detail) {
    return loading ? null : (
      <EmptyNote title="This sprint isn’t here">
        It may have been cancelled, or the link may be wrong.{" "}
        <Link href={CIRCLE_HREF} className="underline-offset-2 hover:underline">
          Back to {circleName}
        </Link>
      </EmptyNote>
    )
  }

  const { event } = detail
  const start = Date.parse(event.startsAt)
  const end = Date.parse(detail.endsAt)
  const status_ = event.cancelledAt ? "cancelled" : now < start ? "upcoming" : now < end ? "live" : "ended"
  const writable = (projects ?? []).filter((project) => !project.deletedAt)
  const chosen = projectId || writable[0]?.id || ""
  const soon = status_ === "live" || (status_ === "upcoming" && start - now < 15 * 60_000)
  const rsvp = (going: boolean) =>
    void getCommunity()
      .rsvpGroupEvent(event.id, going)
      .then(() => notifySuccess(going ? "You’re in. We’ll remind you just before it starts." : "You’re out of this one."))
      .catch((error: unknown) => notifyFailure(error))

  return (
    <div className="mx-auto max-w-[760px] space-y-5">
      <Link href={CIRCLE_HREF} className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        Back to {circleName}
      </Link>

      <article className="overflow-hidden rounded-[24px] bg-card shadow-[0_0_0_1px_hsl(var(--border))]">
        <div className={cn("px-6 py-7 sm:px-8", status_ === "live" ? "bg-spine text-spine-foreground" : "bg-secondary/60")}>
          <p className={cn("inline-flex items-center gap-1.5 text-sm font-semibold", status_ === "live" ? "text-spine-muted" : "text-muted-foreground")}>
            <Timer className="h-4 w-4" aria-hidden="true" />
            {status_ === "live" ? "Sprinting now" : status_ === "upcoming" ? "Sprint together" : status_ === "cancelled" ? "Cancelled" : "This sprint has ended"}
          </p>
          <h1 className="mt-1 font-serif text-[2.1rem] font-medium leading-tight">{event.title}</h1>
          <p className={cn("mt-1 text-sm", status_ === "live" ? "text-spine-muted" : "text-muted-foreground")}>
            {new Date(event.startsAt).toLocaleString(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })} · {event.minutes} minutes · planned by {detail.host.displayName}
          </p>
          {status_ === "upcoming" || status_ === "live" ? (
            <p className="mt-4 font-serif text-5xl tabular-nums" aria-live="polite">
              {status_ === "live" ? `${formatClock(end - now)} left` : start - now < 24 * 60 * 60_000 ? `Starts in ${formatClock(start - now)}` : `In ${Math.round((start - now) / (24 * 60 * 60_000))} days`}
            </p>
          ) : null}
        </div>
        <div className="space-y-4 px-6 py-5 sm:px-8">
          {event.description ? <p className="whitespace-pre-line text-[15px] leading-relaxed">{event.description}</p> : null}
          {status === "signed-in" && (status_ === "upcoming" || status_ === "live") ? (
            <div className="flex flex-wrap items-center gap-2">
              {detail.going ? (
                event.hostId !== user?.id ? (
                  <Button variant="outline" className="min-h-11" onClick={() => rsvp(false)}>
                    I can’t make it
                  </Button>
                ) : null
              ) : (
                <Button className="min-h-11" onClick={() => rsvp(true)}>
                  <CalendarClock />
                  I’m going
                </Button>
              )}
              {detail.canManage ? (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void getCommunity()
                      .cancelGroupEvent(event.id)
                      .then(() => notifySuccess("Cancelled. Everyone going was told."))
                      .catch((error: unknown) => notifyFailure(error))
                  }
                >
                  Cancel the sprint
                </Button>
              ) : null}
            </div>
          ) : null}
          {status === "signed-in" && soon && writable.length > 0 ? (
            <Panel className="space-y-3 bg-brand-soft/40 dark:bg-primary/10">
              <h2 className="text-[15px] font-semibold">Write with everyone</h2>
              <p className="text-sm text-muted-foreground">Open one of your projects and the sprint timer starts with everyone, ending when it ends. The words you type count on the board below.</p>
              <div className="flex flex-wrap gap-2">
                <Select value={chosen} onValueChange={setProjectId}>
                  <SelectTrigger className="w-64" aria-label="Project">
                    <SelectValue placeholder="Choose a project" />
                  </SelectTrigger>
                  <SelectContent>
                    {writable.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button asChild variant="bookcloth" className="min-h-11" disabled={!chosen}>
                  <Link href={`/write/${chosen}?sprint=${event.id}`}>
                    <Feather />
                    Open and sprint
                  </Link>
                </Button>
              </div>
            </Panel>
          ) : null}
        </div>
      </article>

      <Panel>
        <h2 className="mb-3 text-[15px] font-semibold">
          {detail.participants.length} {detail.participants.length === 1 ? "writer" : "writers"}
        </h2>
        {detail.participants.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody yet.</p>
        ) : (
          <ol className="m-0 list-none divide-y divide-border/70 p-0">
            {detail.participants.map((participant, index) => (
              <li key={participant.user.id} className="flex items-center gap-3 py-2">
                <span className="w-5 text-right text-sm tabular-nums text-muted-foreground">{participant.words !== null ? index + 1 : ""}</span>
                <UserAvatar user={participant.user} size="sm" />
                <Link href={`/u/${participant.user.handle}`} className="min-w-0 flex-1 truncate text-sm font-semibold hover:underline">
                  {participant.user.displayName}
                </Link>
                <span className="text-sm tabular-nums text-muted-foreground">{participant.words !== null ? `${participant.words.toLocaleString()} words` : status_ === "ended" ? "—" : "Going"}</span>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  )
}
