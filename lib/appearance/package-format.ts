// The .ascrivia-pack format: a zip holding manifest.json plus the images, fonts, and sounds it names.
//
// A pack holds one or more items a writer can equip independently: a theme, a companion, an atmosphere,
// typing sounds, and a page font. A pack is data, never code. The manifest is checked
// field by field against this schema and anything unexpected is rejected, so a pack cannot carry CSS,
// HTML, scripts, or links the app would follow. docs/creator-packs.md documents the format for creators;
// keep the two in step.

import { isHexColor } from "./color"

export const PACK_FORMAT = "ascrivia-pack"
export const PACK_SCHEMA_VERSION = 1
export const PACK_FILE_EXTENSION = ".ascrivia-pack"
export const MANIFEST_FILE_NAME = "manifest.json"
export const RESERVED_ID_PREFIX = "ascrivia."

export const PACK_LIMITS = {
  fileBytes: 32 * 1024 * 1024,
  zipEntries: 256,
  manifestBytes: 64 * 1024,
  assetBytes: {
    image: 8 * 1024 * 1024,
    font: 2 * 1024 * 1024,
    audio: 12 * 1024 * 1024,
  },
  totalAssetBytes: 40 * 1024 * 1024,
  imageDimension: 4096,
  animations: 24,
  framesPerAnimation: 64,
  spriteRows: 64,
  growthStages: 6,
  reactionLines: 4,
  atmosphereLayers: 3,
  typingVariants: 8,
} as const

// The kinds of item a pack can hold. Each one is equipped on its own, so writers can mix creators.
export const PACK_ITEM_KINDS = ["theme", "companion", "atmosphere", "typing", "font"] as const
export type PackItemKind = (typeof PACK_ITEM_KINDS)[number]

export type ThemeTone = "light" | "dark"
export const THEME_TONES: readonly ThemeTone[] = ["light", "dark"]

// The public color tokens a theme sets. Everything else the app paints with is derived from these,
// so internal CSS can change without breaking published themes.
export const THEME_COLOR_KEYS = [
  "background",
  "surface",
  "text",
  "mutedText",
  "border",
  "accent",
  "accentText",
  "paper",
  "paperText",
  "highlight",
  "mention",
  "danger",
  "warning",
  "success",
  // The spine: the navigation bar down the side of the app. Derived from text and accent when unset.
  "chrome",
] as const
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number]
export const REQUIRED_THEME_COLOR_KEYS = ["background", "text", "accent"] as const satisfies readonly ThemeColorKey[]

export type ThemeColors = { [K in ThemeColorKey]?: string } & { background: string; text: string; accent: string }

export interface ThemeVariant {
  colors: ThemeColors
  // Tiled across the writing page.
  paperTexture?: string
  // Covers the workspace behind the panes.
  backdrop?: string
}

export interface ThemeSpec {
  light?: ThemeVariant
  dark?: ThemeVariant
}

// States a companion settles into, and one-off moments it can react to. Together with the writer's
// streak, these are everything a companion learns about the writer. Add names; never rename them.
export const COMPANION_STATES = ["idle", "typing", "sleeping"] as const
export type CompanionState = (typeof COMPANION_STATES)[number]
export const COMPANION_REACTIONS = [
  "projectOpened",
  "saved",
  "wordMilestone",
  "goalReached",
  "firstWordsToday",
  "streakKept",
  "lateNight",
] as const
export type CompanionReaction = (typeof COMPANION_REACTIONS)[number]

export interface CompanionAnimation {
  row: number
  frames: number
  fps: number
  loop: boolean
}

export interface CompanionReactionSpec {
  animation: string
  sound?: string
  // Short speech-bubble lines. {name} and {streak} are filled in by the app.
  lines?: string[]
}

// A look the companion grows into once the writer's streak reaches `streak` days.
export interface CompanionStage {
  streak: number
  name: string
  states?: { [K in CompanionState]?: string }
}

