// The Stationer: Ascrivia's catalogue of packs. Every pack is made by Ascrivia's studio; writers can't
// import their own. A Stationer pack is a set of items (themes, companions, atmospheres, typing sounds,
// profile looks) offered together, every pack is everyone's, and each item can be used on its own. Writing-room items come from pack files (package-format.ts) and the built-in lists
// (builtin-packs.ts). A pack file holds at most one item of each kind, so a pack like House Themes
// gathers items from several files. Profile looks aren't in pack files: other writers see them, so
// their colors are here and their art is small static files in public/packs/profiles, which another
// writer's browser loads without downloading the pack.
//
// Every pack holds things that belong together. Hearth, Greenhouse, Night Train and Maple Hollow are
// places, each with one of every kind of item: a theme, a companion that grows with a streak, an
// atmosphere, typing sounds and a profile look. The other packs gather the rest by what they're for:
// the house colors, weather on the desk, and a writer's study. Page fonts aren't in packs: every writer
// picks from all of them in Settings (BUILTIN_FONTS in builtin-packs.ts).
//
// Plain data, read by the browser and by Ascrivia's server.
// scripts/creator-packs-check.ts checks that every item points at something real and that names and
// colors match their pack files.

import { BUILTIN_ATMOSPHERES, BUILTIN_THEMES } from "./builtin-packs"
import type { AtmosphereLayer, PackItemKind, ThemeSpec, ThemeTone } from "./package-format"

// Writing-room items, plus profile looks, which dress the writer's public profile instead. Pack files can
// still describe a page font, but the Stationer doesn't offer fonts.
export type StationerItemKind = Exclude<PackItemKind, "font"> | "profile"

export interface ThemeSwatch {
  background: string
  paper: string
  text: string
  accent: string
  chrome: string
}

// A look for the writer's public profile. The card keeps these colors whatever the viewer's app looks
// like, so text, muted and accent are each checked to read on surface (scripts/community-check.ts).
export interface ProfileLook {
  tone: ThemeTone
  surface: string
  surfaceAlt: string
  text: string
  muted: string
  border: string
  // The accent a look starts with. Writers can change it.
  accent: string
  // Art across the top of the profile, and a ring around the writer's picture wherever it shows: still
  // in lists, and moving (liveFrame) where the picture is large. All SVG files under
  // public/packs/profiles, shown as images, so they can't run anything.
  banner: string
  frame: string
  liveFrame: string
  // The effect: drawn over the banner the way atmospheres are drawn on the desk. Writers can wear any
  // look's effect over any banner, their own image included, or none.
  effectName: string
  motion: AtmosphereLayer[]
}

interface ItemBase {
  // The pack file or built-in list entry the item comes from: what the writer's settings store.
  source: string
  name: string
  blurb: string
}

export type StationerItem =
  | (ItemBase & { kind: "theme"; swatch: Partial<Record<ThemeTone, ThemeSwatch>> })
  // preview: an image of the companion at rest. stages: how it looks as a writing streak grows. lines: a
  // couple of the things it says, from its pack file.
  | (ItemBase & { kind: "companion"; preview: string; lines: string[]; stages?: { name: string; streak: number; preview: string }[] })
  // layers: the atmosphere exactly as its pack file draws it, so previews show the real thing.
  | (ItemBase & { kind: "atmosphere"; layers: AtmosphereLayer[] })
  | (ItemBase & { kind: "typing" })
  | (ItemBase & { kind: "profile"; look: ProfileLook })

export type StationerItemOf<K extends StationerItemKind> = Extract<StationerItem, { kind: K }>

export interface StationerPack {
  id: string
  name: string
  description: string
  // Colors for the pack's cover and the places it's tinted: a ground, ink on it, and an accent.
  palette: { ground: string; ink: string; accent: string }
  items: StationerItem[]
}

/* ---------- built-in items, described from the manifests they come from ---------- */

export const swatchOf = (spec: ThemeSpec | undefined): Partial<Record<ThemeTone, ThemeSwatch>> => {
  const swatch: Partial<Record<ThemeTone, ThemeSwatch>> = {}
  for (const tone of ["light", "dark"] as const) {
    const colors = spec?.[tone]?.colors
    if (!colors) continue
    swatch[tone] = {
      background: colors.background,
      paper: colors.paper ?? colors.surface ?? colors.background,
      text: colors.paperText ?? colors.text,
      accent: colors.accent,
      chrome: colors.chrome ?? colors.text,
    }
  }
  return swatch
}

