"use client"

// The pieces the Stationer's pages share. The Stationer is a hierarchy: it lists packs, and a pack
// holds items. Everything is tagged as what it is: a pack carries a Pack tag, and each item a tag for its
// kind (Theme, Companion, Atmosphere, Typing sounds, Profile).

import type { ComponentType, ReactNode, SVGProps } from "react"
import Link from "next/link"
import { Check, ChevronRight, CloudSun, Flame, IdCard, Keyboard, Package, Palette } from "lucide-react"
import { PackCover } from "@/components/stationer/covers"
import { useApplyPack } from "@/components/stationer/use-items"
import { Button } from "@/components/ui/button"
import { ITEM_KIND_NAMES, ITEM_KIND_ORDER, canUseAll, type StationerItemKind, type StationerPack } from "@/lib/appearance/stationer"
import { cn } from "@/lib/utils"

/* ---------- tags ------------------------------------------------------------------- */

// The same icons Settings uses for each kind.
export const KIND_ICONS: Record<StationerItemKind, ComponentType<SVGProps<SVGSVGElement>>> = {
  theme: Palette,
  companion: Flame,
  atmosphere: CloudSun,
  typing: Keyboard,
  profile: IdCard,
}

// "Pack", with how many items it holds.
export function PackTag({ pack, className }: { pack?: StationerPack; className?: string }) {
  return (
    <span
      data-tag="pack"
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-md bg-spine px-2 text-xs font-semibold text-spine-foreground dark:bg-ribbon-final dark:text-background",
        className,
      )}
    >
      <Package className="h-3.5 w-3.5" aria-hidden="true" />
      Pack
      {pack ? <span className="font-medium opacity-80">· {pack.items.length} items</span> : null}
    </span>
  )
}

// An item's kind. With a count above one, "5 Themes" in place of "Theme".
export function KindTag({ kind, count, active = false, className }: { kind: StationerItemKind; count?: number; active?: boolean; className?: string }) {
  const Icon = KIND_ICONS[kind]
  const names = ITEM_KIND_NAMES[kind]
  const label = count && count > 1 ? `${count} ${names.many.charAt(0).toUpperCase()}${names.many.slice(1)}` : names.slot
  return (
    <span
      data-tag={kind}
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-xs font-medium",
        active ? "border-spine bg-spine/10 text-foreground dark:border-ribbon-final" : "border-border bg-background text-muted-foreground",
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  )
}

// One tag per kind of item in a pack.
export function KindTags({ pack, highlight }: { pack: StationerPack; highlight?: StationerItemKind | null }) {
  const kinds = ITEM_KIND_ORDER.filter((kind) => pack.items.some((item) => item.kind === kind))
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="What’s inside">
      {kinds.map((kind) => (
        <li key={kind}>
          <KindTag kind={kind} count={pack.items.filter((item) => item.kind === kind).length} active={highlight === kind} />
        </li>
      ))}
    </ul>
  )
}

// A label cut like a ribbon's end.
export function Ribbon({ children, tone = "amber", className }: { children: ReactNode; tone?: "amber" | "bookcloth"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center pl-2.5 pr-4 text-[11px] font-bold uppercase tracking-[0.06em] [clip-path:polygon(0_0,100%_0,calc(100%-7px)_50%,100%_100%,0_100%)]",
        tone === "amber" ? "bg-ribbon-draft text-[#241f1a]" : "bg-spine text-spine-foreground dark:bg-ribbon-final dark:text-background",
        className,
      )}
    >
      {children}
    </span>
  )
}

export function InUseBadge({ children = "In use" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-ribbon-revised/20 px-2.5 text-[13px] font-semibold text-spine dark:text-ribbon-final">
      <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
      {children}
    </span>
  )
}

/* ---------- header ----------------------------------------------------------------- */

export function StationerHeader({
  title,
  description,
  eyebrow,
  active,
}: {
  title: ReactNode
  description: ReactNode
  eyebrow: ReactNode
  active: "packs" | "desk"
}) {
  const tab = (href: string, label: ReactNode, current: boolean) => (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-2 rounded-[10px] px-[18px] text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        current ? "bg-card font-semibold text-foreground shadow-[0_1px_2px_rgb(60_40_20/0.12)]" : "font-medium text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </Link>
  )
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5">
      <div className="flex min-w-0 max-w-[660px] flex-col gap-2.5">
        <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-spine dark:text-ribbon-final">{eyebrow}</p>
        <h1 className="font-serif text-[2.6rem] font-medium leading-[1.02] tracking-[-0.01em] sm:text-[3.25rem]">{title}</h1>
        <div className="text-[16px] leading-relaxed text-muted-foreground sm:text-[17px]">{description}</div>
      </div>
      <nav aria-label="Stationer" className="flex gap-1 rounded-[14px] bg-desk p-1">
        {tab("/stationer", "Packs", active === "packs")}
        {tab("/stationer/collection", "Your desk", active === "desk")}
      </nav>
    </header>
  )
}

/* ---------- packs ------------------------------------------------------------------ */

// A pack on a shelf. The cover and the name open the pack, where its items are.
export function PackCard({ pack, highlight }: { pack: StationerPack; highlight?: StationerItemKind | null }) {
  const applyPack = useApplyPack()
  const href = `/stationer/${pack.id}`
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card" data-stationer-pack={pack.id}>
      <Link href={href} tabIndex={-1} aria-hidden="true" className="relative block">
        <PackCover pack={pack} className="h-44" />
        <PackTag pack={pack} className="absolute left-3 top-3 shadow-[0_2px_6px_rgb(0_0_0/0.18)]" />
      </Link>
      <div className="flex flex-1 flex-col gap-2.5 px-[18px] pb-[18px] pt-4">
        <h3 className="font-serif text-[23px] font-medium leading-tight">
          <Link href={href} className="hover:underline focus-visible:underline focus-visible:outline-none">
            {pack.name}
          </Link>
        </h3>
        <p className="text-sm leading-relaxed text-muted-foreground">{pack.description}</p>
        <KindTags pack={pack} highlight={highlight} />
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1.5">
          <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-[13px] font-semibold text-muted-foreground hover:text-foreground">
            See inside
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          {canUseAll(pack) ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => applyPack(pack)}>
              Use all
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  )
}
