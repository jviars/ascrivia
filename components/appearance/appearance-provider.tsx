"use client"

// Equips pack items and applies them: theme, companion, atmosphere and typing sounds, plus the page
// font, page layout, spotlight, and the writing streak companions grow with.
//
// Light/dark *mode* still belongs to next-themes. This provider owns the `.dark` class, because a theme
// that only has a dark variant must stay dark in light mode. Themes apply to the signed-in app only;
// the landing and sign-in pages keep Ascrivia's own look (see lib/appearance/theme-scope.ts). Everything a pack contributes reaches the
// page as numbers we formatted ourselves or blob: URLs we created. Page fonts aren't pack items: every
// writer can pick any of the ones that ship with the app.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import {
  BUILTIN_ATMOSPHERES,
  BUILTIN_FONTS,
  BUILTIN_PACK_FILES,
  BUILTIN_THEMES,
  CLASSIC_THEME,
  CLASSIC_THEME_ID,
  DEFAULT_PAGE_FONT_ID,
  getBuiltinFont,
} from "@/lib/appearance/builtin-packs"
import { emitCompanionSignal } from "@/lib/appearance/companion-signals"
import {
  effectiveTone,
  type AtmosphereSpec,
  type CompanionSpec,
  type PackItemKind,
  type PackManifest,
  type ThemeTone,
} from "@/lib/appearance/package-format"
import { readPackFile, type PackAsset } from "@/lib/appearance/package-reader"
import { clearStoredPacks } from "@/lib/appearance/pack-store"
import { STATIONER_PACKS } from "@/lib/appearance/stationer"
import { THEME_CACHE_KEY, applyThemeVariables, writeThemeBootCache, type ThemeBootCache } from "@/lib/appearance/theme-boot"
import { usesBrandLook } from "@/lib/appearance/theme-scope"
import { deriveThemeVariables, type ThemeVariables } from "@/lib/appearance/theme-tokens"
import { addWordsToLog, lateNightKey, streakStatus, subscribeWordsWritten, type StreakStatus } from "@/lib/appearance/writing-streak"
import {
  DEFAULT_COMPANION_PERSONALITY,
  DEFAULT_PAGE_LAYOUT,
  DEFAULT_DAILY_WORD_GOAL,
  loadPreferences,
  updatePreference,
  type CompanionPersonality,
  type PageLayout,
  type PageWidth,
  type SpotlightMode,
  type UserPreferences,
} from "@/lib/user-preferences"

// Every pack comes from Ascrivia's studio, through the Stationer. Writers can't import or make their own.
export interface PackEntry {
  manifest: PackManifest
  // The files of a pack fetched from public/packs. Built-in themes and atmospheres have none.
  assets?: Map<string, PackAsset>
}

export interface LoadedCompanion {
  id: string
  spec: CompanionSpec
  spriteUrl: string
  spriteWidth: number
  spriteHeight: number
  soundUrls: Map<string, string>
}

type AppearanceSettings = Pick<
  UserPreferences,
  | "themeId"
  | "companionId"
  | "atmosphereId"
  | "typingSoundsId"
  | "pageFontId"
  | "typingVolume"
  | "companionSounds"
  | "companionPersonality"
  | "pageLayout"
  | "spotlight"
  | "dailyWordGoal"
  | "lucyVisits"
  | "lucyOnDesk"
>

const DEFAULT_SETTINGS: AppearanceSettings = {
  themeId: CLASSIC_THEME_ID,
  companionId: null,
  atmosphereId: null,
  typingSoundsId: null,
  pageFontId: null,
  typingVolume: 0.7,
  companionSounds: false,
  companionPersonality: DEFAULT_COMPANION_PERSONALITY,
  pageLayout: DEFAULT_PAGE_LAYOUT,
  spotlight: "off",
  dailyWordGoal: DEFAULT_DAILY_WORD_GOAL,
  lucyVisits: true,
  lucyOnDesk: true,
}

