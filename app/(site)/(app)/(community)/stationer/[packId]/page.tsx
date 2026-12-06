"use client"

// One pack and the items inside it, each tagged with its kind and usable on its own. Every item is shown
// on a small copy of the writer's own desk with that item put on, or for a profile look on a small copy
// of their profile, so it's clear what it changes before anything is used.

import { use, useState } from "react"
import Link from "next/link"
import { AudioLines, Check, ChevronLeft, Store } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { EmptyNote } from "@/components/community/community-shell"
import { AppPreview, useDeskLook } from "@/components/stationer/app-preview"
import { PackCover } from "@/components/stationer/covers"
import { DeskNow } from "@/components/stationer/desk-now"
import { CompanionImage, SoundButton, soundKey, useSoundPreview } from "@/components/stationer/previews"
import { InUseBadge, KindTag, KindTags, PackTag, Ribbon } from "@/components/stationer/parts"
import { ProfileLookPreview } from "@/components/stationer/profile-preview"
import { useApplyPack, useStationerItems } from "@/components/stationer/use-items"
import { Button } from "@/components/ui/button"
import { getCommunity } from "@/lib/cloud/client"
import type { ProfileCustomization } from "@/lib/community/types"
import { notifyFailure } from "@/lib/notify"
import type { ThemeTone } from "@/lib/appearance/package-format"
import {
  ITEM_KIND_NAMES,
  STATIONER_PACKS,
  canUseAll,
  countWord,
  describeContents,
  getStationerPack,
  type StationerItem,
  type StationerItemOf,
  type StationerPack,
} from "@/lib/appearance/stationer"
import { cn } from "@/lib/utils"

const firstOf = <K extends StationerItem["kind"]>(pack: StationerPack, kind: K) => pack.items.find((item): item is StationerItemOf<K> => item.kind === kind)
const allOf = <K extends StationerItem["kind"]>(pack: StationerPack, kind: K) => pack.items.filter((item): item is StationerItemOf<K> => item.kind === kind)
const isSound = (item: StationerItem) => item.kind === "typing"
// Items that change the writing room, which the desk previews show.
const onDesk = (item: StationerItem) => item.kind !== "typing" && item.kind !== "profile"

const sidesOf = (theme: StationerItemOf<"theme">) =>
  theme.swatch.light && theme.swatch.dark ? "Light, dark" : theme.swatch.dark ? "Always dark" : "Always light"

// Three quick facts about a pack, from what's in it.
function factsOf(pack: StationerPack): { label: string; value: string }[] {
  const facts = [{ label: "Items", value: String(pack.items.length) }]
  const themes = allOf(pack, "theme")
  if (themes.length === 1) facts.push({ label: "Theme", value: sidesOf(themes[0]) })
  else if (themes.length > 1) facts.push({ label: "Themes", value: String(themes.length) })
  const companion = firstOf(pack, "companion")
  if (companion) facts.push({ label: "Companion", value: companion.stages ? `${companion.stages.length} stages` : "1 look" })
  const sounds = pack.items.filter(isSound).length
  if (sounds > 0) facts.push({ label: "Sounds", value: String(sounds) })
  const atmospheres = allOf(pack, "atmosphere").length
  if (atmospheres > 0) facts.push({ label: atmospheres === 1 ? "Atmosphere" : "Atmospheres", value: String(atmospheres) })
  return facts.slice(0, 3)
}

// "Typing with Kindling", pinned to a preview's desk while those sounds type a line.
function PlayingBadge({ item }: { item: StationerItem }) {
  return (
    <>
      <AudioLines className="h-4 w-4 animate-pulse" aria-hidden="true" />
      Typing with {item.name}
    </>
  )
}

