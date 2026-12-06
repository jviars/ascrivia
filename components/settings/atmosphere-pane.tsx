"use client"

import { useEffect } from "react"
import { Keyboard, Play, Wind } from "lucide-react"
import { useAppearance, type PackEntry } from "@/components/appearance/appearance-provider"
import { AtmosphereCanvas } from "@/components/appearance/atmosphere"
import { previewTypingSounds } from "@/components/appearance/sound-runtime"
import { usePrefersReducedMotion } from "@/components/appearance/use-environment"
import { ItemCard, byline } from "@/components/settings/appearance-packs"
import { SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { Button } from "@/components/ui/button"
import { RadioGroup } from "@/components/ui/radio-group"
import { Slider } from "@/components/ui/slider"
import { notifyError } from "@/lib/notify"

const NONE = "none"

const percent = (value: number) => `${Math.round(value * 100)}%`

function AtmospherePicker() {
  const { packs, atmosphereId, selectAtmosphere, tone } = useAppearance()
  const reducedMotion = usePrefersReducedMotion()
  const atmospheres = packs.filter((entry) => entry.manifest.atmosphere)
  return (
    <SettingsSection
      title="Effects"
      description="Weather and light on the desk around your page while you write. The page itself stays clear."
    >
      <RadioGroup
        value={atmosphereId ?? NONE}
        onValueChange={(value) => selectAtmosphere(value === NONE ? null : value)}
        className="grid grid-cols-2 items-start gap-3 p-3 sm:grid-cols-3"
        aria-label="Atmosphere effect"
      >
        <ItemCard id={NONE} groupId="atmosphere" preview={<span className="effect-preview is-empty" aria-hidden="true" />} name="None" detail="A still workspace" />
        {atmospheres.map((entry) => (
          <ItemCard
            key={entry.manifest.id}
            id={entry.manifest.id}
            groupId="atmosphere"
            preview={
              // A still frame of the real thing, on the color of the desk.
              <span className="effect-preview is-scene" aria-hidden="true">
                <AtmosphereCanvas layers={entry.manifest.atmosphere!.layers} tone={tone} scale={0.5} seed={7} still className="h-full w-full" />
              </span>
            }
            name={entry.manifest.atmosphere!.name}
            detail={byline(entry, "atmosphere")}
          />
        ))}
      </RadioGroup>
      {reducedMotion ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">Effects hold still because your system asks for reduced motion.</p>
      ) : null}
    </SettingsSection>
  )
}

function TypingSoundsPicker() {
  const { packs, typingSoundsId, selectTypingSounds, typingVolume, setTypingVolume, loadPackAssets } = useAppearance()
  const sets = packs.filter((entry) => entry.manifest.typing)

  const preview = async (entry: PackEntry) => {
    try {
      await previewTypingSounds(entry.manifest, await loadPackAssets(entry.manifest.id), typingVolume || 0.7)
    } catch (error) {
      console.error("Typing sound preview failed:", error)
      notifyError("That sound could not be played.")
    }
  }

  return (
    <SettingsSection title="Typing sounds" description="A sound for every key you press in the editor.">
      <RadioGroup
        value={typingSoundsId ?? NONE}
        onValueChange={(value) => selectTypingSounds(value === NONE ? null : value)}
        className="grid grid-cols-2 items-start gap-3 p-3 sm:grid-cols-4"
        aria-label="Typing sounds"
      >
        <ItemCard id={NONE} groupId="typing" preview={<span className="effect-preview is-empty" aria-hidden="true" />} name="Silent" detail="No key sounds" />
        {sets.map((entry) => (
          <ItemCard
            key={entry.manifest.id}
            id={entry.manifest.id}
            groupId="typing"
            preview={
              <span className="effect-preview" aria-hidden="true">
                <Keyboard className="h-6 w-6" />
              </span>
            }
            name={entry.manifest.typing!.name}
            detail={byline(entry, "typing")}
            actions={
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground"
                  aria-label={`Preview ${entry.manifest.typing!.name}`}
                  title="Preview"
                  onClick={() => void preview(entry)}
                >
                  <Play className="h-3.5 w-3.5" />
                </Button>
              </>
            }
          />
        ))}
      </RadioGroup>
      <SettingRow label="Volume" className="is-stacked" disabled={!typingSoundsId}>
        <div className="flex w-full items-center gap-3">
          <Slider
            value={[typingVolume]}
            min={0}
            max={1}
            step={0.01}
            disabled={!typingSoundsId}
            onValueChange={([volume]) => setTypingVolume(volume)}
            aria-label="Typing sound volume"
          />
          <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{percent(typingVolume)}</span>
        </div>
      </SettingRow>
    </SettingsSection>
  )
}

export function AtmospherePane() {
  const { loadBuiltinPacks } = useAppearance()
  useEffect(() => {
    void loadBuiltinPacks(["atmosphere", "typing"])
  }, [loadBuiltinPacks])

  return (
    <div className="space-y-8">
      <AtmospherePicker />
      <TypingSoundsPicker />
      <p className="flex items-center gap-1.5 px-1 text-xs leading-relaxed text-muted-foreground">
        <Wind className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Effects pause when the window is hidden.
      </p>
    </div>
  )
}
