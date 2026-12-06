"use client"

// What's on the writer's desk right now, one slot per kind of writing-room item, and which pack each
// came from. The profile look isn't on the desk; Your desk shows it.

import Link from "next/link"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { ITEM_KIND_NAMES, ITEM_KIND_ORDER, STATIONER_PACKS, sameItem, type StationerItemKind, type StationerPack } from "@/lib/appearance/stationer"
import { cn } from "@/lib/utils"

type DeskKind = Exclude<StationerItemKind, "profile">

export interface DeskSlot {
  kind: DeskKind
  name: string
  // The packs the slot's items came from.
  from: string[]
  packIds: string[]
  empty: boolean
}

const lookUp = (kind: DeskKind, source: string) => {
  for (const pack of STATIONER_PACKS) {
    const item = pack.items.find((candidate) => sameItem(candidate, kind, source))
    if (item) return { item, pack }
  }
  return null
}

export function useDeskSlots(): DeskSlot[] {
  const { themeId, companionId, atmosphereId, typingSoundsId } = useAppearance()

  const single = (kind: DeskKind, source: string | null, noneLabel: string): DeskSlot => {
    if (!source) return { kind, name: noneLabel, from: [], packIds: [], empty: true }
    const found = lookUp(kind, source)
    if (found) return { kind, name: found.item.name, from: [found.pack.name], packIds: [found.pack.id], empty: false }
    // Something the Stationer no longer has.
    return { kind, name: noneLabel, from: [], packIds: [], empty: true }
  }

  const slots: DeskSlot[] = [
    single("theme", themeId, "Lamplight"),
    single("companion", companionId, "None"),
    single("atmosphere", atmosphereId, "None"),
    single("typing", typingSoundsId, "Silent"),
  ]
  return slots.sort((left, right) => ITEM_KIND_ORDER.indexOf(left.kind) - ITEM_KIND_ORDER.indexOf(right.kind))
}

// A strip of the desk's slots, with the given pack's pieces picked out.
export function DeskNow({ highlight }: { highlight?: StationerPack }) {
  const slots = useDeskSlots()
  return (
    <section aria-labelledby="desk-now-title" className="flex flex-col gap-3.5 rounded-[18px] bg-desk px-5 py-5 sm:px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
        <h2 id="desk-now-title" className="font-serif text-[22px] font-medium">
          On your desk now
        </h2>
        <Link href="/stationer/collection" className="text-sm font-semibold text-spine underline-offset-2 hover:underline dark:text-ribbon-final">
          Change anything in Your desk
        </Link>
      </div>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2.5 p-0">
        {slots.map((slot) => {
          const fromThisPack = Boolean(highlight && slot.packIds.includes(highlight.id))
          return (
            <li
              key={slot.kind}
              className={cn("flex flex-col gap-0.5 rounded-xl border bg-card px-3.5 py-3", fromThisPack ? "border-ribbon-draft" : "border-border/70")}
            >
              <span className="text-xs text-muted-foreground">{ITEM_KIND_NAMES[slot.kind].slot}</span>
              <span className={cn("truncate text-[15px] font-semibold", slot.empty && "font-medium text-muted-foreground")}>{slot.name}</span>
              <span className="truncate text-xs text-muted-foreground">{slot.from.join(", ") || " "}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