interface AppearanceContextValue extends AppearanceSettings {
  ready: boolean
  // What is on screen, and what the light/dark mode setting asks for. They differ under a one-sided theme.
  tone: ThemeTone
  requestedTone: ThemeTone
  packs: PackEntry[]
  activeTheme: PackEntry
  activeCompanion: LoadedCompanion | null
  activeAtmosphere: AtmosphereSpec | null
  activePageFontId: string
  streak: StreakStatus
  // The streak as of right now, for code that runs before the next render (a companion's speech bubble).
  getStreakDays: () => number
  selectTheme: (id: string) => void
  selectCompanion: (id: string | null) => void
  selectAtmosphere: (id: string | null) => void
  selectTypingSounds: (id: string | null) => void
  selectPageFont: (id: string | null) => void
  setTypingVolume: (volume: number) => void
  setCompanionSounds: (enabled: boolean) => void
  setCompanionPersonality: (patch: Partial<CompanionPersonality>) => void
  setPageLayout: (patch: Partial<PageLayout>) => void
  setSpotlight: (mode: SpotlightMode) => void
  setDailyWordGoal: (words: number) => void
  setLucyVisits: (enabled: boolean) => void
  setLucyOnDesk: (enabled: boolean) => void
  equipPack: (manifest: PackManifest, options?: { includeSounds?: boolean }) => void
  // The pack files holding these kinds of item that the writer may use; with no kinds, all of theirs.
  loadBuiltinPacks: (kinds?: readonly PackItemKind[]) => Promise<void>
  // One pack file, fetched once and kept: for the Stationer's sound previews.
  loadPackFile: (id: string) => Promise<PackEntry | null>
  loadPackAssets: (id: string) => Promise<Map<string, PackAsset>>
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null)

export function useAppearance(): AppearanceContextValue {
  const value = useContext(AppearanceContext)
  if (!value) throw new Error("useAppearance must be used inside AppearanceProvider")
  return value
}

// For components that also render outside the provider.
export function useAppearanceTone(): ThemeTone | null {
  return useContext(AppearanceContext)?.tone ?? null
}

export function useSpotlightMode(): SpotlightMode {
  return useContext(AppearanceContext)?.spotlight ?? "off"
}

const BLOB_URL = /^blob:[^\s"'()\\]+$/
// Lamplight's background, which the brand pages always wear.
const BRAND_CHROME_COLOR = "#f4efe6"
const PAGE_WIDTHS: Record<PageWidth, string> = { narrow: "6.5in", standard: "8.5in", wide: "10.5in" }
const EMPTY_STREAK: StreakStatus = { days: 0, todayWords: 0, todayCounts: false, week: [0, 0, 0, 0, 0, 0, 0] }

const cssUrl = (url: string | undefined) => (url && BLOB_URL.test(url) ? `url("${url}")` : null)

const requestedToneFrom = (resolvedTheme: string | undefined): ThemeTone => {
  if (resolvedTheme === "dark" || resolvedTheme === "light") return resolvedTheme
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark"
  return "light"
}

// Theme changes repaint everything; skipping transitions for a frame keeps it from shimmering.
function withoutTransitions(apply: () => void) {
  const style = document.createElement("style")
  style.appendChild(document.createTextNode("*,*::before,*::after{transition:none!important}"))
  document.head.appendChild(style)
  apply()
  void window.getComputedStyle(document.body).opacity
  window.setTimeout(() => style.remove(), 1)
}

function readBootCache(): ThemeBootCache | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(THEME_CACHE_KEY) || "null") as ThemeBootCache | null
    return parsed && parsed.v === 1 ? parsed : null
  } catch {
    return null
  }
}

const findItem = (packs: PackEntry[], id: string | null, kind: keyof PackManifest) =>
  id ? packs.find((entry) => entry.manifest.id === id && entry.manifest[kind] !== undefined) ?? null : null