export interface CompanionSpec {
  name: string
  sprite: {
    image: string
    frameWidth: number
    frameHeight: number
    pixelated: boolean
    scale?: number
  }
  animations: Record<string, CompanionAnimation>
  states: { idle: string } & { [K in Exclude<CompanionState, "idle">]?: string }
  reactions: { [K in CompanionReaction]?: CompanionReactionSpec }
  growth?: CompanionStage[]
}

// Effects the app knows how to draw. Packs choose and tune them; they never supply drawing code.
// Add names; never rename them. droplets is rain beading and running on glass; lights pass by in the dark,
// as from a train window; leaves come down in a fall wind.
export const ATMOSPHERE_EFFECTS = ["rain", "snow", "embers", "fireflies", "dust", "droplets", "lights", "leaves"] as const
export type AtmosphereEffect = (typeof ATMOSPHERE_EFFECTS)[number]

export interface AtmosphereLayer {
  effect: AtmosphereEffect
  density: number
  speed: number
  opacity: number
  color?: string
}

export interface AtmosphereSpec {
  name: string
  layers: AtmosphereLayer[]
}

export interface TypingSoundsSpec {
  name: string
  // Played at random for ordinary keys, so typing doesn't sound mechanical.
  keys: string[]
  space?: string
  enter?: string
  backspace?: string
  volume: number
}

export interface PageFontSpec {
  name: string
  regular: string
  italic?: string
  bold?: string
  boldItalic?: string
}

export interface PackManifest {
  format: typeof PACK_FORMAT
  schemaVersion: typeof PACK_SCHEMA_VERSION
  id: string
  name: string
  version: string
  author: { name: string; url?: string }
  description?: string
  theme?: ThemeSpec
  companion?: CompanionSpec
  atmosphere?: AtmosphereSpec
  typing?: TypingSoundsSpec
  font?: PageFontSpec
}

export type AssetKind = "image" | "font" | "audio"

export interface AssetReference {
  path: string
  kind: AssetKind
}

export class PackValidationError extends Error {
  readonly issues: string[]

  constructor(issues: string[]) {
    super(issues.length === 1 ? issues[0] : `${issues[0]} (and ${issues.length - 1} more)`)
    this.name = "PackValidationError"
    this.issues = issues
  }
}

const ID_SEGMENT = "[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?"
const ID_PATTERN = new RegExp(`^${ID_SEGMENT}(?:\\.${ID_SEGMENT}){1,2}$`)
const VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/
const ANIMATION_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/i
const ASSET_PATH_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._/-]{0,127}$/

// Control characters and bidirectional overrides, which can disguise a name. Built from code points so
// none of these invisible characters appear literally in this file.
const UNSAFE_TEXT_RANGES: [number, number][] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
]
const UNSAFE_TEXT = new RegExp(
  `[${UNSAFE_TEXT_RANGES.map(([from, to]) => `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`).join("")}]`,
  "gu",
)

export function isValidPackId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && ID_PATTERN.test(value)
}

export function isValidAssetPath(value: unknown): value is string {
  if (typeof value !== "string" || !ASSET_PATH_PATTERN.test(value)) return false
  return value.split("/").every((segment) => segment.length > 0 && !segment.startsWith("."))
}

export function cleanText(value: string): string {
  return value.replace(UNSAFE_TEXT, "").replace(/\s+/g, " ").trim()
}

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)

class ManifestReader {
  readonly issues: string[] = []

  fail(path: string, message: string) {
    if (this.issues.length < 25) this.issues.push(path ? `${path}: ${message}` : message)
  }