const builtinTheme = (source: string): StationerItem => {
  const manifest = BUILTIN_THEMES.find((entry) => entry.id === source)
  if (!manifest) throw new Error(`No built-in theme ${source}`)
  return { kind: "theme", source, name: manifest.name, blurb: manifest.description ?? "", swatch: swatchOf(manifest.theme) }
}

const builtinAtmosphere = (source: string): StationerItem => {
  const manifest = BUILTIN_ATMOSPHERES.find((entry) => entry.id === source)
  if (!manifest?.atmosphere) throw new Error(`No built-in atmosphere ${source}`)
  return { kind: "atmosphere", source, name: manifest.name, blurb: manifest.description ?? "", layers: manifest.atmosphere.layers }
}

const preview = (name: string) => `/packs/previews/${name}.png`
const profileArt = (name: string) => `/packs/profiles/${name}.svg`

/* ---------- the catalogue ---------------------------------------------------------- */

export const STATIONER_PACKS: StationerPack[] = [
  {
    id: "maple-hollow",
    name: "Maple Hollow",
    description: "Fall at the edge of the woods: maple leaves coming down, dry leaves underfoot, and a black cat who grows bolder as your streak does.",
    palette: { ground: "#ece0cb", ink: "#2b2016", accent: "#a8441c" },
    items: [
      {
        kind: "theme",
        source: "ascrivia.maple-hollow",
        name: "Maple Hollow",
        blurb: "Burnt orange and oak, with a plum-dark evening side and a grain to the page.",
        swatch: {
          light: { background: "#ece0cb", paper: "#fbf6ec", text: "#2b2016", accent: "#a8441c", chrome: "#4a3a1e" },
          dark: { background: "#1b1416", paper: "#221a1c", text: "#f2e5d2", accent: "#e8833f", chrome: "#120d0f" },
        },
      },
      {
        kind: "companion",
        source: "ascrivia.maple-hollow",
        name: "Inky",
        blurb: "A pixel black cat: a kitten at first, then a cat, then a familiar on its own pumpkin. Bats at the keys while you type, and purrs when you reach a goal.",
        preview: preview("ascrivia.maple-hollow"),
        lines: ["Mrrp. Ready when you are.", "Saved. I'll guard it."],
        stages: [
          { name: "Kitten", streak: 0, preview: preview("ascrivia.maple-hollow-stage-0") },
          { name: "Cat", streak: 3, preview: preview("ascrivia.maple-hollow-stage-1") },
          { name: "Familiar", streak: 7, preview: preview("ascrivia.maple-hollow-stage-2") },
        ],
      },
      {
        kind: "atmosphere",
        source: "ascrivia.maple-hollow",
        name: "Falling leaves",
        blurb: "Maple leaves turning and tumbling down past your page in a gusty wind, a few settling at the bottom.",
        layers: [{ effect: "leaves", density: 0.55, speed: 0.8, opacity: 0.95 }],
      },
      { kind: "typing", source: "ascrivia.maple-hollow", name: "Dry leaves", blurb: "Keys crunch like a step on dry leaves, the space bar is an acorn on the porch, and Return kicks through a pile." },
      {
        kind: "profile",
        source: "ascrivia.maple-hollow",
        name: "Maple Hollow",
        blurb: "Your profile in oak and burnt orange, with maples at the edge of the wood across the top, leaves drifting down past them, and a ring of maple leaves that sway around your picture.",
        look: {
          tone: "light",
          surface: "#f8f0e2",
          surfaceAlt: "#eedfc6",
          text: "#2b2016",
          muted: "#6b533c",
          border: "#dcc6a3",
          accent: "#a8441c",
          banner: profileArt("maple-hollow-banner"),
          frame: profileArt("maple-hollow-frame"),
          liveFrame: profileArt("maple-hollow-frame-live"),
          effectName: "Falling leaves",
          motion: [{ effect: "leaves", density: 0.35, speed: 0.75, opacity: 0.95 }],
        },
      },
    ],
  },
  {
    id: "greenhouse",
    name: "Greenhouse",
    description: "Glass, ferns and rain on the panes, with a seedling that grows as your streak does.",
    palette: { ground: "#dfe6d6", ink: "#1f2a1c", accent: "#4f7a3a" },
    items: [
      {
        kind: "theme",
        source: "ascrivia.greenhouse",
        name: "Greenhouse",
        blurb: "Fern green and pale glass, with a night side under the lamps.",
        swatch: {
          light: { background: "#dfe6d6", paper: "#f7f9f2", text: "#1f2a1c", accent: "#4f7a3a", chrome: "#2c3d27" },
          dark: { background: "#121a12", paper: "#172017", text: "#e6eedf", accent: "#8cc06a", chrome: "#0c120c" },
        },
      },
      {
        kind: "companion",
        source: "ascrivia.greenhouse",
        name: "Seedling",
        blurb: "Sprouts, leafs out and flowers as your streak grows, and chimes when you reach a goal.",
        preview: preview("ascrivia.greenhouse"),
        lines: ["Watered and ready.", "Saved. Roots holding."],
        stages: [
          { name: "Sprout", streak: 0, preview: preview("ascrivia.greenhouse-stage-0") },
          { name: "Seedling", streak: 3, preview: preview("ascrivia.greenhouse-stage-1") },
          { name: "Bloom", streak: 7, preview: preview("ascrivia.greenhouse-stage-2") },
        ],
      },
      {
        kind: "atmosphere",
        source: "ascrivia.greenhouse",
        name: "Rain on the glass",
        blurb: "Rain beading on the glass around your page, joining up and running down in trails.",
        layers: [{ effect: "droplets", density: 0.6, speed: 0.8, opacity: 0.9, color: "#cfe0d2" }],
      },
      { kind: "typing", source: "ascrivia.greenhouse", name: "Droplets", blurb: "Every key a drop of water, tuned so a run of typing never sounds sour." },
      {
        kind: "profile",
        source: "ascrivia.greenhouse",
        name: "Greenhouse",
        blurb: "Your profile in fern and pale glass, with rain beading on the panes of a glasshouse across the top and a vine around your picture, its leaves stirring and its flowers opening.",
        look: {
          tone: "light",
          surface: "#f3f7ee",
          surfaceAlt: "#e2ebd8",
          text: "#1f2a1c",
          muted: "#4c5f44",
          border: "#c6d5b9",
          accent: "#4f7a3a",
          banner: profileArt("greenhouse-banner"),
          frame: profileArt("greenhouse-frame"),
          liveFrame: profileArt("greenhouse-frame-live"),
          effectName: "Rain on the panes",
          motion: [{ effect: "droplets", density: 0.45, speed: 0.8, opacity: 0.85, color: "#eef5ec" }],
        },
      },
    ],
  },
  {
    id: "night-train",
    name: "Night Train",
    description: "A sleeper carriage after dark: lights going by, a conductor's punch and a lantern for company. Always dark.",
    palette: { ground: "#1b1f33", ink: "#e9e6f5", accent: "#f2c14e" },
    items: [
      {
        kind: "theme",
        source: "ascrivia.night-train",
        name: "Night Train",
        blurb: "Lamplit windows in a dark carriage, with a grain to the page. Always dark.",
        swatch: { dark: { background: "#12152a", paper: "#171a31", text: "#ece9f7", accent: "#f2c14e", chrome: "#0b0d1c" } },
      },
      {
        kind: "companion",
        source: "ascrivia.night-train",
        name: "Lantern",
        blurb: "Grows from a bare wick to a brass signal lamp as your streak does, and burns brighter while you write.",
        preview: preview("ascrivia.night-train"),
        lines: ["Wick trimmed. Ready.", "Saved. Next stop, more words."],
        stages: [
          { name: "Wick", streak: 0, preview: preview("ascrivia.night-train-stage-0") },
          { name: "Lantern", streak: 3, preview: preview("ascrivia.night-train-stage-1") },
          { name: "Signal lamp", streak: 7, preview: preview("ascrivia.night-train-stage-2") },
        ],
      },
      {
        kind: "atmosphere",
        source: "ascrivia.night-train",
        name: "Passing lights",
        blurb: "Villages, crossings and whole stations sliding past in the dark, washing the desk with light.",
        layers: [{ effect: "lights", density: 0.6, speed: 1, opacity: 0.9, color: "#f2c14e" }],
      },
      { kind: "typing", source: "ascrivia.night-train", name: "Ticket punch", blurb: "A conductor's punch for keys, a rail joint for the space bar, and the carriage bell for Return." },
      {
        kind: "profile",
        source: "ascrivia.night-train",
        name: "Night Train",
        blurb: "Your profile in a dark carriage, with hills, a moon and a train crossing the viaduct across the top, lights sliding by, and a brass window frame around your picture, its lamp glowing and light running round the rim.",
        look: {
          tone: "dark",
          surface: "#151933",
          surfaceAlt: "#1c2142",
          text: "#ece9f7",
          muted: "#aaa7c6",
          border: "#2f3561",
          accent: "#f2c14e",
          banner: profileArt("night-train-banner"),
          frame: profileArt("night-train-frame"),
          liveFrame: profileArt("night-train-frame-live"),
          effectName: "Passing lights",
          motion: [{ effect: "lights", density: 0.45, speed: 0.9, opacity: 0.75, color: "#f2c14e" }],
        },
      },
    ],
  },
  {
    id: "hearth",
    name: "Hearth",
    description: "Firelight and warm paper, with a campfire that grows as your streak does.",
    palette: { ground: "#efe4d2", ink: "#2b1d14", accent: "#9c4616" },
    items: [
      {
        kind: "theme",
        source: "ascrivia.hearth",
        name: "Hearth",
        blurb: "Light and dark, with a paper grain on the page.",
        swatch: {
          light: { background: "#efe4d2", paper: "#fbf5ea", text: "#2b1d14", accent: "#9c4616", chrome: "#2b1d14" },
          dark: { background: "#17110d", paper: "#201813", text: "#f1e4cf", accent: "#e8893a", chrome: "#f3e6d3" },
        },
      },
      {
        kind: "companion",
        source: "ascrivia.hearth",
        name: "Hearth",
        blurb: "Grows from embers to a bonfire as your streak does, and flares when you reach a goal.",
        preview: preview("ascrivia.hearth"),
        lines: ["Kindling's ready.", "Saved. Still burning."],
        stages: [
          { name: "Embers", streak: 0, preview: preview("ascrivia.hearth-stage-0") },
          { name: "Campfire", streak: 3, preview: preview("ascrivia.hearth-stage-1") },
          { name: "Bonfire", streak: 7, preview: preview("ascrivia.hearth-stage-2") },
        ],
      },
      {
        kind: "atmosphere",
        source: "ascrivia.hearth",
        name: "Hearth glow",
        blurb: "Firelight breathing up from below the page, with embers rising and the odd spark.",
        layers: [{ effect: "embers", density: 0.6, speed: 0.7, opacity: 0.9 }],
      },
      { kind: "typing", source: "ascrivia.hearth", name: "Kindling", blurb: "Keys snap like dry twigs, and Return is the fire settling." },
      {
        kind: "profile",
        source: "ascrivia.hearth",
        name: "Hearth",
        blurb: "Your profile by firelight, with a stone hearth and its fire across the top, embers rising, and a ring of glowing coals around your picture, its flames flickering and sparks flying up.",
        look: {
          tone: "dark",
          surface: "#1c1410",
          surfaceAlt: "#261b15",
          text: "#f3e6d3",
          muted: "#c0a88b",
          border: "#3f2d21",
          accent: "#e8893a",
          banner: profileArt("hearth-banner"),
          frame: profileArt("hearth-frame"),
          liveFrame: profileArt("hearth-frame-live"),
          effectName: "Rising embers",
          motion: [{ effect: "embers", density: 0.55, speed: 0.7, opacity: 0.9 }],
        },
      },
    ],
  },
  {
    id: "weather-night",
    name: "Weather & Night",
    description: "Rain, snow and fireflies on a summer night, on the desk around your page.",
    palette: { ground: "#2a3440", ink: "#e6edf2", accent: "#8fa3b5" },
    items: [builtinAtmosphere("ascrivia.rainfall"), builtinAtmosphere("ascrivia.snowfall"), builtinAtmosphere("ascrivia.fireflies")],
  },
  {
    id: "house-themes",
    name: "House Themes",
    description: "Lamplight, Parchment, Evergreen, Midnight and Slate: the colors Ascrivia comes in.",
    palette: { ground: "#e9e2d4", ink: "#241f1a", accent: "#b9482a" },
    items: ["ascrivia.classic", "ascrivia.parchment", "ascrivia.evergreen", "ascrivia.midnight", "ascrivia.slate"].map(builtinTheme),
  },
  {
    id: "study",
    name: "The Study",
    description: "A writer's room on a quiet afternoon: three instruments to type with, and sun through the window.",
    palette: { ground: "#f3ece0", ink: "#2b2926", accent: "#c99a2e" },
    items: [
      { kind: "typing", source: "ascrivia.typewriter", name: "Typewriter", blurb: "A manual typewriter, key by key, with a bell at the end of the line." },
      { kind: "typing", source: "ascrivia.mechanical", name: "Mechanical", blurb: "A clicky keyboard with a deep space bar." },
      { kind: "typing", source: "ascrivia.pencil", name: "Pencil", blurb: "Graphite on paper." },
      builtinAtmosphere("ascrivia.sunbeam"),
    ],
  },
]

