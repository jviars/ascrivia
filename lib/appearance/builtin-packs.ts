// Content that ships with the app, written in the same manifest format creators use.
// Color-only themes and atmospheres live here, along with the bundled page fonts. Packs with art or sound
// ship as real .ascrivia-pack files in public/packs and are opened with the same reader as an imported pack.

import {
  PACK_FORMAT,
  PACK_SCHEMA_VERSION,
  parsePackManifest,
  type AtmosphereLayer,
  type PackManifest,
  type ThemeSpec,
} from "./package-format"

export const CLASSIC_THEME_ID = "ascrivia.classic"

const author = { name: "Ascrivia" }

const theme = (id: string, name: string, description: string, spec: ThemeSpec): PackManifest =>
  parsePackManifest(
    { format: PACK_FORMAT, schemaVersion: PACK_SCHEMA_VERSION, id, name, version: "1.0.0", author, description, theme: spec },
    { allowReservedId: true },
  )

// Lamplight, the default look, is drawn by app/globals.css directly. These colors only describe it for
// swatches. The id predates the name; saved choices use it.
export const CLASSIC_THEME = theme(CLASSIC_THEME_ID, "Lamplight", "Linen, paper and bookcloth green, with a lamplit night side. The default.", {
  light: {
    colors: {
      background: "#f4efe6",
      surface: "#fffcf6",
      text: "#241f1a",
      mutedText: "#5e554b",
      border: "#dcd2c2",
      accent: "#b9482a",
      accentText: "#fffcf6",
      paper: "#fffcf6",
      paperText: "#241f1a",
      chrome: "#1f3b35",
    },
  },
  dark: {
    colors: {
      background: "#171512",
      surface: "#211e19",
      text: "#ede6da",
      mutedText: "#b3a999",
      border: "#36302a",
      accent: "#e07a55",
      accentText: "#1a1310",
      paper: "#1f1c18",
      paperText: "#f3ede3",
      chrome: "#14231e",
    },
  },
})

export const BUILTIN_THEMES: PackManifest[] = [
  CLASSIC_THEME,
  // The look Ascrivia had before Lamplight, kept for writers who liked it.
  theme("ascrivia.slate", "Slate", "Cool grays with a warm sheet of paper. The original look.", {
    light: {
      colors: {
        background: "#f6f7f8",
        surface: "#ffffff",
        text: "#020817",
        mutedText: "#64748b",
        border: "#e2e8f0",
        accent: "#0f172a",
        accentText: "#f8fafc",
        paper: "#f7f3ea",
        paperText: "#241e18",
        chrome: "#1e293b",
      },
    },
    dark: {
      colors: {
        background: "#080a10",
        surface: "#191d29",
        text: "#f8fafc",
        mutedText: "#b0b6c2",
        border: "#353a48",
        accent: "#f8fafc",
        accentText: "#0f172a",
        paper: "#171614",
        paperText: "#ffffff",
        chrome: "#05070c",
      },
    },
  }),
  theme("ascrivia.parchment", "Parchment", "Ink-brown on aged cream, with a lamplit night side.", {
    light: {
      colors: {
        background: "#efe8dc",
        surface: "#f9f5ee",
        text: "#2e2620",
        mutedText: "#74665a",
        accent: "#7c4a2d",
        paper: "#fbf7ef",
        paperText: "#2e2620",
        highlight: "#e0b44c",
        mention: "#9a5b34",
      },
    },
    dark: {
      colors: {
        background: "#1a1713",
        surface: "#24201b",
        text: "#ede4d6",
        mutedText: "#b3a691",
        accent: "#d9a76a",
        paper: "#211d18",
        paperText: "#ede4d6",
        highlight: "#d9a441",
        mention: "#d9a76a",
      },
    },
  }),
  theme("ascrivia.evergreen", "Evergreen", "Forest greens for long sessions.", {
    light: {
      colors: {
        background: "#e6eee8",
        surface: "#f5f9f5",
        text: "#17251c",
        mutedText: "#5b6d61",
        accent: "#2f6b47",
        paper: "#f8fbf6",
        paperText: "#1c2a21",
        mention: "#2f6b47",
      },
    },
    dark: {
      colors: {
        background: "#0e1813",
        surface: "#15221a",
        text: "#e2eee5",
        mutedText: "#9fb5a6",
        accent: "#6fbf8b",
        paper: "#132019",
        paperText: "#e4efe7",
        mention: "#6fbf8b",
      },
    },
  }),
  theme("ascrivia.midnight", "Midnight", "Deep blue ink, for writing after dark. Always dark.", {
    dark: {
      colors: {
        background: "#0a0f1e",
        surface: "#121a30",
        text: "#e6ebf5",
        mutedText: "#9aa7c2",
        accent: "#8fb3ff",
        accentText: "#0a1022",
        paper: "#0f1628",
        paperText: "#e8edf7",
        mention: "#8fb3ff",
      },
    },
  }),
]