  object(value: unknown, path: string, allowed: readonly string[]): Json | null {
    if (!isRecord(value)) {
      this.fail(path, "must be an object")
      return null
    }
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.fail(path ? `${path}.${key}` : key, "is not a field this format knows")
    }
    return value
  }

  list(value: unknown, path: string, min: number, max: number): unknown[] | null {
    if (!Array.isArray(value)) {
      this.fail(path, "must be a list")
      return null
    }
    if (value.length < min || value.length > max) {
      this.fail(path, min === max ? `needs exactly ${min}` : `needs ${min} to ${max} entries`)
      return value.slice(0, max)
    }
    return value
  }

  text(value: unknown, path: string, options: { max: number; required?: boolean }): string | undefined {
    if (value === undefined) {
      if (options.required) this.fail(path, "is required")
      return undefined
    }
    if (typeof value !== "string") {
      this.fail(path, "must be text")
      return undefined
    }
    const cleaned = cleanText(value)
    if (!cleaned && options.required) {
      this.fail(path, "must not be empty")
      return undefined
    }
    if (cleaned.length > options.max) {
      this.fail(path, `must be ${options.max} characters or fewer`)
      return undefined
    }
    return cleaned || undefined
  }

  integer(value: unknown, path: string, min: number, max: number): number | undefined {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      this.fail(path, `must be a whole number from ${min} to ${max}`)
      return undefined
    }
    return value
  }

  number(value: unknown, path: string, min: number, max: number): number | undefined {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      this.fail(path, `must be a number from ${min} to ${max}`)
      return undefined
    }
    return value
  }

  optionalNumber(value: unknown, path: string, min: number, max: number, fallback: number): number | undefined {
    return value === undefined ? fallback : this.number(value, path, min, max)
  }

  boolean(value: unknown, path: string, fallback: boolean): boolean {
    if (value === undefined) return fallback
    if (typeof value !== "boolean") {
      this.fail(path, "must be true or false")
      return fallback
    }
    return value
  }

  color(value: unknown, path: string): string | undefined {
    if (value === undefined) return undefined
    if (!isHexColor(value)) {
      this.fail(path, "must be a hex color like #1f2937")
      return undefined
    }
    return value.toLowerCase()
  }

  assetPath(value: unknown, path: string, required = false): string | undefined {
    if (value === undefined) {
      if (required) this.fail(path, "is required")
      return undefined
    }
    if (!isValidAssetPath(value)) {
      this.fail(path, "must be a file path inside the pack, like art/paper.png")
      return undefined
    }
    return value
  }
}

function readColors(reader: ManifestReader, value: unknown, path: string): ThemeColors | undefined {
  const source = reader.object(value, path, THEME_COLOR_KEYS)
  if (!source) return undefined
  const colors: Partial<Record<ThemeColorKey, string>> = {}
  for (const key of THEME_COLOR_KEYS) {
    if (source[key] === undefined) {
      if ((REQUIRED_THEME_COLOR_KEYS as readonly string[]).includes(key)) reader.fail(`${path}.${key}`, "is required")
      continue
    }
    const color = reader.color(source[key], `${path}.${key}`)
    if (color) colors[key] = color
  }
  if (!colors.background || !colors.text || !colors.accent) return undefined
  return colors as ThemeColors
}

function readTheme(reader: ManifestReader, value: unknown): ThemeSpec | undefined {
  const source = reader.object(value, "theme", ["light", "dark"])
  if (!source) return undefined
  const theme: ThemeSpec = {}

  for (const tone of THEME_TONES) {
    if (source[tone] === undefined) continue
    const path = `theme.${tone}`
    const variantSource = reader.object(source[tone], path, ["colors", "paperTexture", "backdrop"])
    if (!variantSource) continue
    // Read everything before giving up on the variant, so every problem is reported at once.
    const colors = readColors(reader, variantSource.colors, `${path}.colors`)
    const paperTexture = reader.assetPath(variantSource.paperTexture, `${path}.paperTexture`)
    const backdrop = reader.assetPath(variantSource.backdrop, `${path}.backdrop`)
    if (!colors) continue
    const variant: ThemeVariant = { colors }
    if (paperTexture) variant.paperTexture = paperTexture
    if (backdrop) variant.backdrop = backdrop
    theme[tone] = variant
  }

  if (source.light === undefined && source.dark === undefined) {
    reader.fail("theme", "needs a light variant, a dark variant, or both")
  }
  return theme
}

