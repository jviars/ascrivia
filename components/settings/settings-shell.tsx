"use client"

// Settings, as one page: the sections down the left on a wide screen and along the top as a sideways strip
// on a phone, and the chosen one beside them. The chosen section lives in ?tab= (/settings?tab=people), so
// a link from the Desk or a note from Lucy lands on it. What each section is, and who sees it, is the
// registry in sections.ts; this file knows nothing about any one of them.

import { createElement, lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Lock, Search } from "lucide-react"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { Input } from "@/components/ui/input"
import {
  canSeeSection,
  DEFAULT_SECTION,
  findSections,
  sectionById,
  SECTIONS,
  SETTINGS_GROUPS,
  type SettingsSectionDef,
} from "@/components/settings/sections"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { markGuideQuietly } from "@/lib/auth/getting-started"
import { getCommunity } from "@/lib/cloud/client"
import { VISIT_MARKS } from "@/lib/getting-started"
import { cn } from "@/lib/utils"

// Each section's component is fetched the first time it is opened, then kept.
const VIEWS: Record<string, ComponentType> = Object.fromEntries(SECTIONS.map((section) => [section.id, lazy(section.load)]))

const WHO_FOR: Record<SettingsSectionDef["audience"], string> = {
  everyone: "",
  manage: "This part of Settings is for the circle’s owner and co-owners. If something needs changing, ask them.",
  owner: "This part of Settings is for the circle’s owner. If something needs changing, ask them.",
}

function SectionLoading() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <div className="h-24 animate-pulse rounded-2xl bg-overlay/5" />
      <div className="h-40 animate-pulse rounded-2xl bg-overlay/5" />
    </div>
  )
}

// Settings → Email is the Email app's page now; old links and bookmarks still land there.
const MOVED: Record<string, string> = { email: "/settings?tab=apps&app=email" }

export function SettingsShell() {
  const router = useRouter()
  const params = useSearchParams()
  const { data: access } = useCloudQuery(() => getCommunity().getMyAccess(), [], { collections: ["users", "siteRoles"] })
  const [query, setQuery] = useState("")
  const navRef = useRef<HTMLElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)

  // Until the circle says who this is, show the sections everyone has and hold back any "for the owner" notice.
  const known = access !== undefined
  const role = access?.role ?? null
  const tab = params.get("tab")
  const moved = tab ? MOVED[tab] : undefined
  const active = sectionById(moved ? "apps" : tab) ?? sectionById(DEFAULT_SECTION)!
  const allowed = canSeeSection(active, role)
  const listed = useMemo(() => findSections(query, role), [query, role])

  useEffect(() => {
    if (moved) router.replace(moved, { scroll: false })
  }, [moved, router])

  // Opening Apps or Appearance ticks the matching step on the desk's Getting started list.
  useEffect(() => {
    const marks = VISIT_MARKS[active.id]
    if (marks && allowed) markGuideQuietly(marks)
  }, [active.id, allowed])

  // On phones the sections scroll sideways; keep the current one in view.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      navRef.current?.querySelector<HTMLElement>(".settings-nav-item[aria-current='page']")?.scrollIntoView({ block: "nearest", inline: "nearest" })
    })
    return () => cancelAnimationFrame(frame)
  }, [active.id, known])

  // Choosing a section moves focus to its title, so a screen reader hears where it landed. Not on arrival.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    titleRef.current?.focus({ preventScroll: true })
  }, [active.id])

  const group = SETTINGS_GROUPS.find((entry) => entry.id === active.group)

  return (
    <div className="mx-auto max-w-[1040px]">
      <PageHeader
        title="Settings"
        description="Your account and how Ascrivia looks for you. The owner and co-owners also look after the circle from here."
      />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-8">
        <aside className="sticky top-0 z-20 -mx-4 border-b border-border/70 bg-background/95 px-4 py-2 backdrop-blur sm:top-8 sm:z-auto sm:mx-0 sm:w-56 sm:shrink-0 sm:self-start sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
          <label className="relative mb-3 hidden sm:block">
            <span className="sr-only">Find a setting</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={query}
              placeholder="Find a setting"
              className="min-h-11 rounded-full pl-9"
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <nav ref={navRef} aria-label="Settings sections" className="settings-nav [&_.settings-nav-item]:min-h-11">
            {SETTINGS_GROUPS.map((entry) => {
              const items = listed.filter((section) => section.group === entry.id)
              if (items.length === 0) return null
              return (
                <div key={entry.id} className="settings-nav-group">
                  <p className="settings-nav-label">{entry.label}</p>
                  {items.map((section) => {
                    const Icon = section.icon
                    const current = section.id === active.id
                    return (
                      <Link
                        key={section.id}
                        href={`/settings?tab=${section.id}`}
                        replace
                        scroll={false}
                        aria-current={current ? "page" : undefined}
                        className={cn("settings-nav-item", current && "is-active")}
                        onClick={() => setQuery("")}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{section.label}</span>
                      </Link>
                    )
                  })}
                </div>
              )
            })}
            {listed.length === 0 ? <p className="px-3 py-2 text-sm text-muted-foreground">Nothing matches that.</p> : null}
          </nav>
        </aside>

        <div className="min-w-0 flex-1 pb-6">
          <header className="mb-6">
            {group && group.label !== active.label ? <p className="mb-1 text-sm text-muted-foreground">{group.label}</p> : null}
            <h2 ref={titleRef} tabIndex={-1} className="font-serif text-[1.9rem] font-medium leading-tight tracking-[-0.01em] outline-none sm:text-[2.1rem]">
              {active.label}
            </h2>
            <p className="mt-1.5 max-w-xl text-[15px] text-muted-foreground">{active.description}</p>
            <p className="mt-2.5">
              <span className="settings-badge">{active.affects}</span>
            </p>
          </header>
          {allowed ? (
            <div key={active.id} className="animate-[view-enter_var(--motion-base)_var(--ease-out)_both]">
              <Suspense fallback={<SectionLoading />}>{createElement(VIEWS[active.id])}</Suspense>
            </div>
          ) : known ? (
            <EmptyNote icon={<Lock className="h-6 w-6" aria-hidden="true" />} title="Not for everyone">
              {WHO_FOR[active.audience]}
            </EmptyNote>
          ) : (
            <SectionLoading />
          )}
        </div>
      </div>
    </div>
  )
}