// Creates blob: URLs for a pack's files while it is in use, and revokes them afterwards.
export function usePackFiles(entry: PackEntry | null): { assets: Map<string, PackAsset>; urls: Map<string, string> } | null {
  const [files, setFiles] = useState<{ assets: Map<string, PackAsset>; urls: Map<string, string> } | null>(null)
  const id = entry?.manifest.id ?? null
  const memoryAssets = entry?.assets ?? null
  const version = entry?.manifest.version ?? null

  useEffect(() => {
    if (!id) {
      setFiles(null)
      return
    }
    let cancelled = false
    let created: string[] = []
    const load = async () => {
      const assets = memoryAssets ?? new Map<string, PackAsset>()
      if (cancelled) return
      const urls = new Map<string, string>()
      for (const asset of assets.values()) {
        urls.set(asset.path, URL.createObjectURL(new Blob([asset.bytes as BlobPart], { type: asset.mime })))
      }
      created = Array.from(urls.values())
      setFiles({ assets, urls })
    }
    load().catch((error) => {
      console.error("Failed to load pack files:", error)
      if (!cancelled) setFiles(null)
    })
    return () => {
      cancelled = true
      for (const url of created) URL.revokeObjectURL(url)
    }
  }, [id, memoryAssets, version])

  return files
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  const requestedTone = requestedToneFrom(resolvedTheme)
  const pathname = usePathname() ?? ""
  // Ascrivia's own look, always light cream, on pages that don't take a personal theme.
  const brandLook = usesBrandLook(pathname)

  const [prefsLoaded, setPrefsLoaded] = useState(false)
  const [settings, setSettings] = useState<AppearanceSettings>(DEFAULT_SETTINGS)
  const [builtinFilePacks, setBuiltinFilePacks] = useState<PackEntry[]>([])
  const [pendingBuiltinIds, setPendingBuiltinIds] = useState<string[]>([])
  const [streak, setStreak] = useState<StreakStatus>(EMPTY_STREAK)
  // Packs this device kept from before (imported ones, and themes made in the old theme editor), taken
  // off it on the first load. Whatever was in use from them goes back to the default once preferences
  // are loaded.
  const [droppedPacks, setDroppedPacks] = useState<string[]>([])
  const builtinLoadsRef = useRef(new Map<string, Promise<void>>())
  const builtinEntriesRef = useRef(new Map<string, PackEntry>())
  const pendingWritesRef = useRef(new Map<string, { timer: number; write: () => void }>())
  const writingDaysRef = useRef<Record<string, number>>({})
  const streakRef = useRef<StreakStatus>(EMPTY_STREAK)
  const lateNightRef = useRef<string | null>(null)
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  // Saves a preference now, or once the writer stops dragging a slider.
  const persist = useCallback(<K extends keyof UserPreferences>(key: K, value: UserPreferences[K], debounceMs = 0) => {
    const pending = pendingWritesRef.current
    const previous = pending.get(key)
    if (previous) window.clearTimeout(previous.timer)
    const write = () => {
      pending.delete(key)
      void updatePreference(key, value).catch((error) => console.error(`Failed to save the ${key} preference:`, error))
    }
    if (debounceMs > 0) pending.set(key, { timer: window.setTimeout(write, debounceMs), write })
    else write()
  }, [])

  // The ref is updated at once, so several changes in a row (a whole pack at once, two quick toggles)
  // each build on the one before instead of on the last render.
  const updateSetting = useCallback(
    <K extends keyof AppearanceSettings>(key: K, value: AppearanceSettings[K], debounceMs = 0) => {
      const next = { ...settingsRef.current, [key]: value }
      settingsRef.current = next
      setSettings(next)
      // AppearanceSettings is a subset of UserPreferences, so the value fits the preference of the same key.
      persist(key, value as UserPreferences[K], debounceMs)
    },
    [persist, setSettings],
  )

  useEffect(() => {
    clearStoredPacks()
      .then((ids) => {
        if (ids.length > 0) setDroppedPacks(ids)
      })
      .catch((error) => console.error("Could not clear packs kept on this device:", error))
  }, [])

  const loadBuiltinPack = useCallback((id: string) => {
    const file = BUILTIN_PACK_FILES.find((entry) => entry.id === id)
    if (!file) return Promise.resolve()
    const existing = builtinLoadsRef.current.get(id)
    if (existing) return existing
    setPendingBuiltinIds((previous) => [...previous, id])
    const task = (async () => {
      try {
        const response = await fetch(file.url)
        if (!response.ok) throw new Error(`${file.url} returned ${response.status}`)
        const pack = await readPackFile(await response.blob(), { allowReservedId: true })
        if (pack.manifest.id !== id) throw new Error(`${file.url} holds ${pack.manifest.id}, not ${id}`)
        const entry: PackEntry = { manifest: pack.manifest, assets: pack.assets }
        builtinEntriesRef.current.set(id, entry)
        setBuiltinFilePacks((previous) => [...previous.filter((existing) => existing.manifest.id !== id), entry])
      } catch (error) {
        console.error("Failed to load a built-in pack:", error)
        builtinLoadsRef.current.delete(id)
      } finally {
        setPendingBuiltinIds((previous) => previous.filter((entry) => entry !== id))
      }
    })()
    builtinLoadsRef.current.set(id, task)
    return task
  }, [])

  // Only the pack files holding the kinds asked for are downloaded.
  const loadBuiltinPacks = useCallback(
    async (kinds?: readonly PackItemKind[]) => {
      const wanted = BUILTIN_PACK_FILES.filter((file) =>
        STATIONER_PACKS.some((pack) => pack.items.some((item) => item.source === file.id && item.kind !== "profile" && (!kinds || kinds.includes(item.kind)))),
      )
      await Promise.all(wanted.map((file) => loadBuiltinPack(file.id)))
    },
    [loadBuiltinPack],
  )

  const loadPackFile = useCallback(
    async (id: string) => {
      await loadBuiltinPack(id)
      return builtinEntriesRef.current.get(id) ?? null
    },
    [loadBuiltinPack],
  )

  useEffect(() => {
    let cancelled = false
    loadPreferences()
      .then((prefs) => {
        if (cancelled) return
        const loaded: AppearanceSettings = {
          themeId: prefs.themeId,
          companionId: prefs.companionId,
          atmosphereId: prefs.atmosphereId,
          typingSoundsId: prefs.typingSoundsId,
          pageFontId: prefs.pageFontId,
          typingVolume: prefs.typingVolume,
          companionSounds: prefs.companionSounds,
          companionPersonality: prefs.companionPersonality,
          pageLayout: prefs.pageLayout,
          spotlight: prefs.spotlight,
          dailyWordGoal: prefs.dailyWordGoal,
          lucyVisits: prefs.lucyVisits,
          lucyOnDesk: prefs.lucyOnDesk,
        }
        settingsRef.current = loaded
        setSettings(loaded)
        writingDaysRef.current = prefs.writingDays
        streakRef.current = streakStatus(prefs.writingDays, new Date())
        setStreak(streakRef.current)
        const equipped = [prefs.themeId, prefs.companionId, prefs.atmosphereId, prefs.typingSoundsId]
        for (const id of equipped) if (id) void loadBuiltinPack(id)
      })
      .catch((error) => console.error("Failed to load appearance preferences:", error))
      .finally(() => {
        if (!cancelled) setPrefsLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [loadBuiltinPack])

  // Writes changes that are still waiting when the page is hidden or closed.
  useEffect(() => {
    const pending = pendingWritesRef.current
    const flush = () => {
      for (const { timer, write } of Array.from(pending.values())) {
        window.clearTimeout(timer)
        write()
      }
    }
    window.addEventListener("pagehide", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      flush()
    }
  }, [])

  const packs = useMemo<PackEntry[]>(() => {
    const builtins: PackEntry[] = [...BUILTIN_THEMES, ...BUILTIN_ATMOSPHERES].map((manifest) => ({ manifest }))
    // Built-in files arrive in whatever order they finish loading; list them in a fixed order.
    const order = (entry: PackEntry) => BUILTIN_PACK_FILES.findIndex((file) => file.id === entry.manifest.id)
    const files = [...builtinFilePacks].sort((a, b) => order(a) - order(b))
    return [...builtins, ...files]
  }, [builtinFilePacks])

  // --- Theme ----------------------------------------------------------------------------------------

  // Until the saved choice can be looked up, the boot script's colors stay on screen.
  const ready = prefsLoaded && !pendingBuiltinIds.includes(settings.themeId)
  const classicEntry = packs[0]
  const activeTheme = findItem(packs, settings.themeId, "theme") ?? classicEntry
  const isClassic = activeTheme.manifest.id === CLASSIC_THEME_ID
  const themeSpec = activeTheme.manifest.theme ?? CLASSIC_THEME.theme!
  const tone: ThemeTone = isClassic ? requestedTone : effectiveTone(themeSpec, requestedTone)
  // What this page shows: the writer's theme, or the brand look.
  const pageTone: ThemeTone = brandLook ? "light" : tone

  const themeVariables = useMemo(() => {
    if (isClassic) return null
    const result: Partial<Record<ThemeTone, ThemeVariables>> = {}
    if (themeSpec.light) result.light = deriveThemeVariables(themeSpec.light.colors, "light")
    if (themeSpec.dark) result.dark = deriveThemeVariables(themeSpec.dark.colors, "dark")
    return result
  }, [isClassic, themeSpec])

  // Paint before the browser does, and again after React's dev remount clears <html>.
  useLayoutEffect(() => {
    const root = document.documentElement
    if (brandLook) {
      withoutTransitions(() => {
        root.classList.remove("dark")
        root.style.colorScheme = "light"
        applyThemeVariables(root, null)
        root.dataset.appTheme = "brand"
      })
      return
    }
    if (!ready) {
      const cache = readBootCache()
      const cachedTone = cache && !cache[requestedTone] ? (cache.light ? "light" : "dark") : requestedTone
      root.classList.toggle("dark", cachedTone === "dark")
      root.style.colorScheme = cachedTone
      applyThemeVariables(root, cache?.[cachedTone] ?? null)
      // Leaving a brand page: drop its palette now rather than once the saved theme is looked up.
      if (root.dataset.appTheme === "brand") delete root.dataset.appTheme
      return
    }
    withoutTransitions(() => {
      root.classList.toggle("dark", tone === "dark")
      root.style.colorScheme = tone
      applyThemeVariables(root, themeVariables?.[tone] ?? null)
      root.dataset.appTheme = activeTheme.manifest.id
    })
    writeThemeBootCache(activeTheme.manifest.id, themeVariables)
  }, [brandLook, ready, requestedTone, tone, themeVariables, activeTheme.manifest.id])

  // Browser chrome follows the workspace color. Next puts fresh meta tags in <head> on some navigations,
  // after this effect has run, so they are colored again whenever <head> changes.
  useEffect(() => {
    if (!ready && !brandLook) return
    const variant = themeSpec[tone]
    const paint = () => {
      for (const meta of Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))) {
        if (meta.dataset.defaultColor === undefined) meta.dataset.defaultColor = meta.content
        const color = brandLook ? BRAND_CHROME_COLOR : !isClassic && variant ? variant.colors.background : meta.dataset.defaultColor
        if (meta.content !== color) meta.content = color
      }
    }
    paint()
    const observer = new MutationObserver(paint)
    observer.observe(document.head, { childList: true })
    return () => observer.disconnect()
  }, [ready, brandLook, isClassic, themeSpec, tone])

  const themeFiles = usePackFiles(isClassic ? null : activeTheme)

  // Paper texture and workspace backdrop.
  useEffect(() => {
    const root = document.documentElement
    const variant = brandLook ? undefined : themeSpec[tone]
    const texture = cssUrl(variant?.paperTexture ? themeFiles?.urls.get(variant.paperTexture) : undefined)
    const backdrop = cssUrl(variant?.backdrop ? themeFiles?.urls.get(variant.backdrop) : undefined)
    if (texture) root.style.setProperty("--paper-texture", texture)
    else root.style.removeProperty("--paper-texture")
    if (backdrop) root.style.setProperty("--workspace-backdrop", backdrop)
    else root.style.removeProperty("--workspace-backdrop")
  }, [brandLook, themeSpec, tone, themeFiles])

  // --- Page: font, layout ----------------------------------------------------------------------------

  // Any page font that ships with the app; one it no longer has goes back to Newsreader. They're declared
  // in CSS, so the page only needs the stack.
  const pageFont = getBuiltinFont(settings.pageFontId) ?? BUILTIN_FONTS[0]
  const activePageFontId = pageFont.id

  useEffect(() => {
    document.documentElement.style.setProperty("--paper-font", pageFont.stack)
  }, [pageFont])

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty("--page-line-height", String(settings.pageLayout.lineHeight))
    root.style.setProperty("--page-width", PAGE_WIDTHS[settings.pageLayout.width])
    root.dataset.paragraphs = settings.pageLayout.paragraphs
  }, [settings.pageLayout])

  // --- Companion -----------------------------------------------------------------------------------

  const companionEntry = findItem(packs, settings.companionId, "companion")
  const companionFiles = usePackFiles(companionEntry)
  const activeCompanion = useMemo<LoadedCompanion | null>(() => {
    const spec = companionEntry?.manifest.companion
    if (!spec || !companionFiles) return null
    const sprite = companionFiles.assets.get(spec.sprite.image)
    const spriteUrl = companionFiles.urls.get(spec.sprite.image)
    if (!sprite?.width || !sprite.height || !spriteUrl || !BLOB_URL.test(spriteUrl)) return null
    return {
      id: companionEntry.manifest.id,
      spec,
      spriteUrl,
      spriteWidth: sprite.width,
      spriteHeight: sprite.height,
      soundUrls: companionFiles.urls,
    }
  }, [companionEntry, companionFiles])

  // --- Writing streak --------------------------------------------------------------------------------

  // Word counts arrive with every keystroke, so they live in a ref. State follows at once when the streak
  // changes, and otherwise at most every few seconds, so today's count stays fresh without a render per key.
  useEffect(() => {
    if (!prefsLoaded) return
    let syncTimer: number | undefined
    const syncSoon = () => {
      if (syncTimer !== undefined) return
      syncTimer = window.setTimeout(() => {
        syncTimer = undefined
        streakRef.current = streakStatus(writingDaysRef.current, new Date())
        setStreak(streakRef.current)
      }, 3000)
    }
    const unsubscribe = subscribeWordsWritten((words) => {
      const now = new Date()
      const before = streakStatus(writingDaysRef.current, now)
      const log = addWordsToLog(writingDaysRef.current, words, now)
      writingDaysRef.current = log
      const after = streakStatus(log, now)
      streakRef.current = after
      // One moment at a time: a streak or a new day takes priority, and late night waits for the next words.
      const night = lateNightKey(now)
      if (!before.todayCounts && after.todayCounts && after.days >= 2) emitCompanionSignal("streakKept")
      else if (before.todayWords === 0) emitCompanionSignal("firstWordsToday")
      else if (night && lateNightRef.current !== night) {
        lateNightRef.current = night
        emitCompanionSignal("lateNight")
      }
      if (after.days !== before.days || after.todayCounts !== before.todayCounts) setStreak(after)
      else syncSoon()
      persist("writingDays", log, 1500)
    })
    // The streak can end or begin at midnight while the app is open.
    const timer = window.setInterval(() => {
      const next = streakStatus(writingDaysRef.current, new Date())
      streakRef.current = next
      setStreak((previous) => (previous.days === next.days && previous.todayCounts === next.todayCounts ? previous : next))
    }, 5 * 60 * 1000)
    return () => {
      unsubscribe()
      window.clearInterval(timer)
      window.clearTimeout(syncTimer)
    }
  }, [prefsLoaded, persist])

  // --- Choosing items --------------------------------------------------------------------------------

  const selectTheme = useCallback(
    (id: string) => {
      updateSetting("themeId", id)
      void loadBuiltinPack(id)
    },
    [loadBuiltinPack, updateSetting],
  )

  const selectCompanion = useCallback(
    (id: string | null) => {
      updateSetting("companionId", id)
      if (id) void loadBuiltinPack(id)
    },
    [loadBuiltinPack, updateSetting],
  )

  const selectAtmosphere = useCallback(
    (id: string | null) => {
      updateSetting("atmosphereId", id)
      if (id) void loadBuiltinPack(id)
    },
    [loadBuiltinPack, updateSetting],
  )

  const selectTypingSounds = useCallback(
    (id: string | null) => {
      updateSetting("typingSoundsId", id)
      if (id) void loadBuiltinPack(id)
    },
    [loadBuiltinPack, updateSetting],
  )

  const selectPageFont = useCallback(
    (id: string | null) => updateSetting("pageFontId", id === DEFAULT_PAGE_FONT_ID ? null : id),
    [updateSetting],
  )

  const setTypingVolume = useCallback((volume: number) => updateSetting("typingVolume", volume, 400), [updateSetting])
  const setCompanionSounds = useCallback((enabled: boolean) => updateSetting("companionSounds", enabled), [updateSetting])
  const setSpotlight = useCallback((mode: SpotlightMode) => updateSetting("spotlight", mode), [updateSetting])
  const setDailyWordGoal = useCallback((words: number) => updateSetting("dailyWordGoal", Math.max(0, Math.round(words))), [updateSetting])
  const setLucyVisits = useCallback((enabled: boolean) => updateSetting("lucyVisits", enabled), [updateSetting])
  const setLucyOnDesk = useCallback((enabled: boolean) => updateSetting("lucyOnDesk", enabled), [updateSetting])

  const setCompanionPersonality = useCallback(
    (patch: Partial<CompanionPersonality>) =>
      updateSetting("companionPersonality", { ...settingsRef.current.companionPersonality, ...patch }, 400),
    [updateSetting],
  )

  const setPageLayout = useCallback(
    (patch: Partial<PageLayout>) => updateSetting("pageLayout", { ...settingsRef.current.pageLayout, ...patch }, 300),
    [updateSetting],
  )

  // Puts on everything a pack file holds. With includeSounds false, its sounds wait until the writer turns them on.
  const equipPack = useCallback(
    (manifest: PackManifest, options: { includeSounds?: boolean } = {}) => {
      const includeSounds = options.includeSounds ?? true
      if (manifest.theme) selectTheme(manifest.id)
      if (manifest.companion) selectCompanion(manifest.id)
      if (manifest.atmosphere) selectAtmosphere(manifest.id)
      if (!includeSounds) return
      if (manifest.typing) selectTypingSounds(manifest.id)
    },
    [selectAtmosphere, selectCompanion, selectTheme, selectTypingSounds],
  )

  const loadPackAssets = useCallback(
    async (id: string) => {
      const entry = packs.find((pack) => pack.manifest.id === id)
      return entry?.assets ?? new Map<string, PackAsset>()
    },
    [packs],
  )

  // --- Managing packs --------------------------------------------------------------------------------

  // Takes off anything that came from a pack that's gone.
  const unequipPack = useCallback(
    (id: string) => {
      const current = settingsRef.current
      if (current.themeId === id) selectTheme(CLASSIC_THEME_ID)
      if (current.companionId === id) selectCompanion(null)
      if (current.atmosphereId === id) selectAtmosphere(null)
      if (current.typingSoundsId === id) selectTypingSounds(null)
    },
    [selectAtmosphere, selectCompanion, selectTheme, selectTypingSounds],
  )

  useEffect(() => {
    if (!prefsLoaded || droppedPacks.length === 0) return
    for (const id of droppedPacks) unequipPack(id)
    setDroppedPacks([])
  }, [prefsLoaded, droppedPacks, unequipPack])

  const activeAtmosphere = findItem(packs, settings.atmosphereId, "atmosphere")?.manifest.atmosphere ?? null
  const getStreakDays = useCallback(() => streakRef.current.days, [])

  const value = useMemo<AppearanceContextValue>(
    () => ({
      ...settings,
      themeId: activeTheme.manifest.id,
      companionId: companionEntry ? settings.companionId : null,
      ready,
      tone: pageTone,
      requestedTone,
      packs,
      activeTheme,
      activeCompanion,
      activeAtmosphere,
      activePageFontId,
      streak,
      getStreakDays,
      selectTheme,
      selectCompanion,
      selectAtmosphere,
      selectTypingSounds,
      selectPageFont,
      setTypingVolume,
      setCompanionSounds,
      setCompanionPersonality,
      setPageLayout,
      setSpotlight,
      setDailyWordGoal,
      setLucyVisits,
      setLucyOnDesk,
      equipPack,
      loadBuiltinPacks,
      loadPackFile,
      loadPackAssets,
    }),
    [
      settings,
      activeTheme,
      companionEntry,
      ready,
      pageTone,
      requestedTone,
      packs,
      activeCompanion,
      activeAtmosphere,
      activePageFontId,
      streak,
      getStreakDays,
      selectTheme,
      selectCompanion,
      selectAtmosphere,
      selectTypingSounds,
      selectPageFont,
      setTypingVolume,
      setCompanionSounds,
      setCompanionPersonality,
      setPageLayout,
      setSpotlight,
      setDailyWordGoal,
      setLucyVisits,
      setLucyOnDesk,
      equipPack,
      loadBuiltinPacks,
      loadPackFile,
      loadPackAssets,
    ],
  )

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
}