/* ---------- looking things up ---------------------------------------------------- */

const PACKS_BY_ID = new Map(STATIONER_PACKS.map((pack) => [pack.id, pack]))

export const getStationerPack = (id: string): StationerPack | null => PACKS_BY_ID.get(id) ?? null

export const sameItem = (item: StationerItem, kind: StationerItemKind, source: string) => item.kind === kind && item.source === source

// The packs an item is in. Usually one.
export const packsWithItem = (kind: StationerItemKind, source: string) => STATIONER_PACKS.filter((pack) => pack.items.some((item) => sameItem(item, kind, source)))

// "Use all" puts on everything at once, which only makes sense when a pack has one item of each kind.
export const canUseAll = (pack: StationerPack) => {
  const kinds = pack.items.map((item) => item.kind)
  return kinds.length === new Set(kinds).size
}

// Every profile look in the Stationer, with the pack it's in.
export const PROFILE_LOOKS = STATIONER_PACKS.flatMap((pack) =>
  pack.items.filter((item): item is StationerItemOf<"profile"> => item.kind === "profile").map((item) => ({ item, pack })),
)

export const getProfileLook = (source: string | null | undefined) => (source ? PROFILE_LOOKS.find((entry) => entry.item.source === source) ?? null : null)

// Packs with at least one item of a kind.
export const packsContaining = (kind: StationerItemKind) => STATIONER_PACKS.filter((pack) => pack.items.some((item) => item.kind === kind))