const atmosphere = (id: string, name: string, description: string, layers: AtmosphereLayer[]): PackManifest =>
  parsePackManifest(
    { format: PACK_FORMAT, schemaVersion: PACK_SCHEMA_VERSION, id, name, version: "1.0.0", author, description, atmosphere: { name, layers } },
    { allowReservedId: true },
  )

// Weather & Night's three, and the Study's sunbeam. Embers come with Hearth, as its Hearth glow.
export const BUILTIN_ATMOSPHERES: PackManifest[] = [
  atmosphere("ascrivia.rainfall", "Rainfall", "Steady rain past the window, misting where it lands.", [{ effect: "rain", density: 0.55, speed: 1, opacity: 0.8 }]),
  atmosphere("ascrivia.snowfall", "Snowfall", "Slow, soft snow, some of it close enough to blur.", [{ effect: "snow", density: 0.55, speed: 0.8, opacity: 0.9 }]),
  atmosphere("ascrivia.fireflies", "Fireflies", "A summer night, out past the porch.", [{ effect: "fireflies", density: 0.55, speed: 0.7, opacity: 0.95 }]),
  atmosphere("ascrivia.sunbeam", "Sunbeam", "Shafts of afternoon sun, with dust turning in them.", [{ effect: "dust", density: 0.5, speed: 0.6, opacity: 0.8 }]),
]

// Page fonts that ship with the app (public/fonts/page, declared in app/globals.css). Every writer can set
// the page in any of them from Settings; none is sold. The page is set in Newsreader until they pick
// another. The phone app bundles the same fonts and keeps the same list (lib/packs/manifest.dart there).
export type FontGroup = "serif" | "sans" | "mono" | "reading"

export interface BuiltinFont {
  id: string
  name: string
  stack: string
  description: string
  group: FontGroup
}

export const FONT_GROUPS: { group: FontGroup; label: string }[] = [
  { group: "serif", label: "Serif" },
  { group: "sans", label: "Sans-serif" },
  { group: "mono", label: "Typewriter" },
  { group: "reading", label: "Easier reading" },
]

export const DEFAULT_PAGE_FONT_ID = "ascrivia.newsreader"
export const HYPERLEGIBLE_FONT_ID = "ascrivia.atkinson-hyperlegible"

const serifStack = (family: string) => `"${family}", Georgia, serif`
const sansStack = (family: string) => `"${family}", system-ui, sans-serif`
const monoStack = (family: string) => `"${family}", "Courier New", monospace`

