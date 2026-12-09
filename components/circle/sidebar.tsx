"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowLeftRight, BookOpen, CalendarClock, Feather, Timer, UserPlus, Users } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { PlanSprintDialog } from "@/components/community/sprints"
import { UserAvatar } from "@/components/community/user-avatar"
import { useCircleAccess } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { eventHref, groupPageHref } from "@/lib/community/groups"
import { SITE_ROLE_LABELS } from "@/lib/community/site"
import { cn } from "@/lib/utils"

// Who is in the circle, with a dot for the ones writing right now. The members list lives here and in
// Settings → People; there are no friend requests, because everyone in the circle is a friend.
export function CircleMembersPanel() {
  const { data: circle } = useCloudQuery(() => getCommunity().getCircle(), [], { collections: ["users"] })
  const { data: members } = useCloudQuery(() => getCommunity().listCircleMembers(), [], { collections: ["users", "siteRoles", "projects", "blocks"] })
  const count = circle?.memberCount ?? 0
  return (
    <Panel>
      <h2 className="mb-3 text-[15px] font-semibold">
        Members{count > 0 ? <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{count}</span> : null}
      </h2>
      {members && members.length === 0 ? (
        <p className="text-sm text-muted-foreground">It’s just you so far. Invite a friend and they’ll show up here.</p>
      ) : (
        <ul className="m-0 list-none space-y-0.5 p-0">
          {members?.map((member) => {
            const role = member.role ? SITE_ROLE_LABELS[member.role].label : null
            return (
              <li key={member.user.id}>
                <Link href={`/u/${member.user.handle}`} className="-mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-secondary">
                  <UserAvatar user={member.user} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold">{member.user.displayName}</span>
                      {role ? <span className="shrink-0 rounded-full bg-secondary px-1.5 py-px text-[11px] font-semibold text-foreground/75">{role}</span> : null}
                    </span>
                    {member.writingNow ? (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-ribbon-final" aria-hidden="true" />
                        <span className="truncate">Writing now{member.currentlyWriting ? ` · ${member.currentlyWriting.title}` : ""}</span>
                      </span>
                    ) : member.currentlyWriting ? (
                      <span className="block truncate text-xs text-muted-foreground">Working on {member.currentlyWriting.title}</span>
                    ) : null}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

// The circle's next sprints. Anyone in the circle can plan one.
export function CircleSprintsPanel() {
  const [planning, setPlanning] = useState(false)
  const { data } = useCloudQuery(() => getCommunity().listGroupEvents(), [], { collections: ["groupEvents", "eventRsvps"] })
  return (
    <Panel>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold">
          <Timer className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Sprints
        </h2>
        <button type="button" onClick={() => setPlanning(true)} className="inline-flex min-h-11 items-center text-xs font-semibold hover:underline sm:min-h-8">
          Plan one
        </button>
      </div>
      {data && data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Plan a time to write together. Whoever says they’re going gets a reminder just before it starts.</p>
      ) : (
        <ul className="m-0 list-none space-y-1 p-0">
          {data?.slice(0, 4).map((view) => (
            <li key={view.event.id}>
              <Link href={eventHref(view.event.id)} className="-mx-2 flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-secondary">
                <CalendarClock className={cn("mt-0.5 h-4 w-4 shrink-0", view.status === "live" ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{view.event.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {view.status === "live"
                      ? "Happening now"
                      : new Date(view.event.startsAt).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{" "}
                    · {view.event.minutes} min · {view.event.goingCount} going{view.going ? " · you’re in" : ""}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <PlanSprintDialog open={planning} onOpenChange={setPlanning} />
    </Panel>
  )
}

// The circle's own pages: a welcome, how it gives notes, a list of resources. Anyone can add one.
export function CirclePagesPanel() {
  const { data } = useCloudQuery(() => getCommunity().listGroupPages(), [], { collections: ["groupPages"] })
  return (
    <Panel>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold">
          <BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Pages
        </h2>
        <Link href={`${groupPageHref()}?new=1`} className="inline-flex min-h-11 items-center text-xs font-semibold hover:underline sm:min-h-8">
          Add a page
        </Link>
      </div>
      {data && data.pages.length === 0 ? (
        <p className="text-sm text-muted-foreground">A welcome, how you give each other notes, or a list of resources lives well here.</p>
      ) : (
        <ul className="m-0 list-none space-y-0.5 p-0">
          {data?.pages.map((page) => (
            <li key={page.slug}>
              <Link href={groupPageHref(page.slug)} className="-mx-2 flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-secondary">
                {page.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// Things to do with the circle's other writers: swap pages for notes, write a story together, read a book
// together.
export function CircleTogetherPanel() {
  const links = [
    { href: "/community/swaps", icon: ArrowLeftRight, label: "Critique swaps", note: "Read someone's pages, and they read yours" },
    { href: "/community/round-robin", icon: Feather, label: "Round-robin stories", note: "Write a story a passage at a time, blind" },
    { href: "/library/clubs", icon: Users, label: "Book clubs", note: "Read a book together, a chapter at a time" },
  ]
  return (
    <Panel>
      <h2 className="mb-2 text-[15px] font-semibold">Together</h2>
      <ul className="m-0 list-none space-y-1 p-0">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="-mx-2 flex min-h-11 items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-secondary">
              <link.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{link.label}</span>
                <span className="block text-xs text-muted-foreground">{link.note}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

// For the owner and co-owners: a way to bring a friend in.
export function CircleInviteNote() {
  const { admin } = useCircleAccess()
  if (!admin) return null
  return (
    <Panel className="bg-brand-soft/40 dark:bg-primary/10">
      <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold">
        <UserPlus className="h-4 w-4 text-primary" aria-hidden="true" />
        Invite a friend
      </h2>
      <p className="mt-1.5 text-sm text-foreground/85">Make a link, send it by text, and they can make an account here.</p>
      <Link href="/settings?tab=people" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold underline-offset-2 hover:underline">
        Make an invite link
      </Link>
    </Panel>
  )
}

// Everything beside the board: who's here, the next sprints, the circle's pages.
export function CircleSidebar() {
  return (
    <aside className="flex min-w-0 flex-col gap-5">
      <CircleMembersPanel />
      <CircleSprintsPanel />
      <CircleTogetherPanel />
      <CirclePagesPanel />
      <CircleInviteNote />
    </aside>
  )
}
