"use client"

// Settings → Apps: the extra things a circle can do (email, chat, backups, feeds, writing tools), as a grid by
// category, and one app's page when ?app=<id> is set. Every app is off until the owner turns it on, and each says
// what it sends and where. Everyone in the circle can look; only the owner changes anything. Circle apps are the
// owner's to set up for everyone; personal apps the owner makes available and each writer turns on for
// themselves (components/settings/apps/ has the pages, lib/apps/registry.ts the apps).

import { useEffect, useRef } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Panel } from "@/components/community/community-shell"
import { AppIcon } from "@/components/settings/apps/app-icon"
import { AppPage } from "@/components/settings/apps/app-page"
import { AppChip } from "@/components/settings/apps/parts"
import { Button } from "@/components/ui/button"
import { useApps } from "@/hooks/use-apps"
import { APP_CATEGORIES, appDef, appsIn, isAppId, needsLine } from "@/lib/apps/registry"
import type { AppsReply } from "@/lib/apps/views"

function Grid({ reply }: { reply: AppsReply }) {
  const owner = reply.role === "owner"
  const states = new Map(reply.apps.map((app) => [app.id, app]))
  return (
    <div className="space-y-8">
      <p className="max-w-prose text-[15px] leading-relaxed text-muted-foreground">
        {owner
          ? "Every app is off until you turn it on, and each says what it sends and where. Circle apps you set up for everyone. Personal apps you make available, and each writer turns them on for themselves."
          : "Every app is off until the circle’s owner turns it on, and each says what it sends and where. Only the owner changes them. Personal apps are yours to turn on or off once they’re available."}
      </p>
      {APP_CATEGORIES.map((category) => (
        <section key={category} aria-labelledby={`apps-${category}`} className="space-y-3">
          <h3 id={`apps-${category}`} className="px-1 text-[14.5px] font-semibold">
            {category}
          </h3>
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
            {appsIn(category).map((def) => {
              const state = states.get(def.id)
              if (!state) return null
              return (
                <li key={def.id}>
                  <Link
                    href={`/settings?tab=apps&app=${def.id}`}
                    replace
                    scroll={false}
                    className="flex h-full min-h-11 gap-3 rounded-[20px] border border-border/80 bg-card p-4 transition-colors hover:bg-overlay/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <AppIcon id={def.id} size="md" />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="flex items-start justify-between gap-x-2">
                        <span className="min-w-0 text-sm font-semibold">{def.name}</span>
                        <span className="shrink-0">
                          <AppChip def={def} state={state} owner={owner} />
                        </span>
                      </span>
                      <span className="block text-[13px] leading-snug text-muted-foreground">{def.summary}</span>
                      {needsLine(def) ? <span className="block text-[12.5px] font-medium leading-snug text-muted-foreground">{needsLine(def)}</span> : null}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

export default function AppsSection() {
  const params = useSearchParams()
  const { reply, reload, set } = useApps()
  const wanted = params.get("app")
  const first = useRef(true)
  const top = useRef<HTMLDivElement>(null)

  // Going between the grid and an app's page puts the person at the top of it. Not on arrival.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    top.current?.scrollIntoView({ block: "start" })
  }, [wanted])

  if (reply === undefined) {
    return (
      <div className="space-y-3" aria-hidden="true">
        <div className="h-24 animate-pulse rounded-2xl bg-overlay/5" />
        <div className="h-40 animate-pulse rounded-2xl bg-overlay/5" />
      </div>
    )
  }
  if (reply === null) {
    return (
      <Panel className="space-y-3">
        <p role="alert" className="text-sm text-destructive-text">
          Couldn’t read the circle’s apps just now.
        </p>
        <Button variant="outline" className="min-h-11" onClick={reload}>
          Try again
        </Button>
      </Panel>
    )
  }

  const state = isAppId(wanted) ? reply.apps.find((app) => app.id === wanted) : undefined
  return (
    <div ref={top} className="scroll-mt-24">
      {state ? <AppPage def={appDef(state.id)} state={state} canManage={reply.role === "owner"} set={set} reload={reload} /> : <Grid reply={reply} />}
    </div>
  )
}
