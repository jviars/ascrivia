// Profile looks come from presets: a theme, an accent color, a heading font, and blocks in an order
// the writer picks. Profiles never take custom HTML or CSS, so one profile can't break or attack another.
// Besides Ascrivia's plain themes, a writer can wear a look from a Stationer pack they own: its colors
// and banner art, an effect over the banner, and a frame for their avatar (lib/appearance/stationer.ts).
// The frame and effect are chosen apart from the look, so they mix.

import type { AtmosphereLayer } from "../appearance/package-format"
import { PROFILE_LOOKS, getProfileLook } from "../appearance/stationer"
import type { PackProfileId, ProfileBlockType, ProfileCustomization, ProfileFontId, ProfileThemeId, User } from "./types"

export interface ProfileTheme {
  id: ProfileThemeId | PackProfileId
  label: string
  // Profile cards keep their own look whatever mode the viewer's app is in.
  tone: "light" | "dark"
  // Colors for the profile card. Each pair is checked to read clearly.
  surface: string
  surfaceAlt: string
  text: string
  muted: string
  border: string
  // Pack looks only: the accent they start with, and art for the banner.
  accent?: string
  banner?: string
}

export const PROFILE_THEMES: ProfileTheme[] = [
  { id: "parchment", label: "Parchment", tone: "light", surface: "#f6efe2", surfaceAlt: "#ece2cf", text: "#2b2118", muted: "#6b5a47", border: "#d9c9ad" },
  { id: "midnight", label: "Midnight", tone: "dark", surface: "#121826", surfaceAlt: "#1b2335", text: "#eef1f8", muted: "#a5afc4", border: "#2c3650" },
  { id: "forest", label: "Forest", tone: "light", surface: "#eaf1ea", surfaceAlt: "#dbe7db", text: "#17261b", muted: "#4d6553", border: "#bfd2c1" },
  { id: "rose", label: "Rose", tone: "light", surface: "#f8ecee", surfaceAlt: "#f0dde1", text: "#2d1a1f", muted: "#76545c", border: "#e2c3ca" },
  { id: "ink", label: "Ink", tone: "light", surface: "#fbfbfa", surfaceAlt: "#f0f0ee", text: "#121212", muted: "#5b5b58", border: "#dededa" },
  { id: "harbor", label: "Harbor", tone: "light", surface: "#e8f0f5", surfaceAlt: "#d8e5ee", text: "#13222d", muted: "#4b6271", border: "#bccfdc" },
]

export const PROFILE_FONTS: { id: ProfileFontId; label: string; stack: string }[] = [
  { id: "serif", label: "Book serif", stack: 'Merriweather, Lora, Georgia, "Times New Roman", serif' },
  { id: "sans", label: "Clean sans", stack: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "script", label: "Quill script", stack: 'var(--font-wordmark)' },
  { id: "typewriter", label: "Typewriter", stack: '"Courier Prime", "American Typewriter", "Courier New", ui-monospace, monospace' },
]

export const PROFILE_BLOCKS: { type: ProfileBlockType; label: string; description: string }[] = [
  { type: "about", label: "About", description: "Your bio, pronouns, genres, and links." },
  { type: "currently-writing", label: "Currently writing", description: "A project's title, genre, and progress. Never its text." },
  { type: "badge-shelf", label: "Keepsake shelf", description: "Up to six keepsakes you're proud of." },
  { type: "published", label: "Published works", description: "Books you've put on the circle's shelf." },
  { type: "favorite-books", label: "Favorite books", description: "Books that made you want to write." },
  { type: "moodboard", label: "Moodboard", description: "Up to six images for the feel of your story." },
  { type: "stats", label: "Writing stats", description: "Words written and days you showed up." },
  { type: "favorite-line", label: "Favorite line", description: "A sentence you love, yours or someone else's." },
]

export const AVATAR_COLORS = ["#8a5a44", "#3f6e5a", "#4b5d8c", "#8c4b6b", "#6b5a2f", "#2f6b73", "#7a4f9a", "#a0522d"]

export const MAX_FEATURED_BADGES = 6
export const MAX_MOODBOARD_IMAGES = 6
export const MAX_FAVORITE_BOOKS = 8
export const MAX_LINKS = 4