function readCompanion(reader: ManifestReader, value: unknown, fallbackName: string): CompanionSpec | undefined {
  const source = reader.object(value, "companion", ["name", "sprite", "animations", "states", "reactions", "growth"])
  if (!source) return undefined
  const name = reader.text(source.name, "companion.name", { max: 40 }) ?? fallbackName

  const spriteSource = reader.object(source.sprite, "companion.sprite", ["image", "frameWidth", "frameHeight", "pixelated", "scale"])
  const image = reader.assetPath(spriteSource?.image, "companion.sprite.image", true)
  const frameWidth = spriteSource ? reader.integer(spriteSource.frameWidth, "companion.sprite.frameWidth", 8, 512) : undefined
  const frameHeight = spriteSource ? reader.integer(spriteSource.frameHeight, "companion.sprite.frameHeight", 8, 512) : undefined
  const pixelated = reader.boolean(spriteSource?.pixelated, "companion.sprite.pixelated", false)
  const scale = spriteSource?.scale === undefined ? undefined : reader.number(spriteSource.scale, "companion.sprite.scale", 0.25, 8)

  const animations: Record<string, CompanionAnimation> = {}
  const animationSource = isRecord(source.animations) ? source.animations : null
  if (!animationSource) {
    reader.fail("companion.animations", "must be an object")
  } else {
    const names = Object.keys(animationSource)
    if (names.length === 0 || names.length > PACK_LIMITS.animations) {
      reader.fail("companion.animations", `needs 1 to ${PACK_LIMITS.animations} animations`)
    }
    for (const animationName of names.slice(0, PACK_LIMITS.animations)) {
      const path = `companion.animations.${animationName}`
      if (!ANIMATION_NAME_PATTERN.test(animationName)) {
        reader.fail(path, "names use letters, numbers, and dashes, starting with a letter")
        continue
      }
      const entry = reader.object(animationSource[animationName], path, ["row", "frames", "fps", "loop"])
      if (!entry) continue
      const row = reader.integer(entry.row, `${path}.row`, 0, PACK_LIMITS.spriteRows - 1)
      const frames = reader.integer(entry.frames, `${path}.frames`, 1, PACK_LIMITS.framesPerAnimation)
      const fps = reader.number(entry.fps, `${path}.fps`, 1, 30)
      const loop = reader.boolean(entry.loop, `${path}.loop`, true)
      if (row !== undefined && frames !== undefined && fps !== undefined) {
        animations[animationName] = { row, frames, fps, loop }
      }
    }
  }

  const animationRef = (ref: unknown, path: string, required: boolean): string | undefined => {
    if (ref === undefined) {
      if (required) reader.fail(path, "is required")
      return undefined
    }
    if (typeof ref !== "string" || !Object.prototype.hasOwnProperty.call(animations, ref)) {
      reader.fail(path, "must name one of the animations")
      return undefined
    }
    return ref
  }

  const statesSource = reader.object(source.states, "companion.states", COMPANION_STATES)
  const idle = animationRef(statesSource?.idle, "companion.states.idle", true)
  const states: CompanionSpec["states"] = { idle: idle ?? "" }
  for (const state of COMPANION_STATES) {
    if (state === "idle" || !statesSource) continue
    const ref = animationRef(statesSource[state], `companion.states.${state}`, false)
    if (ref) states[state] = ref
  }

  const reactions: CompanionSpec["reactions"] = {}
  if (source.reactions !== undefined) {
    const reactionsSource = reader.object(source.reactions, "companion.reactions", COMPANION_REACTIONS)
    for (const reaction of COMPANION_REACTIONS) {
      if (!reactionsSource || reactionsSource[reaction] === undefined) continue
      const path = `companion.reactions.${reaction}`
      const entry = reader.object(reactionsSource[reaction], path, ["animation", "sound", "lines"])
      if (!entry) continue
      const animation = animationRef(entry.animation, `${path}.animation`, true)
      const sound = reader.assetPath(entry.sound, `${path}.sound`)
      let lines: string[] | undefined
      if (entry.lines !== undefined) {
        const list = reader.list(entry.lines, `${path}.lines`, 1, PACK_LIMITS.reactionLines)
        lines = (list ?? [])
          .map((line, index) => reader.text(line, `${path}.lines.${index}`, { max: 80, required: true }))
          .filter((line): line is string => Boolean(line))
      }
      if (!animation) continue
      const spec: CompanionReactionSpec = { animation }
      if (sound) spec.sound = sound
      if (lines && lines.length > 0) spec.lines = lines
      reactions[reaction] = spec
    }
  }

  let growth: CompanionStage[] | undefined
  if (source.growth !== undefined) {
    const list = reader.list(source.growth, "companion.growth", 1, PACK_LIMITS.growthStages)
    growth = []
    let previousStreak = -1
    ;(list ?? []).forEach((stageValue, index) => {
      const path = `companion.growth.${index}`
      const stageSource = reader.object(stageValue, path, ["streak", "name", "states"])
      if (!stageSource) return
      const streak = reader.integer(stageSource.streak, `${path}.streak`, 0, 365)
      const stageName = reader.text(stageSource.name, `${path}.name`, { max: 24, required: true })
      if (streak !== undefined && streak <= previousStreak) reader.fail(`${path}.streak`, "must be higher than the stage before it")
      if (streak !== undefined) previousStreak = streak
      let stageStates: CompanionStage["states"]
      if (stageSource.states !== undefined) {
        const stageStatesSource = reader.object(stageSource.states, `${path}.states`, COMPANION_STATES)
        stageStates = {}
        for (const state of COMPANION_STATES) {
          if (!stageStatesSource || stageStatesSource[state] === undefined) continue
          const ref = animationRef(stageStatesSource[state], `${path}.states.${state}`, false)
          if (ref) stageStates[state] = ref
        }
      }
      if (streak === undefined || !stageName) return
      growth?.push(stageStates ? { streak, name: stageName, states: stageStates } : { streak, name: stageName })
    })
  }

  if (!image || frameWidth === undefined || frameHeight === undefined || !idle) return undefined
  const sprite: CompanionSpec["sprite"] = { image, frameWidth, frameHeight, pixelated }
  if (scale !== undefined) sprite.scale = scale
  const companion: CompanionSpec = { name, sprite, animations, states, reactions }
  if (growth && growth.length > 0) companion.growth = growth
  return companion
}

