"use client"

import { STORAGE_KEYS, readLocalStorage } from "./brand"
import { cleanText, isValidPackId } from "./appearance/package-format"
import { CLASSIC_THEME_ID } from "./appearance/builtin-packs"

export type AppTheme = "light" | "dark" | "system"
export type PaperAppearance = "matched" | "manuscript"

export function normalizePaperAppearance(value: unknown): PaperAppearance {
  return value === "manuscript" ? "manuscript" : "matched"
}

export function normalizeTheme(value: unknown): AppTheme {
  if (value === "light" || value === "dark" || value === "system") {
    return value
  }
  // Legacy theme migration
  if (value === "muted-elegance") {
    return "system"
  }
  return "system"
}

export type SpotlightMode = "off" | "paragraph" | "sentence"
export type PageWidth = "narrow" | "standard" | "wide"
export type ParagraphStyle = "spaced" | "indented"
export type CompanionCorner = "right" | "left"
export type CompanionSize = "small" | "medium" | "large"

// How the page looks on screen. Exports keep their own layout.
export interface PageLayout {
  lineHeight: number
  width: PageWidth
  paragraphs: ParagraphStyle
}

export interface CompanionPersonality {
  // Names writers give their companions, keyed by pack id.
  names: Record<string, string>
  corner: CompanionCorner
  size: CompanionSize
  bubbles: boolean
}

export const DEFAULT_PAGE_LAYOUT: PageLayout = { lineHeight: 1.8, width: "standard", paragraphs: "spaced" }
export const DEFAULT_COMPANION_PERSONALITY: CompanionPersonality = { names: {}, corner: "right", size: "medium", bubbles: true }
export const PAGE_LINE_HEIGHT_RANGE = { min: 1.4, max: 2.4 } as const
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const MAX_WRITING_DAYS = 120

const clampUnit = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(1, Math.max(0, value)) * 100) / 100 : fallback

const optionalPackId = (value: unknown): string | null => (isValidPackId(value) ? value : null)

export function normalizePageLayout(raw: unknown): PageLayout {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const lineHeight =
    typeof value.lineHeight === "number" && Number.isFinite(value.lineHeight)
      ? Math.round(Math.min(PAGE_LINE_HEIGHT_RANGE.max, Math.max(PAGE_LINE_HEIGHT_RANGE.min, value.lineHeight)) * 20) / 20
      : DEFAULT_PAGE_LAYOUT.lineHeight
  const width = value.width === "narrow" || value.width === "wide" ? value.width : "standard"
  const paragraphs = value.paragraphs === "indented" ? "indented" : "spaced"
  return { lineHeight, width, paragraphs }
}

function normalizeCompanionPersonality(raw: unknown): CompanionPersonality {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const names: Record<string, string> = {}
  const rawNames = value.names && typeof value.names === "object" ? (value.names as Record<string, unknown>) : {}
  for (const [id, name] of Object.entries(rawNames).slice(0, 32)) {
    if (!isValidPackId(id) || typeof name !== "string") continue
    const cleaned = cleanText(name).slice(0, 24)
    if (cleaned) names[id] = cleaned
  }
  return {
    names,
    corner: value.corner === "left" ? "left" : "right",
    size: value.size === "small" || value.size === "large" ? value.size : "medium",
    bubbles: value.bubbles !== false,
  }
}

function normalizeWritingDays(raw: unknown): Record<string, number> {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const entries = Object.entries(value)
    .filter((entry): entry is [string, number] => DAY_KEY.test(entry[0]) && typeof entry[1] === "number" && Number.isFinite(entry[1]))
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, MAX_WRITING_DAYS)
  return Object.fromEntries(entries.map(([day, words]) => [day, Math.min(1_000_000, Math.max(0, Math.round(words)))]))
}

export function normalizeSpotlight(value: unknown): SpotlightMode {
  return value === "paragraph" || value === "sentence" ? value : "off"
}

// Preferences belong to this device (theme, sounds, page layout), not to the account.
export interface UserPreferences {
  theme: AppTheme
  fontSize: string
  typewriterScrolling: boolean
  paperAppearance: PaperAppearance
  showPageLines: boolean
  // Print layout: the writing room shows each document on the PDF's own sheets (components/page-view.tsx).
  pageView: boolean
  // Equipped pack items. Each kind is chosen on its own, so writers can mix creators.
  themeId: string
  companionId: string | null
  atmosphereId: string | null
  typingSoundsId: string | null
  pageFontId: string | null
  typingVolume: number
  companionSounds: boolean
  companionPersonality: CompanionPersonality
  pageLayout: PageLayout
  spotlight: SpotlightMode
  // Words written per local day, across every project; companions grow with the streak.
  writingDays: Record<string, number>
  // New words a writer aims for each day, across every project. 0 means no goal.
  dailyWordGoal: number
  // Whether Lucy brings keepsakes, ink and important notifications (lib/lucy/courier.ts).
  lucyVisits: boolean
  // Whether Lucy keeps the writer company on the desk and in the reader (components/lucy/desk-lucy.tsx).
  lucyOnDesk: boolean
}

