"use client"

import { useEffect, type ReactNode } from "react"
import Link from "next/link"
import { useAppearance, type PackEntry } from "@/components/appearance/appearance-provider"
import { SettingsSection } from "@/components/settings/settings-primitives"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { CLASSIC_THEME } from "@/lib/appearance/builtin-packs"
import {
  effectiveTone,
  themeTones,
  type PackItemKind,
  type PackManifest,
  type ThemeSpec,
  type ThemeTone,
} from "@/lib/appearance/package-format"
import { packsWithItem, type StationerItemKind } from "@/lib/appearance/stationer"
import { resolvedThemeHex } from "@/lib/appearance/theme-tokens"
import { cn } from "@/lib/utils"

export const ITEM_KIND_LABELS: Record<PackItemKind, string> = {
  theme: "Theme",
  companion: "Companion",
  atmosphere: "Atmosphere",
  typing: "Typing sounds",
  font: "Page font",
}

export function ThemePreview({ theme, tone, className }: { theme: ThemeSpec | undefined; tone: ThemeTone; className?: string }) {
  const shownTone = effectiveTone(theme, tone)
  const variant = theme?.[shownTone]
  if (!variant) return null
  // Colors here are validated hex values, set through React's style object.
  const colors = resolvedThemeHex(variant.colors, shownTone)
  return (
    <span className={cn("theme-preview", className)} style={{ background: colors.background, borderColor: colors.border }} aria-hidden="true">
      <span className="theme-preview-bar" style={{ background: colors.surface, borderColor: colors.border }}>
        <span style={{ background: colors.mutedText }} />
        <span style={{ background: colors.accent }} />
      </span>
      <span className="theme-preview-page" style={{ background: colors.paper }}>
        <span style={{ background: colors.paperText }} />
        <span style={{ background: colors.paperText }} />
        <span style={{ background: colors.paperText }} />
      </span>
    </span>
  )
}

// The Mode cards show the active theme's own sides, so the choice previews what you will actually get.
export function ModePreview({ theme, mode }: { theme: ThemeSpec | undefined; mode: "light" | "dark" | "system" }) {
  const spec = theme ?? CLASSIC_THEME.theme
  if (mode !== "system") return <ThemePreview theme={spec} tone={mode} />
  return (
    <span className="mode-preview-split" aria-hidden="true">
      <ThemePreview theme={spec} tone="light" />
      <ThemePreview theme={spec} tone="dark" className="mode-preview-dark" />
    </span>
  )
}

// Where an item came from: the Stationer pack it's in.
export const byline = (entry: PackEntry, kind: StationerItemKind) => packsWithItem(kind, entry.manifest.id)[0]?.name ?? "Ascrivia"

function toneNote(manifest: PackManifest): string | null {
  const tones = themeTones(manifest.theme)
  if (tones.length !== 1) return null
  return tones[0] === "dark" ? "Always dark" : "Always light"
}

// A card in an item picker: a preview, a name, and who made it. Actions sit below the card.
export function ItemCard({
  id,
  groupId,
  preview,
  name,
  detail,
  actions,
}: {
  id: string
  groupId: string
  preview: ReactNode
  name: string
  detail: string
  actions?: ReactNode
}) {
  const inputId = `${groupId}-${id}`
  return (
    <div className="min-w-0" data-item-option={id}>
      <RadioGroupItem value={id} id={inputId} className="peer sr-only" />
      <Label htmlFor={inputId} className="settings-choice-card">
        {preview}
        <span className="w-full truncate text-sm font-medium">{name}</span>
        <span className="w-full truncate text-[11px] font-normal text-muted-foreground">{detail}</span>
      </Label>
      {actions ? <div className="mt-1 flex justify-center gap-0.5">{actions}</div> : null}
    </div>
  )
}

export function ThemeLibrary() {
  const { packs, requestedTone, themeId, selectTheme, loadBuiltinPacks } = useAppearance()

  useEffect(() => {
    void loadBuiltinPacks(["theme"])
  }, [loadBuiltinPacks])

  const themes = packs.filter((entry) => entry.manifest.theme)

  return (
    <SettingsSection
      title="Theme"
      description="Colors and paper for Ascrivia while you're signed in. The welcome and sign-in pages keep Ascrivia's own look. A theme can have a light side, a dark side, or both."
      action={
        <Button type="button" size="sm" variant="outline" asChild>
          <Link href="/stationer?kind=theme">More themes</Link>
        </Button>
      }
    >
      <RadioGroup value={themeId} onValueChange={selectTheme} className="grid grid-cols-2 items-start gap-3 p-3 sm:grid-cols-3" aria-label="Theme">
        {themes.map((entry) => {
          const note = toneNote(entry.manifest)
          return (
            <ItemCard
              key={entry.manifest.id}
              id={entry.manifest.id}
              groupId="theme-pack"
              preview={<ThemePreview theme={entry.manifest.theme} tone={requestedTone} />}
              name={entry.manifest.name}
              detail={`${note ? `${note} · ` : ""}${byline(entry, "theme")}`}
            />
          )
        })}
      </RadioGroup>
    </SettingsSection>
  )
}
