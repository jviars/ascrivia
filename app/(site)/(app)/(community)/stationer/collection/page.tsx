"use client"

// Your desk: what's on it, one slot per kind of item with what's in it and the pack it came from, the
// look on your profile, and every pack with what's in use from it.

import type { ReactNode } from "react"
import Link from "next/link"
import { useSession } from "@/components/account/session-provider"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { AppPreview, useDeskLook } from "@/components/stationer/app-preview"
import { PackSwatch } from "@/components/stationer/covers"
import { AtmospherePreview, CompanionImage, swatchFor } from "@/components/stationer/previews"
import { KindTag, KindTags, PackTag, StationerHeader } from "@/components/stationer/parts"
import { ProfileLookPreview } from "@/components/stationer/profile-preview"
import { useApplyPack, useStationerItems, wearProfileLook } from "@/components/stationer/use-items"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Slider } from "@/components/ui/slider"
import type { ThemeTone } from "@/lib/appearance/package-format"
import {
  ITEM_KIND_NAMES,
  PROFILE_LOOKS,
  STATIONER_PACKS,
  canUseAll,
  describeContents,
  getProfileLook,
  sameItem,
  type StationerItem,
  type StationerItemKind,
  type StationerItemOf,
  type StationerPack,
  type ThemeSwatch,
} from "@/lib/appearance/stationer"
import { getCommunity } from "@/lib/cloud/client"
import { PROFILE_THEMES } from "@/lib/community/profile"
import type { PackProfileId, ProfileCustomization } from "@/lib/community/types"
import { notifyFailure } from "@/lib/notify"
import { cn } from "@/lib/utils"

const NONE = "none"

// The kinds of item on the desk; the profile look has its own slot.
type DeskKind = Exclude<StationerItemKind, "profile">

// The item in a slot and the pack it's from, if the Stationer sells it.
const lookUp = <K extends DeskKind>(kind: K, source: string | null) => {
  if (!source) return null
  for (const pack of STATIONER_PACKS) {
    const item = pack.items.find((candidate): candidate is StationerItemOf<K> => sameItem(candidate, kind, source))
    if (item) return { item, pack }
  }
  return null
}

// Every item of a kind, grouped by pack.
const itemsOfKind = <K extends DeskKind>(kind: K) =>
  STATIONER_PACKS.map((pack) => ({ pack, items: pack.items.filter((item): item is StationerItemOf<K> => item.kind === kind) })).filter((group) => group.items.length > 0)

const percent = (value: number) => `${Math.round(value * 100)}%`

/* ---------- slots ------------------------------------------------------------------ */

function SlotCard({ kind, action, children, className }: { kind: StationerItemKind; action: ReactNode; children: ReactNode; className?: string }) {
  return (
    <article data-desk-slot={kind} className={cn("flex flex-col gap-3.5 rounded-2xl border border-border/80 bg-card px-5 py-[18px]", className)}>
      <div className="flex items-center justify-between gap-3">
        <KindTag kind={kind} />
        {action}
      </div>
      {children}
    </article>
  )
}

function SlotBody({ preview, name, from, note, empty = false }: { preview: ReactNode; name: string; from?: string | null; note?: ReactNode; empty?: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <div className="flex h-[92px] w-[92px] shrink-0 items-center justify-center overflow-hidden rounded-xl">{preview}</div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className={cn("font-serif text-[22px] leading-tight", empty && "text-muted-foreground")}>{name}</span>
        {from ? <span className="text-[13px] text-muted-foreground">from {from}</span> : null}
        {note ? <span className="text-[13px] text-foreground/80">{note}</span> : null}
      </div>
    </div>
  )
}