export const DAILY_WORD_GOALS = [0, 250, 500, 750, 1000, 1500, 2000] as const
export const DEFAULT_DAILY_WORD_GOAL = 500

function normalizeDailyWordGoal(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_DAILY_WORD_GOAL
  return Math.min(100_000, Math.max(0, Math.round(value)))
}

// Default preferences
const defaultPreferences: UserPreferences = {
  theme: "system",
  fontSize: "16",
  typewriterScrolling: false,
  paperAppearance: "matched",
  showPageLines: true,
  pageView: false,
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
  writingDays: {},
  dailyWordGoal: DEFAULT_DAILY_WORD_GOAL,
  lucyVisits: true,
  lucyOnDesk: true,
}

function normalizePreferences(raw: unknown): UserPreferences {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}

  return {
    theme: normalizeTheme(value.theme),
    fontSize: typeof value.fontSize === "string" && value.fontSize ? value.fontSize : defaultPreferences.fontSize,
    typewriterScrolling: value.typewriterScrolling === true,
    paperAppearance: normalizePaperAppearance(value.paperAppearance),
    showPageLines: value.showPageLines !== false,
    pageView: value.pageView === true,
    themeId: isValidPackId(value.themeId) ? value.themeId : CLASSIC_THEME_ID,
    companionId: optionalPackId(value.companionId),
    atmosphereId: optionalPackId(value.atmosphereId),
    typingSoundsId: optionalPackId(value.typingSoundsId),
    pageFontId: optionalPackId(value.pageFontId),
    typingVolume: clampUnit(value.typingVolume, defaultPreferences.typingVolume),
    companionSounds: value.companionSounds === true,
    companionPersonality: normalizeCompanionPersonality(value.companionPersonality),
    pageLayout: normalizePageLayout(value.pageLayout),
    spotlight: normalizeSpotlight(value.spotlight),
    writingDays: normalizeWritingDays(value.writingDays),
    dailyWordGoal: normalizeDailyWordGoal(value.dailyWordGoal),
    lucyVisits: value.lucyVisits !== false,
    lucyOnDesk: value.lucyOnDesk !== false,
  }
}

// Load preferences from storage
export async function loadPreferences(): Promise<UserPreferences> {
  try {
    const preferencesString = readLocalStorage(STORAGE_KEYS.preferences)
    if (!preferencesString) {
      // Save default preferences
      await savePreferences(defaultPreferences)
      return defaultPreferences
    }

    try {
      return normalizePreferences(JSON.parse(preferencesString))
    } catch (error) {
      console.error("Failed to parse preferences:", error)
      return { ...defaultPreferences }
    }
  } catch (error) {
    console.error("Failed to load preferences:", error)
    return { ...defaultPreferences }
  }
}

// Save preferences to storage
export async function savePreferences(preferences: UserPreferences): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEYS.preferences, JSON.stringify(preferences))
  } catch (error) {
    console.error("Failed to save preferences:", error)
    throw error
  }
}

// Each update reads, changes, and writes the whole file, so updates run one at a time;
// otherwise two quick changes (a theme and a companion, say) could each overwrite the other.
let preferenceUpdates: Promise<unknown> = Promise.resolve()

function queuePreferenceUpdate(write: () => Promise<void>): Promise<void> {
  const update = preferenceUpdates.then(write)
  preferenceUpdates = update.catch(() => {})
  return update
}

// Update a single preference
export function updatePreference<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]): Promise<void> {
  return queuePreferenceUpdate(() => writePreference(key, value))
}

async function writePreference<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]): Promise<void> {
  try {
    // Load current preferences
    const preferences = await loadPreferences()

    // Update the preference
    if (key === "theme") {
      preferences.theme = normalizeTheme(value)
    } else {
      preferences[key] = value
    }

    // Save the updated preferences
    await savePreferences(preferences)
  } catch (error) {
    console.error(`Failed to update preference ${key}:`, error)
    throw error
  }
}