function readAtmosphere(reader: ManifestReader, value: unknown, fallbackName: string): AtmosphereSpec | undefined {
  const source = reader.object(value, "atmosphere", ["name", "layers"])
  if (!source) return undefined
  const name = reader.text(source.name, "atmosphere.name", { max: 40 }) ?? fallbackName
  const list = reader.list(source.layers, "atmosphere.layers", 1, PACK_LIMITS.atmosphereLayers)
  const layers: AtmosphereLayer[] = []
  ;(list ?? []).forEach((layerValue, index) => {
    const path = `atmosphere.layers.${index}`
    const layerSource = reader.object(layerValue, path, ["effect", "density", "speed", "opacity", "color"])
    if (!layerSource) return
    const effect = layerSource.effect
    if (typeof effect !== "string" || !(ATMOSPHERE_EFFECTS as readonly string[]).includes(effect)) {
      reader.fail(`${path}.effect`, `must be one of ${ATMOSPHERE_EFFECTS.join(", ")}`)
    }
    const density = reader.optionalNumber(layerSource.density, `${path}.density`, 0.1, 1, 0.5)
    const speed = reader.optionalNumber(layerSource.speed, `${path}.speed`, 0.25, 2, 1)
    const opacity = reader.optionalNumber(layerSource.opacity, `${path}.opacity`, 0.1, 1, 0.8)
    const color = reader.color(layerSource.color, `${path}.color`)
    if (density === undefined || speed === undefined || opacity === undefined) return
    if (typeof effect !== "string" || !(ATMOSPHERE_EFFECTS as readonly string[]).includes(effect)) return
    const layer: AtmosphereLayer = { effect: effect as AtmosphereEffect, density, speed, opacity }
    if (color) layer.color = color
    layers.push(layer)
  })
  return layers.length > 0 ? { name, layers } : undefined
}