export const DEFAULT_PROFILE_BLOCKS: ProfileBlockType[] = ["about", "currently-writing", "badge-shelf", "published", "stats"]

export const createDefaultProfile = (): ProfileCustomization => ({
  themeId: "parchment",
  frame: null,
  effect: null,
  accent: "#8a5a44",
  headingFont: "serif",
  blocks: [...DEFAULT_PROFILE_BLOCKS],
  featuredBadges: [],
  favoriteBooks: [],
  favoriteLine: { text: "", source: "" },
  moodboard: [],
  currentProjectId: null,
  currentGenre: "",
})

export type PackProfileTheme = ProfileTheme & { id: PackProfileId }

const packTheme = (id: string | undefined): PackProfileTheme | null => {
  const found = getProfileLook(id)
  if (!found) return null
  const { item } = found
  const { tone, surface, surfaceAlt, text, muted, border, accent, banner } = item.look
  return { id: item.source as PackProfileId, label: item.name, tone, surface, surfaceAlt, text, muted, border, accent, banner }
}

export const getProfileTheme = (id: ProfileThemeId | PackProfileId | string | undefined): ProfileTheme => {
  return PROFILE_THEMES.find((theme) => theme.id === id) ?? packTheme(id) ?? PROFILE_THEMES[0]
}

export const isPackProfileId = (id: unknown): id is PackProfileId => typeof id === "string" && getProfileLook(id) !== null

// The art for an avatar frame, from the pack look it belongs to: still, or moving.
export const profileFrameUrl = (id: string | null | undefined, live = false): string | null => {
  const look = getProfileLook(id)?.item.look
  return (live ? look?.liveFrame : look?.frame) ?? null
}

// The effect a writer has chosen, from the pack look it belongs to.
export const profileEffect = (id: string | null | undefined): { name: string; layers: AtmosphereLayer[] } | null => {
  const look = getProfileLook(id)?.item.look
  return look ? { name: look.effectName, layers: look.motion } : null
}

// The packs' looks, in the Stationer's order.
export const PACK_PROFILE_THEMES: PackProfileTheme[] = PROFILE_LOOKS.map(({ item }) => packTheme(item.source)!)

export const getProfileFontStack = (id: ProfileFontId | string | undefined): string => {
  return (PROFILE_FONTS.find((font) => font.id === id) ?? PROFILE_FONTS[0]).stack
}

const HEX = /^#[0-9a-f]{6}$/i

export const isHexColor = (value: unknown): value is string => typeof value === "string" && HEX.test(value)

const channel = (value: number) => {
  const scaled = value / 255
  return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
}

export const relativeLuminance = (hex: string): number => {
  const red = Number.parseInt(hex.slice(1, 3), 16)
  const green = Number.parseInt(hex.slice(3, 5), 16)
  const blue = Number.parseInt(hex.slice(5, 7), 16)
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
}

export const contrastRatio = (first: string, second: string): number => {
  const a = relativeLuminance(first)
  const b = relativeLuminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

// Accent text and buttons need 3:1 against the profile background (WCAG for large text and UI parts).
export const MIN_ACCENT_CONTRAST = 3

export const accentContrast = (accent: string, themeId: ProfileThemeId | PackProfileId): number => {
  if (!isHexColor(accent)) return 0
  return contrastRatio(accent, getProfileTheme(themeId).surface)
}

// White or near-black, whichever reads better on the accent.
export const readableOn = (hex: string): string => {
  if (!isHexColor(hex)) return "#ffffff"
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, "#141414") ? "#ffffff" : "#141414"
}

const BLOCK_TYPES = new Set(PROFILE_BLOCKS.map((block) => block.type))
const THEME_IDS = new Set<string>(PROFILE_THEMES.map((theme) => theme.id))
const FONT_IDS = new Set(PROFILE_FONTS.map((font) => font.id))

const cleanText = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "")