export const BUILTIN_FONTS: BuiltinFont[] = [
  { id: DEFAULT_PAGE_FONT_ID, name: "Newsreader", stack: serifStack("Newsreader"), description: "Bookish and calm. The default.", group: "serif" },
  { id: "ascrivia.literata", name: "Literata", stack: serifStack("Literata"), description: "Made for long reading, like a book in an armchair by the window.", group: "serif" },
  { id: "ascrivia.lora", name: "Lora", stack: serifStack("Lora"), description: "Soft, calligraphic curves, like a garden journal.", group: "serif" },
  { id: "ascrivia.merriweather", name: "Merriweather", stack: serifStack("Merriweather"), description: "Sturdy and warm, like a book by the fire.", group: "serif" },
  { id: "ascrivia.eb-garamond", name: "EB Garamond", stack: serifStack("EB Garamond"), description: "An old-style book face, like a well-made novel.", group: "serif" },
  { id: "ascrivia.source-serif", name: "Source Serif", stack: serifStack("Source Serif 4"), description: "Clear and modern, and steady on any screen.", group: "serif" },
  { id: "ascrivia.crimson-pro", name: "Crimson Pro", stack: serifStack("Crimson Pro"), description: "Fine and a little old-fashioned, for literary pages.", group: "serif" },
  { id: "ascrivia.alegreya", name: "Alegreya", stack: serifStack("Alegreya"), description: "Lively, with a calligrapher's rhythm. Made for literature.", group: "serif" },
  { id: "ascrivia.charis", name: "Charis", stack: serifStack("Charis SIL"), description: "Sturdy and open, easy on the eyes for hours.", group: "serif" },
  { id: "ascrivia.inter", name: "Inter", stack: sansStack("Inter"), description: "Plain and even. Nothing between you and the words.", group: "sans" },
  { id: "ascrivia.source-sans", name: "Source Sans", stack: sansStack("Source Sans 3"), description: "Friendly and open.", group: "sans" },
  { id: "ascrivia.ibm-plex-sans", name: "IBM Plex Sans", stack: sansStack("IBM Plex Sans"), description: "Crisp, with a little engineering in it.", group: "sans" },
  { id: "ascrivia.courier-prime", name: "Courier Prime", stack: monoStack("Courier Prime"), description: "A typewriter face, and the one screenplays are set in.", group: "mono" },
  { id: "ascrivia.ibm-plex-mono", name: "IBM Plex Mono", stack: monoStack("IBM Plex Mono"), description: "Even-width letters, like a modern typewriter.", group: "mono" },
  { id: HYPERLEGIBLE_FONT_ID, name: "Atkinson Hyperlegible", stack: sansStack("Atkinson Hyperlegible"), description: "Letters that are hard to mistake.", group: "reading" },
  { id: "ascrivia.lexend", name: "Lexend", stack: sansStack("Lexend"), description: "Wide and evenly spaced, made to be easier to read.", group: "reading" },
  { id: "ascrivia.opendyslexic", name: "OpenDyslexic", stack: sansStack("OpenDyslexic"), description: "Letters weighted at the bottom. Some readers with dyslexia find it easier.", group: "reading" },
]

export const getBuiltinFont = (id: string | null | undefined) => BUILTIN_FONTS.find((font) => font.id === id) ?? null

// Packs with art or sound, served from public/packs and opened with the normal reader. The Stationer
// (stationer.ts) decides who may use them.
// Regenerate them with `npm run packs:build`.
export const BUILTIN_PACK_FILES: { id: string; url: string }[] = [
  { id: "ascrivia.hearth", url: "/packs/hearth.ascrivia-pack" },
  { id: "ascrivia.typewriter", url: "/packs/typewriter.ascrivia-pack" },
  { id: "ascrivia.mechanical", url: "/packs/mechanical.ascrivia-pack" },
  { id: "ascrivia.pencil", url: "/packs/pencil.ascrivia-pack" },
  { id: "ascrivia.greenhouse", url: "/packs/greenhouse.ascrivia-pack" },
  { id: "ascrivia.night-train", url: "/packs/night-train.ascrivia-pack" },
  { id: "ascrivia.maple-hollow", url: "/packs/maple-hollow.ascrivia-pack" },
]
