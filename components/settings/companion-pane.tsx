"use client"

import { useEffect, useState } from "react"
import { Flame } from "lucide-react"
import { useAppearance, usePackFiles, type PackEntry } from "@/components/appearance/appearance-provider"
import { Lucy } from "@/components/lucy/lucy"
import { ItemCard, byline } from "@/components/settings/appearance-packs"
import { SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { Input } from "@/components/ui/input"
import { RadioGroup } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { companionStage } from "@/lib/appearance/package-format"
import { STREAK_WORDS_PER_DAY } from "@/lib/appearance/writing-streak"
import { cleanText } from "@/lib/appearance/package-format"
import type { CompanionCorner, CompanionSize } from "@/lib/user-preferences"
import { cn } from "@/lib/utils"

const NONE = "none"

function CompanionPreview({ entry }: { entry: PackEntry }) {
  const files = usePackFiles(entry)
  const spec = entry.manifest.companion
  if (!spec) return null
  const sprite = files?.assets.get(spec.sprite.image)
  const url = files?.urls.get(spec.sprite.image)
  const idle = spec.animations[spec.states.idle]
  const size = 56
  const scale = Math.min(size / spec.sprite.frameWidth, size / spec.sprite.frameHeight)
  return (
    <span className="companion-preview" aria-hidden="true">
      {sprite?.width && sprite.height && url && idle ? (
        <span
          style={{
            width: spec.sprite.frameWidth * scale,
            height: spec.sprite.frameHeight * scale,
            backgroundImage: `url("${url}")`,
            backgroundSize: `${sprite.width * scale}px ${sprite.height * scale}px`,
            backgroundPosition: `0 ${-idle.row * spec.sprite.frameHeight * scale}px`,
            imageRendering: spec.sprite.pixelated ? "pixelated" : "auto",
          }}
        />
      ) : null}
    </span>
  )
}

function NameField({ companionId, defaultName }: { companionId: string; defaultName: string }) {
  const { companionPersonality, setCompanionPersonality } = useAppearance()
  const saved = companionPersonality.names[companionId] ?? ""
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])

  const commit = () => {
    const name = cleanText(draft).slice(0, 24)
    const names = { ...companionPersonality.names }
    if (name && name !== defaultName) names[companionId] = name
    else delete names[companionId]
    setCompanionPersonality({ names })
    setDraft(name === defaultName ? "" : name)
  }

  return (
    <Input
      id="companion-name"
      value={draft}
      placeholder={defaultName}
      maxLength={24}
      className="h-8 w-44"
      data-settings-draft=""
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function CompanionPane() {
  const {
    packs,
    companionId,
    selectCompanion,
    companionSounds,
    setCompanionSounds,
    companionPersonality,
    setCompanionPersonality,
    streak,
    loadBuiltinPacks,
    lucyVisits,
    setLucyVisits,
    lucyOnDesk,
    setLucyOnDesk,
  } = useAppearance()

  useEffect(() => {
    void loadBuiltinPacks(["companion"])
  }, [loadBuiltinPacks])

  const companions = packs.filter((entry) => entry.manifest.companion)
  const active = companions.find((entry) => entry.manifest.id === companionId) ?? null
  const spec = active?.manifest.companion ?? null
  const stage = spec ? companionStage(spec, streak.days) : null
  const displayName = active ? companionPersonality.names[active.manifest.id] ?? spec!.name : ""

  return (
    <div className="space-y-8">
      <SettingsSection
        title="Lucy"
        description="Ascrivia's cat. She brings you keepsakes as you earn them, and important notifications as they arrive."
        action={<Lucy pose="sit" scale={2} />}
      >
        <SettingRow
          label="Let Lucy bring things"
          description="Off, a new keepsake shows as a plain notice and notifications wait in the bell."
          htmlFor="lucy-visits"
        >
          <Switch id="lucy-visits" checked={lucyVisits} onCheckedChange={setLucyVisits} />
        </SettingRow>
        <SettingRow
          label="Lucy on the desk"
          description="She keeps you company in the corner while you write, naps when you stop, and sleeps in the reader's corner at night."
          htmlFor="lucy-on-desk"
        >
          <Switch id="lucy-on-desk" checked={lucyOnDesk} onCheckedChange={setLucyOnDesk} />
        </SettingRow>
      </SettingsSection>

      <SettingsSection
        title="Companion"
        description="A small friend in the corner of the workspace. It perks up while you type, celebrates your goals, and dozes when you step away."
      >
        <RadioGroup
          value={companionId ?? NONE}
          onValueChange={(value) => selectCompanion(value === NONE ? null : value)}
          className="grid grid-cols-2 items-start gap-3 p-3 sm:grid-cols-3"
          aria-label="Companion"
        >
          <ItemCard id={NONE} groupId="companion" preview={<span className="companion-preview is-empty" aria-hidden="true" />} name="None" detail="Just you and the page" />
          {companions.map((entry) => (
            <ItemCard
              key={entry.manifest.id}
              id={entry.manifest.id}
              groupId="companion"
              preview={<CompanionPreview entry={entry} />}
              name={companionPersonality.names[entry.manifest.id] ?? entry.manifest.companion!.name}
              detail={byline(entry, "companion")}
            />
          ))}
        </RadioGroup>
      </SettingsSection>

      {active && spec ? (
        <SettingsSection title={`About ${displayName}`}>
          <SettingRow label="Name" description="What it calls itself in speech bubbles." htmlFor="companion-name">
            <NameField companionId={active.manifest.id} defaultName={spec.name} />
          </SettingRow>
          <SettingRow label="Corner">
            <ToggleGroup
              type="single"
              value={companionPersonality.corner}
              onValueChange={(value) => value && setCompanionPersonality({ corner: value as CompanionCorner })}
              className="settings-segmented"
              aria-label="Companion corner"
            >
              <ToggleGroupItem value="left" className="h-7 px-3 text-xs">
                Left
              </ToggleGroupItem>
              <ToggleGroupItem value="right" className="h-7 px-3 text-xs">
                Right
              </ToggleGroupItem>
            </ToggleGroup>
          </SettingRow>
          <SettingRow label="Size">
            <ToggleGroup
              type="single"
              value={companionPersonality.size}
              onValueChange={(value) => value && setCompanionPersonality({ size: value as CompanionSize })}
              className="settings-segmented"
              aria-label="Companion size"
            >
              <ToggleGroupItem value="small" className="h-7 px-3 text-xs">
                Small
              </ToggleGroupItem>
              <ToggleGroupItem value="medium" className="h-7 px-3 text-xs">
                Medium
              </ToggleGroupItem>
              <ToggleGroupItem value="large" className="h-7 px-3 text-xs">
                Large
              </ToggleGroupItem>
            </ToggleGroup>
          </SettingRow>
          <SettingRow label="Speech bubbles" description="Short lines when something happens, like reaching your goal." htmlFor="companion-bubbles">
            <Switch
              id="companion-bubbles"
              checked={companionPersonality.bubbles}
              onCheckedChange={(bubbles) => setCompanionPersonality({ bubbles })}
            />
          </SettingRow>
          <SettingRow label="Sounds" description="Lets it make a sound when it reacts." htmlFor="companion-sounds">
            <Switch id="companion-sounds" checked={companionSounds} onCheckedChange={setCompanionSounds} />
          </SettingRow>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title="Writing streak"
        description={`Days in a row you've written at least ${STREAK_WORDS_PER_DAY} new words, across all your projects.`}
      >
        <div className="flex items-center gap-3 px-4 py-4" data-writing-streak={streak.days}>
          <span className="streak-badge" aria-hidden="true">
            <Flame className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium">
              {streak.days === 1 ? "1 day" : `${streak.days} days`}
              {stage ? ` · ${stage.name} stage` : ""}
            </p>
            <p className="text-xs text-muted-foreground">
              {streak.todayCounts
                ? "Today counts. See you tomorrow."
                : `${Math.max(0, STREAK_WORDS_PER_DAY - streak.todayWords)} more words today ${streak.days > 0 ? "keeps it going" : "starts one"}.`}
            </p>
          </div>
        </div>
        {spec?.growth ? (
          <ol className="flex flex-wrap gap-2 px-4 pb-4" aria-label={`${displayName} grows as your streak does`}>
            {spec.growth.map((step) => (
              <li
                key={step.streak}
                className={cn("streak-stage", stage?.streak === step.streak && "is-current", streak.days >= step.streak && "is-reached")}
              >
                <span className="font-medium">{step.name}</span>
                <span className="text-muted-foreground">{step.streak === 0 ? "to start" : `${step.streak}+ days`}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </SettingsSection>
    </div>
  )
}