function readTyping(reader: ManifestReader, value: unknown, fallbackName: string): TypingSoundsSpec | undefined {
  const source = reader.object(value, "typing", ["name", "keys", "space", "enter", "backspace", "volume"])
  if (!source) return undefined
  const name = reader.text(source.name, "typing.name", { max: 40 }) ?? fallbackName
  const list = reader.list(source.keys, "typing.keys", 1, PACK_LIMITS.typingVariants)
  const keys = (list ?? [])
    .map((key, index) => reader.assetPath(key, `typing.keys.${index}`, true))
    .filter((key): key is string => Boolean(key))
  const space = reader.assetPath(source.space, "typing.space")
  const enter = reader.assetPath(source.enter, "typing.enter")
  const backspace = reader.assetPath(source.backspace, "typing.backspace")
  const volume = reader.optionalNumber(source.volume, "typing.volume", 0, 1, 0.6)
  if (keys.length === 0 || volume === undefined) return undefined
  const typing: TypingSoundsSpec = { name, keys, volume }
  if (space) typing.space = space
  if (enter) typing.enter = enter
  if (backspace) typing.backspace = backspace
  return typing
}

function readFont(reader: ManifestReader, value: unknown, fallbackName: string): PageFontSpec | undefined {
  const source = reader.object(value, "font", ["name", "regular", "italic", "bold", "boldItalic"])
  if (!source) return undefined
  const name = reader.text(source.name, "font.name", { max: 40 }) ?? fallbackName
  const regular = reader.assetPath(source.regular, "font.regular", true)
  const italic = reader.assetPath(source.italic, "font.italic")
  const bold = reader.assetPath(source.bold, "font.bold")
  const boldItalic = reader.assetPath(source.boldItalic, "font.boldItalic")
  if (!regular) return undefined
  const font: PageFontSpec = { name, regular }
  if (italic) font.italic = italic
  if (bold) font.bold = bold
  if (boldItalic) font.boldItalic = boldItalic
  return font
}

// Fields packs once had that the app no longer uses. Ambience loops were retired in October 2026; a pack
// file from before then (a copy a browser kept, say) still opens, and its loops are left out.
const RETIRED_FIELDS = ["ambience"] as const

// Checks a parsed manifest.json and returns a clean copy holding only known fields.
// Throws PackValidationError listing every problem found, so creators can fix them in one pass.
export function parsePackManifest(input: unknown, options: { allowReservedId?: boolean } = {}): PackManifest {
  const reader = new ManifestReader()
  const source = reader.object(input, "", [
    "format",
    "schemaVersion",
    "id",
    "name",
    "version",
    "author",
    "description",
    ...PACK_ITEM_KINDS,
    ...RETIRED_FIELDS,
  ])
  if (!source) throw new PackValidationError(reader.issues)

  if (source.format !== PACK_FORMAT) reader.fail("format", `must be "${PACK_FORMAT}"`)
  if (source.schemaVersion !== PACK_SCHEMA_VERSION) {
    const newer = typeof source.schemaVersion === "number" && source.schemaVersion > PACK_SCHEMA_VERSION
    reader.fail("schemaVersion", newer ? "this pack needs a newer version of Ascrivia" : `must be ${PACK_SCHEMA_VERSION}`)
  }

  const id = source.id
  if (!isValidPackId(id)) {
    reader.fail("id", "must look like creator.pack-name, using lowercase letters, numbers, and dashes")
  } else if (id.startsWith(RESERVED_ID_PREFIX) && !options.allowReservedId) {
    reader.fail("id", `"${RESERVED_ID_PREFIX}" is reserved for packs that ship with the app`)
  }

  const name = reader.text(source.name, "name", { max: 48, required: true })
  if (typeof source.version !== "string" || !VERSION_PATTERN.test(source.version)) {
    reader.fail("version", "must look like 1.0.0")
  }

  const authorSource = reader.object(source.author, "author", ["name", "url"])
  const authorName = authorSource ? reader.text(authorSource.name, "author.name", { max: 64, required: true }) : undefined
  let authorUrl: string | undefined
  if (authorSource?.url !== undefined) {
    const raw = authorSource.url
    let valid = false
    if (typeof raw === "string" && raw.length <= 200) {
      try {
        valid = new URL(raw).protocol === "https:"
      } catch {
        valid = false
      }
    }
    if (valid) authorUrl = raw as string
    else reader.fail("author.url", "must be an https:// address")
  }

  const description = reader.text(source.description, "description", { max: 280 })
  const itemName = name ?? "Untitled"

  const theme = source.theme === undefined ? undefined : readTheme(reader, source.theme)
  const companion = source.companion === undefined ? undefined : readCompanion(reader, source.companion, itemName)
  const atmosphere = source.atmosphere === undefined ? undefined : readAtmosphere(reader, source.atmosphere, itemName)
  const typing = source.typing === undefined ? undefined : readTyping(reader, source.typing, itemName)
  const font = source.font === undefined ? undefined : readFont(reader, source.font, itemName)
  if (PACK_ITEM_KINDS.every((kind) => source[kind] === undefined)) {
    reader.fail("", `a pack needs at least one of: ${PACK_ITEM_KINDS.join(", ")}`)
  }

  if (reader.issues.length > 0 || !name || !authorName) {
    throw new PackValidationError(reader.issues.length > 0 ? reader.issues : ["The manifest is incomplete."])
  }

  const manifest: PackManifest = {
    format: PACK_FORMAT,
    schemaVersion: PACK_SCHEMA_VERSION,
    id: id as string,
    name,
    version: source.version as string,
    author: authorUrl ? { name: authorName, url: authorUrl } : { name: authorName },
  }
  if (description) manifest.description = description
  if (theme) manifest.theme = theme
  if (companion) manifest.companion = companion
  if (atmosphere) manifest.atmosphere = atmosphere
  if (typing) manifest.typing = typing
  if (font) manifest.font = font
  return manifest
}

