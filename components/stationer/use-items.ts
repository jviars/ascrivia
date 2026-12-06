"use client"

// Putting Stationer items on and taking them off. Each item goes into its own slot (theme, companion,
// atmosphere, typing sounds, profile look), so using one never changes the others.
// Writing-room items are this device's settings. A profile look is saved to the writer's account,
// because other writers see it.

import { useCallback } from "react"
import { useSession } from "@/components/account/session-provider"
import { useAppearance } from "@/components/appearance/appearance-provider"
import type { StationerItem, StationerItemOf, StationerPack } from "@/lib/appearance/stationer"
import { getCommunity } from "@/lib/cloud/client"
import type { PackProfileId } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"

// Wears a pack's profile look whole: its colors, the accent it starts with, its frame and its effect.
export async function wearProfileLook(item: StationerItemOf<"profile">, options: { quiet?: boolean } = {}) {
  const id = item.source as PackProfileId
  try {
    await getCommunity().updateMe({ profile: { themeId: id, frame: id, effect: id, accent: item.look.accent } })
    if (!options.quiet) notifySuccess(`Your profile now wears ${item.name}.`)
  } catch (error) {
    notifyFailure(error, "Your profile couldn't be changed. Try again.")
  }
}

export function useStationerItems() {
  const appearance = useAppearance()
  const { user } = useSession()
  const { themeId, companionId, atmosphereId, typingSoundsId } = appearance
  const { selectTheme, selectCompanion, selectAtmosphere, selectTypingSounds } = appearance
  const profileThemeId = user?.profile.themeId ?? null

  const inUse = useCallback(
    (item: StationerItem) => {
      switch (item.kind) {
        case "theme":
          return themeId === item.source
        case "companion":
          return companionId === item.source
        case "atmosphere":
          return atmosphereId === item.source
        case "typing":
          return typingSoundsId === item.source
        case "profile":
          return profileThemeId === item.source
      }
    },
    [themeId, companionId, atmosphereId, typingSoundsId, profileThemeId],
  )

  const putOn = useCallback(
    (item: StationerItem) => {
      switch (item.kind) {
        case "theme":
          return selectTheme(item.source)
        case "companion":
          return selectCompanion(item.source)
        case "atmosphere":
          return selectAtmosphere(item.source)
        case "typing":
          return selectTypingSounds(item.source)
        case "profile":
          return void wearProfileLook(item)
      }
    },
    [selectTheme, selectCompanion, selectAtmosphere, selectTypingSounds],
  )

  // Themes and profile looks are swapped rather than taken off: there's always one of each.
  const canTakeOff = (item: StationerItem) => item.kind !== "theme" && item.kind !== "profile"

  const takeOff = useCallback(
    (item: StationerItem) => {
      switch (item.kind) {
        case "companion":
          return selectCompanion(null)
        case "atmosphere":
          return selectAtmosphere(null)
        case "typing":
          return selectTypingSounds(null)
        default:
          return undefined
      }
    },
    [selectCompanion, selectAtmosphere, selectTypingSounds],
  )

  return { inUse, putOn, takeOff, canTakeOff }
}

// Puts on everything in a pack at once, its profile look included.
export function useApplyPack() {
  const { putOn } = useStationerItems()
  return useCallback(
    (pack: StationerPack, options: { quiet?: boolean } = {}) => {
      for (const item of pack.items) {
        if (item.kind === "profile") void wearProfileLook(item, { quiet: true })
        else putOn(item)
      }
      if (!options.quiet) notifySuccess(`Using everything in ${pack.name}.`)
    },
    [putOn],
  )
}