export const FEATURED_PACK_ID = "maple-hollow"

export const ITEM_KIND_ORDER: StationerItemKind[] = ["theme", "companion", "atmosphere", "typing", "profile"]

// one and many count items; label names a shelf in the Stationer; slot names the place on the desk;
// does says plainly what an item of that kind changes.
export const ITEM_KIND_NAMES: Record<StationerItemKind, { one: string; many: string; label: string; slot: string; does: string }> = {
  theme: { one: "theme", many: "themes", label: "Themes", slot: "Theme", does: "Colors the whole app: the spine, the panels, the desk and the page." },
  companion: {
    one: "companion",
    many: "companions",
    label: "Companions",
    slot: "Companion",
    does: "Keeps you company in the corner while you write, reacts when you save or reach a goal, and grows with your streak.",
  },
  atmosphere: {
    one: "atmosphere",
    many: "atmospheres",
    label: "Atmospheres",
    slot: "Atmosphere",
    does: "Moves on the desk around your page while you write. The page itself stays clear.",
  },
  typing: {
    one: "typing sound",
    many: "typing sounds",
    label: "Typing sounds",
    slot: "Typing sounds",
    does: "Plays as you type in the editor, with its own sounds for keys, the space bar and Return.",
  },
  profile: {
    one: "profile look",
    many: "profile looks",
    label: "Profiles",
    slot: "Profile",
    does: "Dresses your public profile: its colors and banner art, an effect over the banner (or over your own image), and a frame around your picture wherever other writers see it. Wear the three together or mix them with other looks.",
  },
}

// "four", "six": how many items "Use all" puts on.
export const countWord = (count: number) => ["none", "one", "both", "three", "four", "five", "six", "seven", "eight"][count] ?? String(count)

// "Theme, companion and atmosphere", or "5 themes" for a pack of one kind.
export const describeContents = (pack: StationerPack) => {
  const kinds = ITEM_KIND_ORDER.filter((kind) => pack.items.some((item) => item.kind === kind))
  if (kinds.length === 1) {
    const count = pack.items.length
    const names = ITEM_KIND_NAMES[kinds[0]]
    return `${count} ${count === 1 ? names.one : names.many}`
  }
  const words = kinds.map((kind) => ITEM_KIND_NAMES[kind].one)
  const text = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0]
  return text.charAt(0).toUpperCase() + text.slice(1)
}