// The whole pack on your desk, with its sounds to try underneath.
function Preview({ pack }: { pack: StationerPack }) {
  const { tone: pageTone } = useAppearance()
  const theme = firstOf(pack, "theme")
  const tones = theme ? (["light", "dark"] as const).filter((tone) => theme.swatch[tone]) : []
  const [chosen, setChosen] = useState<ThemeTone | null>(null)
  const tone = chosen && tones.includes(chosen) ? chosen : tones.includes(pageTone) ? pageTone : tones[0]
  const look = useDeskLook(pack.items.filter(onDesk), tone)
  const sounds = pack.items.filter(isSound)
  const { current, typedFor } = useSoundPreview()
  const playingItem = sounds.find((item) => soundKey(item) === current)

  return (
    <div className="overflow-hidden rounded-[20px] border border-border/80 bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border/70 py-2.5 pl-[18px] pr-3">
        <span className="text-[13px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{theme ? "Your desk with all of it" : "Your desk with it"}</span>
        {tones.length > 1 ? (
          <div role="group" aria-label="Preview side" className="flex gap-1 rounded-[10px] bg-desk p-[3px]">
            {tones.map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={tone === side}
                onClick={() => setChosen(side)}
                className={cn(
                  "min-h-[38px] rounded-lg px-4 text-sm font-semibold capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tone === side ? "bg-card shadow-[0_1px_2px_rgb(60_40_20/0.12)]" : "text-muted-foreground",
                )}
              >
                {side}
              </button>
            ))}
          </div>
        ) : theme ? (
          <span className="text-[13px] text-muted-foreground">{sidesOf(theme)}</span>
        ) : null}
      </div>
      <AppPreview look={look} typed={playingItem ? typedFor(playingItem) : null} badge={playingItem ? <PlayingBadge item={playingItem} /> : null} />
      {sounds.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-[18px] py-3">
          <span className="mr-1 text-[13px] text-muted-foreground">Sounds:</span>
          {sounds.map((item) => (
            <SoundButton key={soundKey(item)} item={item} size="sm" />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function SwatchDots({ item }: { item: StationerItemOf<"theme"> }) {
  return (
    <div aria-hidden="true" className="flex flex-wrap gap-4">
      {(["light", "dark"] as const).map((tone) => {
        const swatch = item.swatch[tone]
        if (!swatch) return null
        return (
          <div key={tone} className="flex gap-1">
            {[swatch.background, swatch.paper, swatch.text, swatch.accent, swatch.chrome].map((color, index) => (
              <span key={index} className="h-[18px] w-[18px] rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: color }} />
            ))}
          </div>
        )
      })}
    </div>
  )
}

// One item: what it looks like on your desk (or your profile), what it does, and Use.
function ItemRow({ item, pack }: { item: StationerItem; pack: StationerPack }) {
  const { inUse, putOn, takeOff, canTakeOff } = useStationerItems()
  const { user } = useSession()
  const on = inUse(item)
  const look = useDeskLook(onDesk(item) ? [item] : [])
  const { current, typedFor } = useSoundPreview()
  const playing = isSound(item) && current === soundKey(item)

  return (
    <article
      data-stationer-item={item.kind}
      className={cn("flex flex-wrap items-start gap-x-8 gap-y-5 rounded-2xl border bg-card p-[18px]", on ? "border-ribbon-revised" : "border-border/80")}
    >
      {item.kind === "profile" ? (
        <div className="flex min-w-0 flex-[1_1_380px] justify-center rounded-xl border border-border/70 bg-desk/50 p-4 sm:p-6">
          <ProfileLookPreview themeId={item.source} frame={item.source} effect={item.source} accent={item.look.accent} className="w-full max-w-[360px] shadow-[0_18px_36px_-26px_rgb(30_15_5/0.5)]" />
        </div>
      ) : (
        <div className="min-w-0 flex-[1_1_380px] overflow-hidden rounded-xl border border-border/70">
          <AppPreview look={look} focus={item.kind === "typing" ? null : item.kind} typed={typedFor(item)} badge={playing ? <PlayingBadge item={item} /> : null} />
        </div>
      )}
      <div className="flex min-w-0 flex-[1_1_300px] flex-col items-start gap-2.5">
        <KindTag kind={item.kind} />
        <h3 className="font-serif text-[26px] font-medium leading-tight">{item.name}</h3>
        <p className="text-[15px] leading-relaxed text-foreground/85">{item.blurb}</p>
        <p className="rounded-xl bg-desk/70 px-3.5 py-2.5 text-[13.5px] leading-relaxed text-muted-foreground">
          <span className="font-semibold text-foreground">What it does: </span>
          {ITEM_KIND_NAMES[item.kind].does}
        </p>
        {item.kind === "theme" ? <SwatchDots item={item} /> : null}
        {item.kind === "companion" && item.stages ? (
          <div className="flex flex-wrap gap-2">
            {item.stages.map((stage) => (
              <div key={stage.name} className="flex w-[92px] flex-col items-center gap-1.5">
                <div className="flex h-[80px] w-[92px] items-center justify-center rounded-xl" style={{ background: pack.palette.ground }}>
                  <CompanionImage src={stage.preview} size={72} />
                </div>
                <p className="text-center text-[13px] font-semibold leading-tight">{stage.name}</p>
                <p className="-mt-1 text-center text-[11.5px] text-muted-foreground">{stage.streak === 0 ? "From day one" : `${stage.streak}-day streak`}</p>
              </div>
            ))}
          </div>
        ) : null}
        {item.kind === "companion" ? (
          <div className="flex flex-wrap gap-2">
            {item.lines.map((line) => (
              <span key={line} className="rounded-[12px_12px_12px_2px] border border-border/80 bg-background px-3 py-1.5 text-[13px]">
                {line}
              </span>
            ))}
          </div>
        ) : null}
        {isSound(item) ? <SoundButton item={item} size="sm" /> : null}
        {item.kind === "profile" && user?.bannerMediaId ? (
          <p className="text-[13px] text-muted-foreground">
            Your own banner shows in place of this art.{" "}
            <Link href="/profile/edit" className="font-medium text-foreground underline underline-offset-2">
              Edit profile
            </Link>{" "}
            to show it instead.
          </p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {on ? (
            <>
              <InUseBadge>{item.kind === "profile" ? "On your profile" : "In use"}</InUseBadge>
              {canTakeOff(item) ? (
                <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground underline underline-offset-[3px]" onClick={() => takeOff(item)}>
                  Turn off
                </Button>
              ) : null}
              {item.kind === "profile" && user ? (
                <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground underline underline-offset-[3px]" asChild>
                  <Link href={`/u/${user.handle}`}>See your profile</Link>
                </Button>
              ) : null}
            </>
          ) : (
            <Button type="button" variant="outline" className="min-h-11 px-6" onClick={() => putOn(item)}>
              {item.kind === "profile" ? "Use on my profile" : "Use"}
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}

interface DeskSnapshot {
  themeId: string
  companionId: string | null
  atmosphereId: string | null
  typingSoundsId: string | null
  // The profile's look before, when the pack has one.
  profile: Pick<ProfileCustomization, "themeId" | "frame" | "effect" | "accent"> | null
}

export default function StationerPackPage({ params }: { params: Promise<{ packId: string }> }) {
  const { packId } = use(params)
  const pack = getStationerPack(packId)
  const appearance = useAppearance()
  const { user } = useSession()
  const { inUse } = useStationerItems()
  const applyPack = useApplyPack()
  // What the desk held before Use all, so it can be put back.
  const [before, setBefore] = useState<DeskSnapshot | null>(null)

  if (!pack) {
    return (
      <EmptyNote icon={<Store className="h-6 w-6" />} title="That pack isn’t in the Stationer">
        It may have been renamed.{" "}
        <Link href="/stationer" className="font-semibold underline">
          See every pack
        </Link>
      </EmptyNote>
    )
  }

  const using = pack.items.filter(inUse).length
  const allOn = using === pack.items.length
  const others = STATIONER_PACKS.filter((other) => other.id !== pack.id).slice(0, 3)

  const useAll = () => {
    setBefore({
      themeId: appearance.themeId,
      companionId: appearance.companionId,
      atmosphereId: appearance.atmosphereId,
      typingSoundsId: appearance.typingSoundsId,
      profile:
        user && pack.items.some((item) => item.kind === "profile")
          ? { themeId: user.profile.themeId, frame: user.profile.frame ?? null, effect: user.profile.effect ?? null, accent: user.profile.accent }
          : null,
    })
    applyPack(pack, { quiet: true })
  }

  const putBack = () => {
    if (!before) return
    appearance.selectTheme(before.themeId)
    appearance.selectCompanion(before.companionId)
    appearance.selectAtmosphere(before.atmosphereId)
    appearance.selectTypingSounds(before.typingSoundsId)
    if (before.profile) {
      getCommunity()
        .updateMe({ profile: before.profile })
        .catch((error: unknown) => notifyFailure(error, "Your profile couldn't be put back. Change it in Edit profile."))
    }
    setBefore(null)
  }

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-9">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link href="/stationer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-spine hover:underline dark:text-ribbon-final">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Stationer
        </Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{pack.name}</span>
      </nav>

      <div className="flex flex-wrap items-start gap-10">
        <div className="flex min-w-0 flex-[1_1_620px] flex-col gap-3">
          <Preview pack={pack} />
          <p className="text-[13px] text-muted-foreground">A preview, drawn the way the app draws it. Your desk stays as it is until you choose Use.</p>
        </div>

        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <Ribbon>From the studio</Ribbon>
            <PackTag pack={pack} />
          </div>
          <div className="flex flex-col gap-2">
            <h1 className="font-serif text-[3.5rem] font-medium leading-none">{pack.name}</h1>
            <p className="text-sm text-muted-foreground">From the Ascrivia studio · {describeContents(pack)}</p>
          </div>
          <p className="text-[17px] leading-relaxed text-foreground/85">{pack.description}</p>
          <dl className="m-0 grid grid-cols-3 gap-3">
            {factsOf(pack).map((fact) => (
              <div key={fact.label} className="rounded-xl border border-border/70 bg-card px-3.5 py-3">
                <dt className="text-xs text-muted-foreground">{fact.label}</dt>
                <dd className="m-0 mt-0.5 font-serif text-[22px] leading-tight">{fact.value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-2.5 rounded-2xl border border-border/80 bg-card p-[18px]">
            {!canUseAll(pack) ? (
              <p className="text-center text-[15px] text-muted-foreground">
                Pick any of the {pack.items.length} items below.{using > 0 ? ` ${using} in use now.` : ""}
              </p>
            ) : allOn ? (
              <>
                <p className="flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-ribbon-revised/20 text-[15px] font-semibold text-spine dark:text-ribbon-final">
                  <Check className="h-[18px] w-[18px]" strokeWidth={2.4} aria-hidden="true" />
                  All of {pack.name} is on your desk
                </p>
                {before ? (
                  <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground underline underline-offset-[3px]" onClick={putBack}>
                    Put back what I had
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <Button type="button" size="lg" onClick={useAll}>
                  Use all {countWord(pack.items.length)}
                </Button>
                <p className="text-center text-[13px] text-muted-foreground">
                  {using === 0 ? `Nothing from ${pack.name} is in use yet.` : `Using ${using} of ${pack.items.length} from ${pack.name}. Everything else stays as it is.`}
                  {pack.items.some((item) => item.kind === "profile") ? " Your profile wears its look too." : null}
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      <section aria-labelledby="inside-title" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <h2 id="inside-title" className="font-serif text-[32px] font-medium">
              What’s inside
            </h2>
            <p className="text-[15px] text-muted-foreground">
              {pack.items.length} items, each shown on your desk as it is now. Each one works on its own, and using one never changes the others.
            </p>
          </div>
          <KindTags pack={pack} />
        </div>
        {pack.items.map((item) => (
          <ItemRow key={`${item.kind}-${item.name}`} item={item} pack={pack} />
        ))}
      </section>

      <DeskNow highlight={pack} />

      <section aria-labelledby="more-title" className="flex flex-col gap-4">
        <h2 id="more-title" className="font-serif text-[26px] font-medium">
          More from the studio
        </h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
          {others.map((other) => (
            <Link
              key={other.id}
              href={`/stationer/${other.id}`}
              className="flex items-center gap-4 rounded-2xl border border-border/80 bg-card p-3 transition-colors hover:bg-desk/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PackCover pack={other} className="h-[88px] w-[88px] shrink-0 rounded-xl" />
              <span className="flex min-w-0 flex-col items-start gap-1.5">
                <span className="font-serif text-xl font-medium">{other.name}</span>
                <PackTag pack={other} />
                <span className="text-[13px] text-muted-foreground">{describeContents(other)}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}
