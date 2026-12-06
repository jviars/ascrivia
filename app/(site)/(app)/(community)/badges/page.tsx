"use client"

import { useEffect, useState } from "react"
import { BadgeMedal, KEEPSAKE_RIBBON } from "@/components/community/badge-icon"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { PageHeader } from "@/components/community/community-shell"
import { GoalBar } from "@/components/lamplight"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { BADGE_CATEGORY_LABELS, BADGES, badgeProgress, getBadge, type BadgeCategory } from "@/lib/community/badges"
import { cn } from "@/lib/utils"

const CATEGORIES: BadgeCategory[] = ["milestone", "habit", "community", "generosity"]

// A small bookmark ribbon the medal hangs from.
function Ribbon({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("block h-[22px] w-[18px] [clip-path:polygon(0_0,100%_0,100%_100%,50%_72%,0_100%)]", className)}
      style={{ backgroundColor: color }}
    />
  )
}

export default function BadgesPage() {
  const celebrate = useBadgeCelebration()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { data: stats } = useCloudQuery(() => getCommunity().getMyStats(), [], {
    collections: ["projects", "badgeAwards", "threads", "sprints", "readerComments", "activity", "published", "shares", "workNotes"],
  })
  const { data: awards } = useCloudQuery(() => getCommunity().listAwards(), [], { collections: ["badgeAwards"] })

  useEffect(() => {
    celebrate()
  }, [celebrate])

  const earnedAt = new Map((awards ?? []).map((award) => [award.badgeId, award.earnedAt]))
  const total = BADGES.length
  // Open on the newest keepsake, or the closest one to earning.
  const newest = [...(awards ?? [])].sort((left, right) => right.earnedAt.localeCompare(left.earnedAt))[0]?.badgeId
  const selected = getBadge(selectedId ?? newest ?? BADGES[0].id) ?? BADGES[0]
  const selectedEarned = earnedAt.has(selected.id)
  const selectedHidden = selected.secret && !selectedEarned
  const selectedProgress = stats ? badgeProgress(selected, stats) : 0
  const selectedDetail = stats ? selected.progress(stats) : null

  return (
    <div className="mx-auto flex max-w-[1180px] flex-wrap items-start gap-8">
      <div className="flex min-w-0 flex-[2_1_560px] flex-col gap-8">
        <PageHeader
          title="Keepsakes"
          description={`Little markers for showing up, finishing things and helping other writers. ${earnedAt.size} of ${total} so far. They count days you showed up and words you typed here (not pasted or imported), so revising never costs you one.`}
        />
        {CATEGORIES.map((category) => {
          const badges = BADGES.filter((badge) => badge.category === category)
          const earnedCount = badges.filter((badge) => earnedAt.has(badge.id)).length
          return (
            <section key={category} aria-labelledby={`keepsakes-${category}`}>
              <div className="mb-4 flex items-baseline justify-between gap-3 border-b border-border pb-2">
                <h2 id={`keepsakes-${category}`} className="font-serif text-2xl font-medium">
                  {BADGE_CATEGORY_LABELS[category]}
                </h2>
                <span className="text-[13px] text-muted-foreground">
                  {earnedCount} of {badges.length}
                </span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-x-3 gap-y-5">
                {badges.map((badge) => {
                  const earned = earnedAt.has(badge.id)
                  const hidden = badge.secret && !earned
                  const progress = stats ? badgeProgress(badge, stats) : 0
                  return (
                    <button
                      key={badge.id}
                      type="button"
                      aria-pressed={selected.id === badge.id}
                      onClick={() => setSelectedId(badge.id)}
                      className={cn(
                        "group flex flex-col items-center gap-2 rounded-2xl px-1.5 pb-3 pt-2.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected.id === badge.id ? "bg-card shadow-[0_0_0_1px_hsl(var(--border))]" : "hover:bg-card/60",
                      )}
                    >
                      <span className="flex flex-col items-center transition-transform duration-200 group-hover:-translate-y-0.5 motion-reduce:transform-none">
                        <Ribbon color={earned ? KEEPSAKE_RIBBON[badge.category] : "hsl(var(--input))"} className="-mb-1.5" />
                        <BadgeMedal badgeId={badge.id} earned={earned} size="lg" className={cn(earned && "shadow-[0_8px_16px_-10px_rgb(40_25_10/0.5)]")} />
                      </span>
                      <span className={cn("text-[13.5px] font-semibold leading-tight", !earned && "text-muted-foreground")}>{hidden ? "A secret" : badge.name}</span>
                      {!earned && !hidden && progress > 0 ? <GoalBar value={progress * 100} goal={100} tone="sage" className="h-1 w-[70%]" /> : null}
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>

      <aside
        aria-live="polite"
        aria-label="Keepsake details"
        className="flex min-w-0 flex-[1_1_300px] flex-col items-center gap-3 rounded-[22px] bg-card px-7 py-8 text-center shadow-[0_0_0_1px_hsl(var(--border)),0_20px_40px_-28px_rgb(60_40_20/0.4)] lg:sticky lg:top-8 lg:max-w-[360px]"
      >
        <span className="flex flex-col items-center">
          <Ribbon color={selectedEarned ? KEEPSAKE_RIBBON[selected.category] : "hsl(var(--input))"} className="-mb-2.5 h-10 w-[30px]" />
          <BadgeMedal badgeId={selected.id} earned={selectedEarned} size="lg" className="h-[120px] w-[120px] ring-[3px] [&_svg]:h-12 [&_svg]:w-12" />
        </span>
        <div className="mt-1 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">{BADGE_CATEGORY_LABELS[selected.category]}</div>
        <h2 className="font-serif text-[1.9rem] font-medium leading-tight">{selectedHidden ? "A secret keepsake" : selected.name}</h2>
        <p className="text-[15px] text-foreground/85">
          {selectedHidden ? "Some keepsakes only show themselves once you’ve found them." : selected.description}
        </p>
        <p className="text-sm text-muted-foreground">
          {selectedEarned
            ? `Earned ${new Date(earnedAt.get(selected.id) ?? "").toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}`
            : selectedHidden
              ? "Keep writing. You’ll know it when it happens."
              : selectedDetail
                ? `${selectedDetail.current.toLocaleString()} of ${selectedDetail.target.toLocaleString()} · ${Math.round(selectedProgress * 100)}% of the way there`
                : "Not yet. It’ll be here when you’re ready."}
        </p>
        {!selectedEarned && !selectedHidden && selectedDetail ? <GoalBar value={selectedProgress * 100} goal={100} tone="sage" className="w-full" /> : null}
      </aside>
    </div>
  )
}
