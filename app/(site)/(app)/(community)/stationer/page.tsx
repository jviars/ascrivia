"use client"

// The Stationer lists packs, every one of them free to use. Opening a pack shows the items inside it
// (stationer/[packId]). The kind chips narrow the list to packs that hold that kind of item; they never
// list items on their own.

import { Suspense, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Search } from "lucide-react"
import { AppPreview, useDeskLook } from "@/components/stationer/app-preview"
import { KIND_ICONS, KindTag, PackCard, PackTag, Ribbon, StationerHeader } from "@/components/stationer/parts"
import { useApplyPack } from "@/components/stationer/use-items"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  FEATURED_PACK_ID,
  ITEM_KIND_NAMES,
  ITEM_KIND_ORDER,
  STATIONER_PACKS,
  canUseAll,
  countWord,
  getStationerPack,
  packsContaining,
  type StationerItemKind,
  type StationerPack,
} from "@/lib/appearance/stationer"
import { cn } from "@/lib/utils"

type Shelf = "all" | StationerItemKind

const parseShelf = (value: string | null): Shelf => (value && (ITEM_KIND_ORDER as string[]).includes(value) ? (value as StationerItemKind) : "all")

const matches = (text: string, query: string) => text.toLowerCase().includes(query)

// The featured pack, drawn on the writer's own desk.
function Featured({ pack }: { pack: StationerPack }) {
  const applyPack = useApplyPack()
  const look = useDeskLook(pack.items.filter((item) => item.kind !== "typing" && item.kind !== "profile"))
  return (
    <section aria-labelledby="featured-title" className="flex flex-wrap overflow-hidden rounded-[22px] border border-border/80 bg-card">
      <Link href={`/stationer/${pack.id}`} tabIndex={-1} aria-hidden="true" className="relative flex min-w-0 flex-[1_1_520px] items-center bg-desk/60 p-4">
        <AppPreview look={look} className="rounded-xl shadow-[0_0_0_1px_hsl(var(--border)),0_20px_40px_-28px_rgb(30_15_5/0.5)]" />
      </Link>
      <div className="flex min-w-0 flex-[1_1_380px] flex-col justify-center gap-[18px] px-7 py-9 sm:px-10">
        <div className="flex flex-wrap items-center gap-2">
          <Ribbon>Featured</Ribbon>
          <PackTag pack={pack} />
        </div>
        <div className="flex flex-col gap-2">
          <h2 id="featured-title" className="font-serif text-[2.5rem] font-medium leading-[1.05]">
            {pack.name}
          </h2>
          <p className="text-base leading-relaxed text-muted-foreground">{pack.description}</p>
        </div>
        <ul className="m-0 flex list-none flex-col border-t border-border/70 p-0" aria-label={`Inside ${pack.name}`}>
          {pack.items.map((item) => (
            <li key={`${item.kind}-${item.name}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/70 py-2.5">
              <KindTag kind={item.kind} className="w-[132px]" />
              <strong className="min-w-0 text-[15px] font-semibold">{item.name}</strong>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {canUseAll(pack) ? (
            <Button type="button" size="lg" onClick={() => applyPack(pack)}>
              Use all {countWord(pack.items.length)}
            </Button>
          ) : null}
          <Button type="button" size="lg" variant="outline" asChild>
            <Link href={`/stationer/${pack.id}`}>See what’s inside</Link>
          </Button>
        </div>
      </div>
    </section>
  )
}

function PackShelf({
  id,
  title,
  note,
  packs,
  highlight,
}: {
  id: string
  title: string
  note: string
  packs: StationerPack[]
  highlight?: StationerItemKind | null
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id={id} className="font-serif text-[30px] font-medium">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-5">
        {packs.map((pack) => (
          <PackCard key={pack.id} pack={pack} highlight={highlight} />
        ))}
      </div>
    </section>
  )
}

function Catalogue() {
  const params = useSearchParams()
  const router = useRouter()
  const shelf = parseShelf(params.get("kind"))
  const [query, setQuery] = useState("")
  const needle = query.trim().toLowerCase()

  const pickShelf = (next: Shelf) => router.replace(next === "all" ? "/stationer" : `/stationer?kind=${next}`, { scroll: false })

  // Packs that hold the chosen kind and match the search, by the pack itself or anything in it.
  const found = useMemo(
    () =>
      (shelf === "all" ? STATIONER_PACKS : packsContaining(shelf)).filter(
        (pack) =>
          !needle ||
          matches(pack.name, needle) ||
          matches(pack.description, needle) ||
          pack.items.some((item) => matches(item.name, needle) || matches(ITEM_KIND_NAMES[item.kind].slot, needle)),
      ),
    [shelf, needle],
  )

  const featured = getStationerPack(FEATURED_PACK_ID)
  const chips: { id: Shelf; label: string; count: number }[] = [
    { id: "all", label: "All packs", count: STATIONER_PACKS.length },
    ...ITEM_KIND_ORDER.map((kind) => ({ id: kind, label: ITEM_KIND_NAMES[kind].label, count: packsContaining(kind).length })),
  ]
  const filtering = shelf !== "all" || Boolean(needle)
  const names = shelf === "all" ? null : ITEM_KIND_NAMES[shelf]

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-8">
      <StationerHeader
        eyebrow="Made by the Ascrivia studio"
        title="The Stationer"
        description="Packs for your desk and your profile: themes, companions, weather, typing sounds and profile looks, every one of them yours to use. Open a pack to see what’s inside. Everything in it works on its own, so your theme can come from one pack and your companion from another."
        active="packs"
      />

      <div className="flex flex-col gap-4">
        <label className="relative block max-w-[520px]">
          <span className="sr-only">Search the Stationer</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search packs and what’s in them"
            className="h-12 rounded-xl bg-card pl-11 text-[15px]"
          />
        </label>
        <div role="group" aria-label="Show packs with" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
          {chips.map((chip) => {
            const on = chip.id === shelf
            const Icon = chip.id === "all" ? null : KIND_ICONS[chip.id]
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={on}
                onClick={() => pickShelf(chip.id)}
                className={cn(
                  "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-[18px] text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                  on ? "border-spine bg-spine text-spine-foreground dark:border-ribbon-final dark:bg-ribbon-final dark:text-background" : "border-border bg-card hover:bg-desk/60",
                )}
              >
                {Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
                {chip.label}
                <span className="font-medium opacity-70">{chip.count}</span>
              </button>
            )
          })}
        </div>
      </div>

      {!filtering ? (
        <div className="flex flex-col gap-12">
          {featured ? <Featured pack={featured} /> : null}
          <PackShelf id="all-title" title="All packs" note="Every one is yours to use. Open one to see everything inside." packs={STATIONER_PACKS} />
        </div>
      ) : found.length === 0 ? (
        <p className="text-[15px] text-muted-foreground">
          No packs{names ? ` with ${names.many}` : ""} match “{query.trim()}”.
        </p>
      ) : (
        <PackShelf
          id="found-title"
          title={names ? `Packs with ${names.many}` : `Packs matching “${query.trim()}”`}
          note={`${found.length} ${found.length === 1 ? "pack" : "packs"}. Open one to see everything inside.`}
          packs={found}
          highlight={shelf === "all" ? null : shelf}
        />
      )}
    </div>
  )
}

export default function StationerPage() {
  return (
    <Suspense fallback={null}>
      <Catalogue />
    </Suspense>
  )
}
