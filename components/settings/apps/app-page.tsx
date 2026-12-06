"use client"

// One app's page (/settings?tab=apps&app=<id>): what it does, what it sends and where, how it's doing, and then
// its own panel (components/settings/apps/<id>-panel.tsx) for setting it up. Everyone in the circle can open it;
// the owner changes it, everyone else reads it, and a writer turns a personal app on for themselves.

import { createElement, lazy, Suspense, useEffect, useRef, type ComponentType } from "react"
import Link from "next/link"
import { ArrowLeft, Send } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { AppIcon } from "@/components/settings/apps/app-icon"
import { AppChip, Problem } from "@/components/settings/apps/parts"
import { PANELS } from "@/components/settings/apps/panels"
import type { AppPanelProps } from "@/components/settings/apps/types"
import { Button } from "@/components/ui/button"
import { APP_IDS, needsLine, type AppDef } from "@/lib/apps/registry"
import type { AppState } from "@/lib/apps/views"
import { formatRelativeTime } from "@/lib/community/text"

// Each app's panel is fetched the first time its page is opened, then kept.
const VIEWS: Record<string, ComponentType<AppPanelProps>> = Object.fromEntries(APP_IDS.map((id) => [id, lazy(PANELS[id])]))

function Status({ def, state, canManage }: { def: AppDef; state: AppState; canManage: boolean }) {
  if (state.status === "error") {
    return canManage ? (
      <Problem>
        <span className="font-semibold">Needs attention.</span> {state.lastError ?? "It stopped working."}
      </Problem>
    ) : (
      <Problem>{def.name} isn’t working right now. The circle’s owner can see what went wrong.</Problem>
    )
  }
  if (canManage && state.on && state.lastRunAt) {
    return <p className="text-sm text-muted-foreground">Last worked {formatRelativeTime(state.lastRunAt)}.</p>
  }
  return null
}

export function AppPage({ def, state, canManage, set, reload }: AppPanelProps) {
  const AppPanel = VIEWS[def.id]
  const titleRef = useRef<HTMLHeadingElement>(null)

  // Opening an app moves focus to its name, so a screen reader hears where it landed.
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: false })
  }, [def.id])

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" className="-ml-3 min-h-11" asChild>
        <Link href="/settings?tab=apps" replace scroll={false}>
          <ArrowLeft aria-hidden="true" />
          All apps
        </Link>
      </Button>

      <header className="flex items-start gap-4">
        <AppIcon id={def.id} size="lg" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <h3 ref={titleRef} tabIndex={-1} className="font-serif text-2xl font-medium leading-tight outline-none">
            {def.name}
          </h3>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span>{def.category}</span>
            <span aria-hidden="true">·</span>
            <span>{def.kind === "personal" ? "Each writer turns it on for themselves" : def.alsoPersonal ? "The owner sets it up; each writer turns it on for themselves" : "The owner sets it up for everyone"}</span>
            {needsLine(def) ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{needsLine(def)}</span>
              </>
            ) : null}
          </p>
          <AppChip def={def} state={state} owner={canManage} />
        </div>
      </header>

      <div className="space-y-3">
        {def.about.map((paragraph) => (
          <p key={paragraph} className="max-w-prose text-[15px] leading-relaxed">
            {paragraph}
          </p>
        ))}
      </div>

      <Panel className="space-y-1.5 bg-overlay/[0.03]">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Send className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          What it sends, and where
        </h3>
        <p className="text-sm leading-relaxed">{def.sends}</p>
        <p className="text-xs text-muted-foreground">
          Nothing is sent while it’s off.{" "}
          <a href={def.docsHref} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
            Read more about it
          </a>
        </p>
      </Panel>

      <Status def={def} state={state} canManage={canManage} />

      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-overlay/5" aria-hidden="true" />}>
        {createElement(AppPanel, { def, state, canManage, set, reload })}
      </Suspense>
    </div>
  )
}
