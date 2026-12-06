"use client"

// A small, live copy of the writing room, painted with the app's own theme variables: the spine, the
// binder, the desk with its atmosphere moving, the page in its paper and font, and the companion in the
// corner. The Stationer uses it to show exactly what an item changes: your desk as it is now, with that
// item on (useDeskLook), or a whole pack at once.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { useAppearance, usePackFiles, type PackEntry } from "@/components/appearance/appearance-provider"
import { AtmosphereCanvas } from "@/components/appearance/atmosphere"
import { usePrefersReducedMotion } from "@/components/appearance/use-environment"
import { BUILTIN_FONTS, CLASSIC_THEME, getBuiltinFont } from "@/lib/appearance/builtin-packs"
import {
  companionStage,
  effectiveTone,
  type AtmosphereLayer,
  type CompanionSpec,
  type PackItemKind,
  type ThemeColors,
  type ThemeTone,
} from "@/lib/appearance/package-format"
import type { StationerItem } from "@/lib/appearance/stationer"
import { deriveThemeVariables } from "@/lib/appearance/theme-tokens"
import { cn } from "@/lib/utils"

const BLOB_URL = /^blob:[^\s"'()\\]+$/
// The preview is drawn at this size and scaled to fit, so it keeps the room's proportions at any width.
const DESIGN_WIDTH = 960
const DESIGN_HEIGHT = 600

export interface PreviewCompanion {
  spec: CompanionSpec
  spriteUrl: string
  spriteWidth: number
  spriteHeight: number
  // The streak to show it at, which picks its growth stage.
  streak: number
  line?: string
}

export interface DeskLook {
  tone: ThemeTone
  colors: ThemeColors
  paperTexture: string | null
  companion: PreviewCompanion | null
  atmosphere: AtmosphereLayer[] | null
  fontStack: string
}

/* ---------- what to show ------------------------------------------------------------ */

// A pack file's manifest and files, loading it if it isn't already.
function usePackEntry(source: string | null): PackEntry | null {
  const { packs, loadPackFile } = useAppearance()
  const found = source ? packs.find((entry) => entry.manifest.id === source) ?? null : null
  useEffect(() => {
    if (source && !found) void loadPackFile(source)
  }, [source, found, loadPackFile])
  return found
}

const firstOf = <K extends StationerItem["kind"]>(items: StationerItem[], kind: K) =>
  items.find((item): item is Extract<StationerItem, { kind: K }> => item.kind === kind)

// The writer's desk as it is, with the given items put on in place of what's there. tone picks the side
// of the theme to show; by default, the side the app is showing now.
export function useDeskLook(items: StationerItem[] = [], tone?: ThemeTone): DeskLook {
  const { activeTheme, activeCompanion, activeAtmosphere, activePageFontId, requestedTone, tone: pageTone, streak } = useAppearance()
  const themeItem = firstOf(items, "theme")
  const companionItem = firstOf(items, "companion")
  const atmosphereItem = firstOf(items, "atmosphere")

  const swappedTheme = usePackEntry(themeItem?.source ?? null)
  const swappedCompanion = usePackEntry(companionItem?.source ?? null)
  const themeEntry = themeItem ? swappedTheme : activeTheme
  const themeFiles = usePackFiles(themeEntry)
  const companionFiles = usePackFiles(companionItem ? swappedCompanion : null)

  const spec = themeEntry?.manifest.theme ?? CLASSIC_THEME.theme!
  // The current theme shows the side the app is on now, unless a side is asked for.
  const shownTone = themeItem || tone ? effectiveTone(spec, tone ?? requestedTone) : pageTone
  const variant = spec[shownTone] ?? spec.light ?? spec.dark!
  const texture = variant.paperTexture ? themeFiles?.urls.get(variant.paperTexture) : undefined

  let companion: PreviewCompanion | null = null
  if (companionItem) {
    const companionSpec = swappedCompanion?.manifest.companion
    const sprite = companionSpec ? companionFiles?.assets.get(companionSpec.sprite.image) : undefined
    const url = companionSpec ? companionFiles?.urls.get(companionSpec.sprite.image) : undefined
    if (companionSpec && sprite?.width && sprite.height && url) {
      companion = { spec: companionSpec, spriteUrl: url, spriteWidth: sprite.width, spriteHeight: sprite.height, streak: streak.days, line: companionItem.lines[0] }
    }
  } else if (activeCompanion) {
    const greeting = activeCompanion.spec.reactions.projectOpened?.lines?.[0]
    companion = { ...activeCompanion, streak: streak.days, line: greeting }
  }

  const font = getBuiltinFont(activePageFontId) ?? BUILTIN_FONTS[0]

  return {
    tone: shownTone,
    colors: variant.colors,
    paperTexture: texture && BLOB_URL.test(texture) ? texture : null,
    companion,
    atmosphere: atmosphereItem ? atmosphereItem.layers : activeAtmosphere?.layers ?? null,
    fontStack: font.stack,
  }
}

/* ---------- drawing it ------------------------------------------------------------------ */

function PreviewSprite({ companion, height }: { companion: PreviewCompanion; height: number }) {
  const reducedMotion = usePrefersReducedMotion()
  const { spec } = companion
  const stage = companionStage(spec, companion.streak)
  const animation = spec.animations[stage?.states?.idle ?? spec.states.idle] ?? spec.animations[spec.states.idle]
  const [frame, setFrame] = useState(0)

  useEffect(() => {
    setFrame(0)
    if (!animation || reducedMotion || !animation.loop) return
    const timer = window.setInterval(() => setFrame((current) => (current + 1) % animation.frames), 1000 / animation.fps)
    return () => window.clearInterval(timer)
  }, [animation, reducedMotion])

  if (!animation || !BLOB_URL.test(companion.spriteUrl)) return null
  const { frameWidth, frameHeight, pixelated } = spec.sprite
  const scale = pixelated ? Math.max(1, Math.round(height / frameHeight)) : height / frameHeight
  return (
    <div className="absolute bottom-[14px] right-[18px] flex items-end gap-2.5">
      {companion.line ? (
        <p className="mb-[70px] max-w-[190px] rounded-[12px_12px_2px_12px] border border-border bg-card px-3 py-2 text-[13px] leading-snug text-card-foreground shadow-[0_6px_16px_-10px_rgb(0_0_0/0.4)]">
          {companion.line}
        </p>
      ) : null}
      <div
        style={{
          width: Math.round(frameWidth * scale),
          height: Math.round(frameHeight * scale),
          backgroundImage: `url("${companion.spriteUrl}")`,
          backgroundSize: `${Math.round(companion.spriteWidth * scale)}px ${Math.round(companion.spriteHeight * scale)}px`,
          backgroundPosition: `${-Math.round(frame * frameWidth * scale)}px ${-Math.round(animation.row * frameHeight * scale)}px`,
          imageRendering: pixelated ? "pixelated" : "auto",
          filter: "drop-shadow(0 6px 8px rgb(0 0 0 / 0.25))",
        }}
      />
    </div>
  )
}

// A soft outline around the part of the room an item changes, with a label, in a color that shows on any theme.
const FOCUS: Partial<Record<PackItemKind, { box: CSSProperties; label: string; labelAt: CSSProperties }>> = {
  theme: { box: { inset: 6 }, label: "The whole app", labelAt: { left: 18, top: 16 } },
  companion: { box: { right: 10, bottom: 8, width: 120, height: 124 }, label: "Companion", labelAt: { right: 24, bottom: 140 } },
  atmosphere: { box: { left: 258, top: 54, right: 8, bottom: 8 }, label: "Around your page", labelAt: { left: 272, top: 66 } },
}

const BINDER = [
  { label: "The Long Road North", depth: 0, folder: true },
  { label: "Part one", depth: 1, folder: true },
  { label: "Chapter four", depth: 2, active: true },
  { label: "Chapter five", depth: 2 },
  { label: "Part two", depth: 1, folder: true },
  { label: "Notes to self", depth: 0 },
]

export function AppPreview({
  look,
  focus,
  typed,
  badge,
  className,
}: {
  look: DeskLook
  // Outlines the part of the room an item changes.
  focus?: PackItemKind | null
  // Words being typed on the page, for hearing typing sounds.
  typed?: string | null
  // A short note pinned to the desk, like the sound that's playing.
  badge?: ReactNode
  className?: string
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const measure = () => setScale(frame.clientWidth / DESIGN_WIDTH || 0.5)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  const variables = useMemo(() => deriveThemeVariables(look.colors, look.tone) as unknown as CSSProperties, [look.colors, look.tone])
  const mark = focus ? FOCUS[focus] : undefined

  return (
    <div ref={frameRef} aria-hidden="true" className={cn("relative w-full overflow-hidden", className)} style={{ aspectRatio: `${DESIGN_WIDTH} / ${DESIGN_HEIGHT}` }}>
      <div
        className="absolute left-0 top-0 flex origin-top-left bg-background text-foreground"
        style={{ ...variables, width: DESIGN_WIDTH, height: DESIGN_HEIGHT, transform: `scale(${scale})`, colorScheme: look.tone }}
      >
        <div className="flex w-[56px] shrink-0 flex-col items-center gap-[14px] bg-spine pt-[14px]">
          <span className="h-[26px] w-[26px] rounded-[8px] bg-spine-foreground/25" />
          {[0, 1, 2, 3, 4].map((index) => (
            <span key={index} className={cn("h-[22px] w-[22px] rounded-[6px]", index === 1 ? "bg-spine-foreground/45" : "bg-spine-foreground/15")} />
          ))}
          <span className="mb-[14px] mt-auto h-[26px] w-[26px] rounded-full bg-spine-foreground/30" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-[48px] shrink-0 items-center gap-3 border-b border-border px-4">
            <span className="font-serif text-[17px]">The Long Road North</span>
            <div className="mx-auto flex gap-1 rounded-full bg-muted p-[3px] text-[12px] font-medium">
              {["Write", "Plan", "Review", "Publish"].map((mode, index) => (
                <span key={mode} className={cn("rounded-full px-3 py-[5px]", index === 0 ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>
                  {mode}
                </span>
              ))}
            </div>
            <span className="rounded-full bg-primary px-3.5 py-[6px] text-[12px] font-semibold text-primary-foreground">Share</span>
          </div>
          <div className="flex min-h-0 flex-1">
            <div className="flex w-[196px] shrink-0 flex-col gap-[3px] border-r border-border px-3 pt-3 text-[12.5px]">
              <span className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Binder</span>
              {BINDER.map((row) => (
                <span
                  key={row.label}
                  className={cn("flex items-center gap-2 truncate rounded-md px-2 py-[5px]", row.active ? "bg-muted font-medium text-foreground" : "text-muted-foreground")}
                  style={{ paddingLeft: 8 + row.depth * 12 }}
                >
                  <span className={cn("h-[9px] w-[9px] shrink-0 rounded-[2px] border border-current", row.folder ? "opacity-60" : "opacity-40")} />
                  {row.label}
                </span>
              ))}
            </div>
            <div className="relative min-w-0 flex-1 overflow-hidden" style={{ background: "var(--editor-backdrop)" }}>
              {look.atmosphere ? <AtmosphereCanvas layers={look.atmosphere} tone={look.tone} scale={Math.max(0.3, scale * 1.1)} seed={11} className="absolute inset-0 h-full w-full" /> : null}
              <div className="absolute left-1/2 top-[12px] flex h-[30px] w-[430px] -translate-x-1/2 items-center gap-2.5 rounded-[10px] border border-border bg-card px-3">
                {[18, 14, 14, 14, 40, 26, 30].map((width, index) => (
                  <span key={index} className="h-[8px] rounded-full bg-muted-foreground/25" style={{ width }} />
                ))}
              </div>
              <div
                className="absolute bottom-0 left-1/2 top-[56px] w-[472px] -translate-x-1/2 rounded-t-[3px] px-[46px] pt-[40px] text-paper-foreground"
                style={{
                  backgroundColor: "hsl(var(--paper))",
                  backgroundImage: look.paperTexture ? `url("${look.paperTexture}")` : undefined,
                  boxShadow: "var(--paper-shadow)",
                  fontFamily: look.fontStack,
                }}
              >
                <p className="mb-[14px] text-[25px] leading-tight">Chapter four</p>
                <p className="text-[14px] leading-[1.75]">
                  The train left the city a little after midnight. She had the compartment to herself, a lamp, a notebook, and the whole of the dark going by.
                </p>
                <p className="mt-[10px] text-[14px] leading-[1.75]">
                  By the second station she had written a page. By the third she had crossed most of it out, which felt, somehow, like progress.
                </p>
                {typed !== null && typed !== undefined ? (
                  <p className="mt-[10px] text-[14px] leading-[1.75]">
                    {typed}
                    <span className="ml-px inline-block h-[17px] w-[2px] translate-y-[3px] animate-pulse bg-primary" />
                  </p>
                ) : null}
              </div>
              {look.companion ? <PreviewSprite companion={look.companion} height={84} /> : null}
              {badge ? (
                <div className="absolute bottom-[16px] left-[16px] flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-[7px] text-[13px] font-medium text-card-foreground shadow-sm">
                  {badge}
                </div>
              ) : null}
            </div>
          </div>
        </div>
        {mark ? (
          <>
            <div className="pointer-events-none absolute rounded-[12px] border-2 border-dashed border-[#e9a23b]" style={mark.box} />
            <span
              className="pointer-events-none absolute rounded-full bg-[#e9a23b] px-3 py-[5px] text-[13px] font-semibold text-[#241f1a] shadow-[0_4px_10px_-4px_rgb(0_0_0/0.4)]"
              style={mark.labelAt}
            >
              {mark.label}
            </span>
          </>
        ) : null}
      </div>
    </div>
  )
}