// "Change": every item of this kind, grouped by pack, plus None where a slot can be empty.
function ChangeMenu({ kind, value, removable }: { kind: DeskKind; value: string | null; removable: boolean }) {
  const groups = itemsOfKind(kind)
  const { putOn, takeOff } = useStationerItems()
  const label = ITEM_KIND_NAMES[kind]
  const pick = (next: string) => {
    if (next === NONE) {
      const current = groups.flatMap((group) => group.items).find((item) => item.source === value)
      if (current) takeOff(current)
      return
    }
    const item = groups.flatMap((group) => group.items).find((candidate) => candidate.source === next)
    if (item) putOn(item)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="min-h-10" aria-label={`Change ${label.slot.toLowerCase()}`}>
          Change
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[380px] w-64 overflow-y-auto">
        <DropdownMenuRadioGroup value={value ?? NONE} onValueChange={pick}>
          {removable ? <DropdownMenuRadioItem value={NONE}>None</DropdownMenuRadioItem> : null}
          {groups.map(({ pack, items }) => (
            <div key={pack.id}>
              <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{pack.name}</DropdownMenuLabel>
              {items.map((item) => (
                <DropdownMenuRadioItem key={item.source} value={item.source}>
                  {item.name}
                </DropdownMenuRadioItem>
              ))}
            </div>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/stationer?kind=${kind}`}>See the packs with {label.many}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ThemeSlot() {
  const { themeId, selectTheme, requestedTone } = useAppearance()
  const groups = itemsOfKind("theme")
  const options = groups.flatMap(({ pack, items }) => items.map((item) => ({ source: item.source, name: item.name, pack: pack.name, swatch: item.swatch })))
  const current = options.find((option) => option.source === themeId)
  const shown = (swatch: Partial<Record<ThemeTone, ThemeSwatch>>) => swatch[requestedTone] ?? swatch.light ?? swatch.dark
  return (
    <SlotCard
      kind="theme"
      className="sm:col-span-full"
      action={<span className="text-[13px] text-muted-foreground">Follows your light or dark setting</span>}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-serif text-[22px] leading-tight">{current?.name ?? "Lamplight"}</span>
        {current ? <span className="text-[13px] text-muted-foreground">from {current.pack}</span> : null}
      </div>
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
        {options.map((option) => {
          const swatch = shown(option.swatch)
          const on = option.source === themeId
          return (
            <button
              key={option.source}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => selectTheme(option.source)}
              className={cn(
                "flex flex-col gap-2 rounded-xl border-2 bg-card px-2 pb-2.5 pt-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                on ? "border-spine dark:border-ribbon-final" : "border-border/70 hover:border-border",
              )}
            >
              {swatch ? (
                <span aria-hidden="true" className="flex h-16 gap-1.5 rounded-lg px-2 pt-2" style={{ background: swatch.background }}>
                  <span className="w-2 rounded-t-[3px]" style={{ background: swatch.chrome }} />
                  <span className="flex flex-1 items-end justify-end rounded-t-[4px] p-1.5" style={{ background: swatch.paper }}>
                    <span className="h-2 w-[18px] rounded-[3px]" style={{ background: swatch.accent }} />
                  </span>
                </span>
              ) : null}
              <span className="text-sm font-semibold">{option.name}</span>
              <span className="-mt-1.5 text-xs text-muted-foreground">{option.pack}</span>
            </button>
          )
        })}
      </div>
    </SlotCard>
  )
}

function CompanionSlot() {
  const { companionId, streak, companionPersonality } = useAppearance()
  const found = lookUp("companion", companionId)
  const stages = found?.item.stages ?? []
  const next = stages.find((stage) => stage.streak > streak.days)
  // The look it has now, at the writer's current streak.
  const stage = [...stages].reverse().find((candidate) => candidate.streak <= streak.days)
  const name = found ? companionPersonality.names[found.item.source] ?? found.item.name : "None"
  return (
    <SlotCard kind="companion" action={<ChangeMenu kind="companion" value={companionId} removable />}>
      <SlotBody
        empty={!found}
        preview={
          found ? (
            <span className="flex h-full w-full items-center justify-center" style={{ background: found.pack.palette.ground }}>
              <CompanionImage src={stage?.preview ?? found.item.preview} size={64} />
            </span>
          ) : (
            <span className="h-full w-full rounded-xl border-[1.5px] border-dashed border-border" />
          )
        }
        name={name}
        from={found?.pack.name}
        note={found ? (next ? `Grows into ${next.name} at a ${next.streak}-day streak.` : stages.length > 0 ? "Fully grown." : null) : "Just you and the page."}
      />
    </SlotCard>
  )
}

function AtmosphereSlot() {
  const { atmosphereId, tone } = useAppearance()
  const found = lookUp("atmosphere", atmosphereId)
  const groups = itemsOfKind("atmosphere")
  const count = groups.reduce((total, group) => total + group.items.length, 0)
  const packNames = groups.map((group) => group.pack.name)
  const where = packNames.length > 1 ? `${packNames.slice(0, -1).join(", ")} and ${packNames[packNames.length - 1]}` : packNames[0]
  return (
    <SlotCard kind="atmosphere" action={<ChangeMenu kind="atmosphere" value={atmosphereId} removable />}>
      <SlotBody
        empty={!found}
        preview={found ? <AtmospherePreview item={found.item} tone={tone} className="h-full w-full" /> : <span className="h-full w-full rounded-xl border-[1.5px] border-dashed border-border" />}
        name={found?.item.name ?? "None"}
        from={found?.pack.name}
        note={found ? null : `You have ${count} to choose from, in ${where}.`}
      />
    </SlotCard>
  )
}

// The look on the writer's public profile, the effect over its banner and the frame around their
// picture. Changing any of them saves to their account, where other writers see it.
function ProfileSlot() {
  const { user } = useSession()
  if (!user) return null
  const { profile } = user
  const current = getProfileLook(profile.themeId)
  const preset = PROFILE_THEMES.find((theme) => theme.id === profile.themeId)
  const frame = getProfileLook(profile.frame)
  const effect = getProfileLook(profile.effect)
  const save = (patch: Partial<ProfileCustomization>) =>
    getCommunity()
      .updateMe({ profile: patch })
      .catch((error: unknown) => notifyFailure(error, "Your profile couldn't be changed. Try again."))
  const pickLook = (id: string) => {
    const look = getProfileLook(id)
    if (look) void wearProfileLook(look.item)
    else void save({ themeId: id as ProfileCustomization["themeId"] })
  }
  const groupLabel = (text: string) => <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{text}</DropdownMenuLabel>
  return (
    <SlotCard
      kind="profile"
      className="sm:col-span-full"
      action={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="min-h-10" aria-label="Change profile look">
              Change
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[380px] w-64 overflow-y-auto">
            <DropdownMenuRadioGroup value={profile.themeId} onValueChange={pickLook}>
              {PROFILE_LOOKS.map(({ item, pack }) => (
                <div key={item.source}>
                  {groupLabel(pack.name)}
                  <DropdownMenuRadioItem value={item.source}>{item.name}</DropdownMenuRadioItem>
                </div>
              ))}
              {groupLabel("Ascrivia")}
              {PROFILE_THEMES.map((theme) => (
                <DropdownMenuRadioItem key={theme.id} value={theme.id}>
                  {theme.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/stationer?kind=profile">See the packs with profile looks</Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <div className="flex flex-wrap items-start gap-x-8 gap-y-5">
        <ProfileLookPreview
          themeId={profile.themeId}
          frame={profile.frame ?? null}
          effect={profile.effect ?? null}
          accent={profile.accent}
          ownBanner
          className="w-full max-w-[320px]"
        />
        <div className="flex min-w-0 flex-[1_1_260px] flex-col items-start gap-4">
          <div className="flex flex-col gap-0.5">
            <span className="font-serif text-[22px] leading-tight">{current?.item.name ?? preset?.label ?? "Parchment"}</span>
            <span className="text-[13px] text-muted-foreground">from {current?.pack.name ?? "Ascrivia"}</span>
          </div>
          <div className="flex flex-col items-start gap-2">
            <span className="text-sm text-muted-foreground">Effect over your banner</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="min-h-10" aria-label="Change effect">
                  {effect ? effect.item.look.effectName : "No effect"}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                <DropdownMenuRadioGroup value={profile.effect ?? NONE} onValueChange={(value) => void save({ effect: value === NONE ? null : (value as PackProfileId) })}>
                  <DropdownMenuRadioItem value={NONE}>No effect</DropdownMenuRadioItem>
                  {PROFILE_LOOKS.map(({ item }) => (
                    <DropdownMenuRadioItem key={item.source} value={item.source}>
                      {item.look.effectName}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex flex-col items-start gap-2">
            <span className="text-sm text-muted-foreground">Frame around your picture</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="min-h-10" aria-label="Change frame">
                  {frame ? `${frame.item.name} frame` : "No frame"}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                <DropdownMenuRadioGroup value={profile.frame ?? NONE} onValueChange={(value) => void save({ frame: value === NONE ? null : (value as PackProfileId) })}>
                  <DropdownMenuRadioItem value={NONE}>No frame</DropdownMenuRadioItem>
                  {PROFILE_LOOKS.map(({ item }) => (
                    <DropdownMenuRadioItem key={item.source} value={item.source}>
                      {item.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Other writers see these on your profile, and the frame wherever your picture shows. The effect plays over your own banner image too.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" size="sm" className="min-h-10" asChild>
              <Link href="/profile/edit">Edit profile</Link>
            </Button>
            <Button type="button" variant="ghost" size="sm" className="min-h-10" asChild>
              <Link href={`/u/${user.handle}`}>See your profile</Link>
            </Button>
          </div>
        </div>
      </div>
    </SlotCard>
  )
}

function TypingSlot() {
  const { typingSoundsId, typingVolume, setTypingVolume } = useAppearance()
  const found = lookUp("typing", typingSoundsId)
  return (
    <SlotCard kind="typing" action={<ChangeMenu kind="typing" value={typingSoundsId} removable />}>
      <SlotBody
        empty={!found}
        preview={
          <span className="flex h-full w-full items-center justify-center gap-1.5" style={{ background: found?.pack.palette.ground ?? "transparent" }}>
            {found ? (
              <>
                <span className="h-[22px] w-[22px] rounded-full border-[2.5px]" style={{ borderColor: found.pack.palette.ink, background: "#fffcf6" }} />
                <span className="h-[22px] w-[22px] rounded-full border-[2.5px]" style={{ borderColor: found.pack.palette.ink, background: "#fffcf6" }} />
              </>
            ) : (
              <span className="h-full w-full rounded-xl border-[1.5px] border-dashed border-border" />
            )}
          </span>
        }
        name={found?.item.name ?? "Silent"}
        from={found?.pack.name}
      />
      {found ? (
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">Volume</span>
          <Slider value={[typingVolume]} min={0} max={1} step={0.01} onValueChange={([volume]) => setTypingVolume(volume)} aria-label="Typing sound volume" />
          <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{percent(typingVolume)}</span>
        </div>
      ) : null}
    </SlotCard>
  )
}

// The writer's desk as it is now, drawn the way the app draws it.
function DeskPicture() {
  const look = useDeskLook()
  return <AppPreview look={look} className="rounded-2xl shadow-[0_0_0_1px_hsl(var(--border)),0_20px_40px_-30px_rgb(30_15_5/0.5)]" />
}

/* ---------- packs ------------------------------------------------------------------ */

function EveryPack() {
  const { inUse } = useStationerItems()
  const applyPack = useApplyPack()
  const status = (pack: StationerPack, using: StationerItem[]) =>
    using.length === 0 ? "Not in use" : using.length === 1 ? `Using ${using[0].name}` : `Using ${using.length} of ${pack.items.length}`
  return (
    <section aria-labelledby="packs-title" className="flex flex-col gap-4">
      <h2 id="packs-title" className="font-serif text-[30px] font-medium">
        Every pack
      </h2>
      <ul className="m-0 list-none overflow-hidden rounded-2xl border border-border/80 bg-card p-0">
        {STATIONER_PACKS.map((pack) => {
          const using = pack.items.filter(inUse)
          return (
            <li key={pack.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-border/60 px-5 py-4 last:border-b-0">
              <PackSwatch pack={pack} className="h-14 w-14 rounded-xl p-2" />
              <div className="flex min-w-0 flex-[1_1_260px] flex-col items-start gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/stationer/${pack.id}`} className="font-serif text-xl hover:underline">
                    {pack.name}
                  </Link>
                  <PackTag pack={pack} />
                </div>
                <KindTags pack={pack} />
              </div>
              <span className={cn("text-[13px] font-semibold", using.length > 0 ? "text-spine dark:text-ribbon-final" : "font-medium text-muted-foreground")}>
                {status(pack, using)}
              </span>
              <div className="flex gap-2">
                {canUseAll(pack) ? (
                  <Button type="button" variant="outline" className="min-h-11" onClick={() => applyPack(pack)}>
                    Use all
                  </Button>
                ) : null}
                <Button type="button" variant="ghost" className="min-h-11" asChild>
                  <Link href={`/stationer/${pack.id}`} aria-label={`See inside ${pack.name}: ${describeContents(pack)}`}>
                    See inside
                  </Link>
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default function StationerDeskPage() {
  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-10">
      <StationerHeader
        eyebrow="The Stationer"
        title="Your desk"
        description="What’s on your desk and your profile, and every pack to take from. Swap any piece without touching the rest."
        active="desk"
      />

      <section aria-labelledby="desk-title" className="flex flex-col gap-[18px]">
        <h2 id="desk-title" className="scroll-mt-8 font-serif text-[30px] font-medium">
          On your desk
        </h2>
        <div className="max-w-[860px]">
          <DeskPicture />
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-4">
          <ThemeSlot />
          <CompanionSlot />
          <AtmosphereSlot />
          <TypingSlot />
        </div>
      </section>

      <section aria-labelledby="profile-title" className="flex flex-col gap-[18px]">
        <h2 id="profile-title" className="scroll-mt-8 font-serif text-[30px] font-medium">
          On your profile
        </h2>
        <ProfileSlot />
      </section>

      <EveryPack />
    </div>
  )
}