// Keeps a profile within the presets and limits, whatever the editor or an old record sent. Whether the
// writer owns a pack look is checked where the profile is saved (local-api.ts, updateMe).
export const normalizeProfile = (raw: Partial<ProfileCustomization> | undefined): ProfileCustomization => {
  const base = createDefaultProfile()
  if (!raw) return base
  const themeId = THEME_IDS.has(raw.themeId as string) || isPackProfileId(raw.themeId) ? (raw.themeId as ProfileCustomization["themeId"]) : base.themeId
  // A pack look's own accent is always readable on it; another that isn't falls back to that.
  const fallbackAccent = getProfileTheme(themeId).accent ?? base.accent
  const accent = isHexColor(raw.accent) && accentContrast(raw.accent, themeId) >= MIN_ACCENT_CONTRAST ? raw.accent : fallbackAccent
  const blocks = Array.isArray(raw.blocks)
    ? raw.blocks.filter((block, index, list): block is ProfileBlockType => BLOCK_TYPES.has(block) && list.indexOf(block) === index)
    : base.blocks
  return {
    themeId,
    frame: isPackProfileId(raw.frame) ? raw.frame : null,
    // A profile saved before effects could be chosen has the effect of the look it wears.
    effect: raw.effect === undefined ? (isPackProfileId(themeId) ? themeId : null) : isPackProfileId(raw.effect) ? raw.effect : null,
    accent,
    headingFont: FONT_IDS.has(raw.headingFont as ProfileFontId) ? (raw.headingFont as ProfileFontId) : base.headingFont,
    blocks,
    featuredBadges: Array.isArray(raw.featuredBadges)
      ? raw.featuredBadges.filter((id): id is string => typeof id === "string").slice(0, MAX_FEATURED_BADGES)
      : [],
    favoriteBooks: Array.isArray(raw.favoriteBooks)
      ? raw.favoriteBooks
          .map((book) => ({ title: cleanText(book?.title, 120), author: cleanText(book?.author, 80) }))
          .filter((book) => book.title)
          .slice(0, MAX_FAVORITE_BOOKS)
      : [],
    favoriteLine: {
      text: cleanText(raw.favoriteLine?.text, 280),
      source: cleanText(raw.favoriteLine?.source, 120),
    },
    moodboard: Array.isArray(raw.moodboard)
      ? raw.moodboard.filter((id): id is string => typeof id === "string").slice(0, MAX_MOODBOARD_IMAGES)
      : [],
    currentProjectId: typeof raw.currentProjectId === "string" ? raw.currentProjectId : null,
    currentGenre: cleanText(raw.currentGenre, 40),
  }
}

export const buildNewUser = (input: { id: string; handle: string; displayName: string; createdAt: string; avatarColor?: string }): User => ({
  id: input.id,
  handle: normalizeHandle(input.handle),
  displayName: input.displayName.trim().slice(0, 50) || "New writer",
  pronouns: "",
  bio: "",
  genres: [],
  links: [],
  avatarMediaId: null,
  bannerMediaId: null,
  avatarColor: input.avatarColor ?? AVATAR_COLORS[Math.abs(hashString(input.id)) % AVATAR_COLORS.length],
  profile: createDefaultProfile(),
  showStats: true,
  createdAt: input.createdAt,
})

const hashString = (value: string): number => {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) hash = (hash * 31 + value.charCodeAt(index)) | 0
  return hash
}

export const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/

export const normalizeHandle = (value: string): string => value.trim().replace(/^@/, "").toLowerCase()

// A handle to start from for a pen name, as the setup and join forms fill it in: lowercase letters,
// numbers and underscores.
export const suggestHandle = (name: string): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20)

// Handles that would look like they speak for the circle or its app.
const RESERVED_HANDLES = new Set(["ascrivia", "admin", "administrator", "support", "help", "staff", "team", "official", "moderator", "mod", "system", "root", "security", "news"])

export const handleProblem = (value: string): string | null => {
  const handle = normalizeHandle(value)
  if (handle.length < 3) return "Handles need at least 3 characters."
  if (handle.length > 20) return "Handles can be at most 20 characters."
  if (!HANDLE_PATTERN.test(handle)) return "Use lowercase letters, numbers, and underscores."
  if (RESERVED_HANDLES.has(handle) || handle.startsWith("ascrivia")) return "That handle is reserved. Try another."
  return null
}