// Every file the manifest points at, once each, with the kind of file it must be.
export function listAssetReferences(manifest: PackManifest): AssetReference[] {
  const references = new Map<string, AssetKind>()
  const add = (path: string | undefined, kind: AssetKind) => {
    if (!path) return
    const existing = references.get(path)
    if (existing && existing !== kind) {
      throw new PackValidationError([`${path}: is used both as ${existing} and as ${kind}`])
    }
    references.set(path, kind)
  }

  for (const tone of THEME_TONES) {
    add(manifest.theme?.[tone]?.paperTexture, "image")
    add(manifest.theme?.[tone]?.backdrop, "image")
  }

  const companion = manifest.companion
  if (companion) {
    add(companion.sprite.image, "image")
    for (const reaction of COMPANION_REACTIONS) add(companion.reactions[reaction]?.sound, "audio")
  }

  const typing = manifest.typing
  if (typing) {
    for (const key of typing.keys) add(key, "audio")
    add(typing.space, "audio")
    add(typing.enter, "audio")
    add(typing.backspace, "audio")
  }

  const font = manifest.font
  if (font) {
    add(font.regular, "font")
    add(font.italic, "font")
    add(font.bold, "font")
    add(font.boldItalic, "font")
  }

  return Array.from(references, ([path, kind]) => ({ path, kind }))
}

export function packItemKinds(manifest: PackManifest): PackItemKind[] {
  return PACK_ITEM_KINDS.filter((kind) => manifest[kind] !== undefined)
}

export function themeTones(theme: ThemeSpec | undefined): ThemeTone[] {
  if (!theme) return []
  return THEME_TONES.filter((tone) => theme[tone])
}

// The tone a theme shows in: the one the writer asked for when the theme has it, otherwise the only one it has.
export function effectiveTone(theme: ThemeSpec | undefined, requested: ThemeTone): ThemeTone {
  if (!theme || theme[requested]) return requested
  return requested === "dark" ? "light" : "dark"
}

// The growth stage a companion has reached for a given streak, if it has stages at all.
export function companionStage(companion: CompanionSpec, streak: number): CompanionStage | null {
  let reached: CompanionStage | null = null
  for (const stage of companion.growth ?? []) {
    if (streak >= stage.streak) reached = stage
  }
  return reached
}
