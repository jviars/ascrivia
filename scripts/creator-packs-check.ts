// Checks the .ascrivia-pack format and its defenses. Run with `npm run test:packs`.

import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import vm from "node:vm"
import JSZip from "jszip"
import { contrastRatio, type Rgb } from "../lib/appearance/color"
import { BUILTIN_THEMES } from "../lib/appearance/builtin-packs"
import {
  ATMOSPHERE_EFFECTS,
  PACK_FORMAT,
  PACK_LIMITS,
  PACK_SCHEMA_VERSION,
  PackValidationError,
  companionStage,
  effectiveTone,
  listAssetReferences,
  packItemKinds,
  parsePackManifest,
  type PackManifest,
  type ThemeColors,
} from "../lib/appearance/package-format"
import { readPackFile } from "../lib/appearance/package-reader"
import { BUILTIN_ATMOSPHERES, BUILTIN_FONTS, BUILTIN_PACK_FILES, DEFAULT_PAGE_FONT_ID, FONT_GROUPS, HYPERLEGIBLE_FONT_ID } from "../lib/appearance/builtin-packs"
import {
  ITEM_KIND_NAMES,
  STATIONER_PACKS,
  canUseAll,
  describeContents,
  getStationerPack,
  packsWithItem,
  PROFILE_LOOKS,
  type StationerItemKind,
  type ThemeSwatch,
} from "../lib/appearance/stationer"
import { classifyKeystroke } from "../lib/appearance/keystrokes"
import { addWordsToLog, lateNightKey, localDayKey, streakStatus, STREAK_WORDS_PER_DAY } from "../lib/appearance/writing-streak"
import { findSentenceRange } from "../lib/spotlight"
import { createEffect } from "../lib/appearance/atmosphere-effects"
import { writePackFile } from "../lib/appearance/package-writer"
import { THEME_BOOT_SCRIPT, THEME_CACHE_KEY } from "../lib/appearance/theme-boot"
import { isWritingRoom, usesBrandLook } from "../lib/appearance/theme-scope"
import { THEME_VARIABLE_NAMES, checkThemeContrast, deriveThemeVariables, isSafeCssValue, resolveThemePalette } from "../lib/appearance/theme-tokens"
import { normalizeProfile } from "../lib/community/profile"
import type { PackProfileId } from "../lib/community/types"
import { encodePng, encodeWav, seededRandom } from "./pack-media"

const results: { name: string; error?: string }[] = []

// Converts the "H S% L%" triplets the theme variables use back to RGB.
function hslToRgb(hue: number, saturation: number, lightness: number): Rgb {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = lightness - chroma / 2
  const [r, g, b] =
    hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x]
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 }
}

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? error.message : String(error) })
  }
}

const baseManifest = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  format: PACK_FORMAT,
  schemaVersion: PACK_SCHEMA_VERSION,
  id: "tester.cozy",
  name: "Cozy",
  version: "1.0.0",
  author: { name: "Tester" },
  theme: { dark: { colors: { background: "#101010", text: "#eeeeee", accent: "#ff8800" } } },
  ...overrides,
})

const tinyPng = (width = 4, height = 4) => encodePng(width, height, new Uint8Array(width * height * 4).fill(200))
const tinyWav = () => encodeWav(new Float32Array(200), 8000)

async function zipOf(files: Record<string, Uint8Array | string>): Promise<Uint8Array> {
  const zip = new JSZip()
  for (const [path, content] of Object.entries(files)) zip.file(path, content)
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })
}

async function expectRejected(promise: Promise<unknown>, pattern: RegExp) {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof PackValidationError, `expected PackValidationError, got ${String(error)}`)
    assert.ok(
      error.issues.some((issue) => pattern.test(issue)),
      `no issue matched ${pattern}: ${error.issues.join(" | ")}`,
    )
    return
  }
  assert.fail(`expected rejection matching ${pattern}`)
}

const expectManifestRejected = (input: unknown, pattern: RegExp, options?: { allowReservedId?: boolean }) =>
  expectRejected(Promise.resolve().then(() => parsePackManifest(input, options)), pattern)

const companionManifest = (spriteWidth: number, overrides: Record<string, unknown> = {}) =>
  baseManifest({
    theme: undefined,
    companion: {
      sprite: { image: "art/pet.png", frameWidth: 16, frameHeight: 16, pixelated: true },
      animations: { idle: { row: 0, frames: spriteWidth / 16, fps: 6 } },
      states: { idle: "idle" },
      ...overrides,
    },
  })

async function main() {
  // --- Manifest validation -------------------------------------------------------------------

  await test("accepts a minimal theme pack and keeps only known fields", () => {
    const manifest = parsePackManifest(baseManifest())
    assert.equal(manifest.id, "tester.cozy")
    assert.deepEqual(Object.keys(manifest.theme ?? {}), ["dark"])
  })

  await test("rejects fields the format does not know", () =>
    expectManifestRejected(baseManifest({ css: "body{display:none}" }), /^css: is not a field/))

  await test("rejects unknown color tokens, which could otherwise hide raw CSS", () =>
    expectManifestRejected(
      baseManifest({ theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00", "--evil": "#fff" } } } }),
      /--evil: is not a field/,
    ))

  await test("rejects colors that are not hex, including CSS functions", async () => {
    for (const color of ["red", "url(https://x.test/a.png)", "rgb(0,0,0)", "#12345", "#000;}", "expression(alert(1))"]) {
      await expectManifestRejected(
        baseManifest({ theme: { light: { colors: { background: color, text: "#000", accent: "#000" } } } }),
        /background: must be a hex color/,
      )
    }
  })

  await test("reserves the ascrivia. id prefix for built-in packs", () =>
    expectManifestRejected(baseManifest({ id: "ascrivia.fake" }), /reserved/))

  await test("rejects ids that are not creator.pack-name", async () => {
    for (const id of ["cozy", "Tester.Cozy", "tester..cozy", "tester.cozy/../x", "-a.b", `a.${"b".repeat(40)}`]) {
      await expectManifestRejected(baseManifest({ id }), /^id:/)
    }
  })

  await test("rejects newer schema versions with a clear message", () =>
    expectManifestRejected(baseManifest({ schemaVersion: 2 }), /newer version of Ascrivia/))

  await test("rejects asset paths that escape the pack or hide files", async () => {
    for (const path of ["../secret.png", "/etc/passwd", "art/../../x.png", ".hidden/x.png", "art//x.png", "C:\\x.png", "https://x.test/a.png"]) {
      await expectManifestRejected(
        baseManifest({ theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00" }, paperTexture: path } } }),
        /paperTexture: must be a file path inside the pack/,
      )
    }
  })

  await test("only accepts https author links", async () => {
    for (const url of ["javascript:alert(1)", "http://x.test", "data:text/html,hi", "file:///etc/passwd"]) {
      await expectManifestRejected(baseManifest({ author: { name: "Tester", url } }), /author.url: must be an https/)
    }
    assert.equal(parsePackManifest(baseManifest({ author: { name: "T", url: "https://example.com" } })).author.url, "https://example.com")
  })

  await test("strips control and bidirectional override characters from names", () => {
    const manifest = parsePackManifest(baseManifest({ name: "Cozy\u202e gnp.exe\u0000" }))
    assert.equal(manifest.name, "Cozy gnp.exe")
  })

  await test("a pack needs at least one item", () =>
    expectManifestRejected(baseManifest({ theme: undefined }), /a pack needs at least one of: theme, companion, atmosphere, typing, font/))

  await test("companion states must point at defined animations", () =>
    expectManifestRejected(companionManifest(32, { states: { idle: "missing" } }), /states.idle: must name one of the animations/))

  await test("companion reactions only use the published signal names", () =>
    expectManifestRejected(companionManifest(32, { reactions: { onKeystroke: { animation: "idle" } } }), /onKeystroke: is not a field/))

  await test("lists every referenced file once, with its expected kind", () => {
    const manifest = parsePackManifest(
      baseManifest({
        theme: {
          light: { colors: { background: "#fff", text: "#000", accent: "#00f" }, paperTexture: "art/grain.png" },
          dark: { colors: { background: "#000", text: "#fff", accent: "#00f" }, paperTexture: "art/grain.png" },
        },
        typing: { keys: ["sound/key.ogg", "sound/key.ogg"], enter: "sound/bell.ogg" },
        font: { regular: "fonts/page.woff2", italic: "fonts/page-italic.woff2" },
      }),
    )
    assert.deepEqual(listAssetReferences(manifest), [
      { path: "art/grain.png", kind: "image" },
      { path: "sound/key.ogg", kind: "audio" },
      { path: "sound/bell.ogg", kind: "audio" },
      { path: "fonts/page.woff2", kind: "font" },
      { path: "fonts/page-italic.woff2", kind: "font" },
    ])
    assert.deepEqual(packItemKinds(manifest), ["theme", "typing", "font"])
  })

  await test("a file cannot be both an image and a sound", () =>
    expectRejected(
      Promise.resolve().then(() =>
        listAssetReferences(
          parsePackManifest(
            baseManifest({
              theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00" }, backdrop: "shared.bin" } },
              typing: { keys: ["shared.bin"] },
            }),
          ),
        ),
      ),
      /used both as image and as audio/,
    ))

  await test("atmospheres only use the effects the app draws, within the dials' ranges", async () => {
    const atmosphere = (layer: Record<string, unknown>) => baseManifest({ theme: undefined, atmosphere: { layers: [layer] } })
    assert.equal(parsePackManifest(atmosphere({ effect: "snow" })).atmosphere?.layers[0].density, 0.5)
    await expectManifestRejected(atmosphere({ effect: "confetti" }), /effect: must be one of rain, snow/)
    await expectManifestRejected(atmosphere({ effect: "rain", density: 5 }), /density: must be a number from 0.1 to 1/)
    await expectManifestRejected(atmosphere({ effect: "rain", color: "red" }), /color: must be a hex color/)
    await expectManifestRejected(atmosphere({ effect: "rain", script: "x" }), /script: is not a field/)
    await expectManifestRejected(
      baseManifest({ theme: undefined, atmosphere: { layers: [{ effect: "rain" }, { effect: "snow" }, { effect: "dust" }, { effect: "embers" }] } }),
      /layers: needs 1 to 3 entries/,
    )
  })

  await test("a pack from before ambience was retired still opens, without its loops", async () => {
    const loops = [{ id: "rain", name: "Rain", sound: "sound/rain.ogg", volume: 0.6 }]
    const manifest = parsePackManifest(baseManifest({ ambience: loops }))
    assert.equal("ambience" in manifest, false)
    assert.deepEqual(listAssetReferences(manifest), [])
    // Loops alone aren't anything a writer can use.
    await expectManifestRejected(baseManifest({ theme: undefined, ambience: loops }), /a pack needs at least one of/)
  })

  await test("typing sounds need at least one key sound", () =>
    expectManifestRejected(baseManifest({ theme: undefined, typing: { keys: [] } }), /typing.keys: needs 1 to 8 entries/))

  await test("companion growth stages climb and point at real animations", async () => {
    const grown = parsePackManifest(
      companionManifest(32, {
        growth: [
          { streak: 0, name: "Seed" },
          { streak: 3, name: "Sprout", states: { idle: "idle" } },
        ],
      }),
    )
    assert.equal(companionStage(grown.companion!, 0)?.name, "Seed")
    assert.equal(companionStage(grown.companion!, 5)?.name, "Sprout")
    await expectManifestRejected(
      companionManifest(32, { growth: [{ streak: 5, name: "Big" }, { streak: 2, name: "Small" }] }),
      /growth.1.streak: must be higher than the stage before it/,
    )
    await expectManifestRejected(
      companionManifest(32, { growth: [{ streak: 1, name: "Odd", states: { idle: "missing" } }] }),
      /growth.0.states.idle: must name one of the animations/,
    )
  })

  await test("speech lines are short, cleaned text", async () => {
    const withLines = (lines: unknown) => companionManifest(32, { reactions: { goalReached: { animation: "idle", lines } } })
    const parsed = parsePackManifest(withLines(["Nice\u202e work, {name}!"]))
    assert.deepEqual(parsed.companion?.reactions.goalReached?.lines, ["Nice work, {name}!"])
    await expectManifestRejected(withLines(["x".repeat(81)]), /must be 80 characters or fewer/)
    await expectManifestRejected(withLines(["a", "b", "c", "d", "e"]), /lines: needs 1 to 4 entries/)
    await expectManifestRejected(withLines([42]), /lines.0: must be text/)
  })

  // --- Reading pack files ----------------------------------------------------------------------

  await test("every bundled pack opens with the same reader as imports", async () => {
    for (const file of BUILTIN_PACK_FILES) {
      const bytes = readFileSync(resolve(__dirname, "../public", `.${file.url}`))
      const pack = await readPackFile(bytes, { allowReservedId: true })
      assert.equal(pack.manifest.id, file.id)
    }
    const hearth = await readPackFile(readFileSync(resolve(__dirname, "../public/packs/hearth.ascrivia-pack")), { allowReservedId: true })
    assert.deepEqual(packItemKinds(hearth.manifest), ["theme", "companion", "atmosphere", "typing"])
    assert.equal(hearth.manifest.companion?.growth?.length, 3)
    assert.equal(hearth.assets.get("art/campfire.png")?.mime, "image/png")
    assert.equal(hearth.assets.get("sound/flare.wav")?.mime, "audio/wav")
    assert.equal(hearth.assets.has("sound/fire-crackle.wav"), false, "ambience loops are gone")
  })

  // --- The Stationer ------------------------------------------------------------------------------

  const packFiles = new Map<string, PackManifest>()
  for (const file of BUILTIN_PACK_FILES) {
    const pack = await readPackFile(readFileSync(resolve(__dirname, "../public", `.${file.url}`)), { allowReservedId: true })
    packFiles.set(file.id, pack.manifest)
  }
  const manifestFor = (source: string) =>
    packFiles.get(source) ?? [...BUILTIN_THEMES, ...BUILTIN_ATMOSPHERES].find((manifest) => manifest.id === source) ?? null

  await test("every Stationer item points at a real item, with the same name, colors and sounds", () => {
    for (const pack of STATIONER_PACKS) {
      for (const item of pack.items) {
        const where = `${pack.id}: ${item.kind} ${item.name}`
        const manifest: PackManifest | null = manifestFor(item.source)
        assert.ok(manifest, `${where} points at ${item.source}, which doesn't exist`)
        switch (item.kind) {
          case "theme": {
            assert.equal(item.name, manifest.name, where)
            for (const tone of ["light", "dark"] as const) {
              const colors: ThemeColors | undefined = manifest.theme?.[tone]?.colors
              const swatch: ThemeSwatch | undefined = item.swatch[tone]
              assert.equal(Boolean(swatch), Boolean(colors), `${where}: the ${tone} side`)
              if (!colors || !swatch) continue
              assert.equal(swatch.background, colors.background, where)
              assert.equal(swatch.accent, colors.accent, where)
              assert.equal(swatch.paper, colors.paper ?? colors.surface ?? colors.background, where)
              assert.equal(swatch.text, colors.paperText ?? colors.text, where)
              if (colors.chrome) assert.equal(swatch.chrome, colors.chrome, where)
            }
            break
          }
          case "companion": {
            assert.equal(item.name, manifest.companion?.name, where)
            const spoken = Object.values(manifest.companion?.reactions ?? {}).flatMap((reaction) => reaction?.lines ?? [])
            for (const line of item.lines) assert.ok(spoken.includes(line), `${where}: "${line}" isn't one of its lines`)
            const previews = [item.preview, ...(item.stages ?? []).map((stage) => stage.preview)]
            for (const preview of previews) assert.ok(existsSync(resolve(__dirname, "../public", `.${preview}`)), `${where}: ${preview} is missing`)
            assert.deepEqual(
              (item.stages ?? []).map((stage) => [stage.name, stage.streak]),
              (manifest.companion?.growth ?? []).map((stage) => [stage.name, stage.streak]),
              where,
            )
            break
          }
          case "atmosphere":
            assert.equal(item.name, manifest.atmosphere?.name, where)
            // Previews draw these layers, so they must be the pack file's own.
            assert.deepEqual(item.layers, manifest.atmosphere?.layers, where)
            break
          case "profile": {
            assert.equal(item.name, manifest.name, where)
            // A visitor's browser loads these small files, never the pack.
            for (const art of [item.look.banner, item.look.frame, item.look.liveFrame]) {
              assert.match(art, /^\/packs\/profiles\/[a-z0-9-]+\.svg$/, where)
              const svg = readFileSync(resolve(__dirname, "../public", `.${art}`), "utf8")
              assert.ok(svg.startsWith("<svg ") && !/<script|<foreignObject|\son[a-z]+=|href=["'](?!#)|@import|url\((?!#)/i.test(svg), `${where}: ${art} is plain drawing`)
              assert.ok(svg.length < 64 * 1024, `${where}: ${art} is small`)
              if (svg.includes("@keyframes")) assert.ok(svg.includes("prefers-reduced-motion:reduce"), `${where}: ${art} holds still for reduced motion`)
            }
            assert.ok(readFileSync(resolve(__dirname, "../public", `.${item.look.liveFrame}`), "utf8").includes("@keyframes"), `${where}: the live frame moves`)
            for (const layer of item.look.motion) assert.ok((ATMOSPHERE_EFFECTS as readonly string[]).includes(layer.effect), where)
            break
          }
          case "typing":
            assert.equal(item.name, manifest.typing?.name, where)
            break
        }
      }
    }
  })

  await test("everything Ascrivia ships is sold in exactly one Stationer pack, apart from page fonts", () => {
    const shipped: [StationerItemKind, string][] = [
      ...BUILTIN_THEMES.map((manifest): [StationerItemKind, string] => ["theme", manifest.id]),
      ...BUILTIN_ATMOSPHERES.map((manifest): [StationerItemKind, string] => ["atmosphere", manifest.id]),
      ...PROFILE_LOOKS.map(({ item }): [StationerItemKind, string] => ["profile", item.source]),
    ]
    for (const [id, manifest] of packFiles) {
      for (const kind of packItemKinds(manifest)) {
        assert.notEqual(kind, "font", `${id} holds a page font, but page fonts aren't in packs`)
        if (kind !== "font") shipped.push([kind, id])
      }
    }
    for (const [kind, source] of shipped) assert.equal(packsWithItem(kind, source).length, 1, `${kind} ${source}`)
  })

  await test("Stationer packs have unique ids, hold something, and every profile look is anyone's to wear", () => {
    assert.equal(new Set(STATIONER_PACKS.map((pack) => pack.id)).size, STATIONER_PACKS.length)
    for (const pack of STATIONER_PACKS) {
      assert.ok(pack.items.length > 0, pack.id)
      // Nothing in the Stationer is for sale: a pack is only what's in it.
      assert.deepEqual(Object.keys(pack).sort(), ["description", "id", "items", "name", "palette"], pack.id)
    }
    // The server keeps any pack look a writer picks (lib/community/profile.ts), with nothing to own first.
    for (const { item } of PROFILE_LOOKS) {
      const kept = normalizeProfile({ themeId: item.source as PackProfileId, frame: item.source as PackProfileId, effect: item.source as PackProfileId })
      assert.equal(kept.themeId, item.source)
      assert.equal(kept.frame, item.source)
      assert.equal(kept.effect, item.source)
    }
  })

  await test("Use all is offered only for packs with one item of each kind", () => {
    assert.equal(canUseAll(getStationerPack("hearth")!), true)
    assert.equal(canUseAll(getStationerPack("night-train")!), true)
    assert.equal(canUseAll(getStationerPack("weather-night")!), false)
    assert.equal(canUseAll(getStationerPack("house-themes")!), false)
    assert.equal(describeContents(getStationerPack("house-themes")!), "5 themes")
    assert.equal(describeContents(getStationerPack("night-train")!), "Theme, companion, atmosphere, typing sound and profile look")
  })

  await test("each place is whole: one of every kind, a companion that grows, and a sound for a goal", () => {
    for (const id of ["hearth", "greenhouse", "night-train", "maple-hollow"]) {
      const pack = getStationerPack(id)!
      assert.deepEqual(
        pack.items.map((item) => item.kind).sort(),
        Object.keys(ITEM_KIND_NAMES).sort(),
        `${id} has one of each kind`,
      )
      const companion = pack.items.find((item) => item.kind === "companion")
      assert.ok(companion?.kind === "companion" && (companion.stages?.length ?? 0) >= 3, `${id}'s companion grows`)
      const manifest = packFiles.get(companion!.source)
      assert.ok(manifest?.companion?.reactions.goalReached?.sound, `${id}'s companion has a goal sound`)
      for (const tone of ["light", "dark"] as const) {
        if (manifest?.theme?.[tone]) assert.ok(manifest.theme[tone]!.paperTexture, `${id} ${tone} has paper texture`)
      }
      // Everything in a place pack comes from its one file.
      for (const item of pack.items) assert.equal(item.source, companion!.source, `${id} ${item.name}`)
    }
  })

  await test("every page font is everyone's, and each is declared in CSS with files that exist", () => {
    assert.equal(BUILTIN_FONTS[0].id, DEFAULT_PAGE_FONT_ID, "Newsreader comes first, as the default")
    assert.ok(BUILTIN_FONTS.some((font) => font.id === HYPERLEGIBLE_FONT_ID))
    assert.equal(new Set(BUILTIN_FONTS.map((font) => font.id)).size, BUILTIN_FONTS.length, "font ids are unique")
    const css = readFileSync(resolve(__dirname, "../app/globals.css"), "utf8")
    const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body]) => ({
      family: /font-family:\s*"([^"]+)"/.exec(body)?.[1],
      src: /url\("([^"]+)"\)/.exec(body)?.[1],
      weight: /font-weight:\s*([^;]+);/.exec(body)?.[1].trim(),
      style: /font-style:\s*([^;]+);/.exec(body)?.[1].trim(),
    }))
    for (const face of faces) {
      if (face.src?.startsWith("/fonts/")) assert.ok(existsSync(resolve(__dirname, "../public", `.${face.src}`)), `${face.src} is missing`)
    }
    for (const font of BUILTIN_FONTS) {
      assert.ok(FONT_GROUPS.some((entry) => entry.group === font.group), `${font.name} is in a group`)
      const family = /^"([^"]+)"/.exec(font.stack)?.[1]
      const own = faces.filter((face) => face.family === family)
      // Newsreader is one variable file per style, so its weight is a range.
      const has = (weight: string, style: string) => own.some((face) => face.style === style && (face.weight === weight || face.weight?.includes(" ")))
      assert.ok(has("400", "normal") && has("700", "normal"), `${font.name} has regular and bold faces in globals.css`)
    }
  })

  await test("the studio's pack themes keep body text readable and derive safe variables", () => {
    for (const manifest of packFiles.values()) {
      for (const tone of ["light", "dark"] as const) {
        const variant = manifest.theme?.[tone]
        if (!variant) continue
        const failing = checkThemeContrast(variant.colors, tone).filter((check) => !check.ok && check.label !== "Muted text on panels")
        assert.deepEqual(failing, [], `${manifest.id} ${tone}`)
        const variables = deriveThemeVariables(variant.colors, tone)
        for (const name of THEME_VARIABLE_NAMES) assert.ok(isSafeCssValue(variables[name]), `${manifest.id} ${tone} ${name}`)
      }
    }
  })

  await test("a real font file passes as a font, and a font named as a sound does not", async () => {
    const woff2 = readFileSync(resolve(__dirname, "../public/fonts/page/lora-400-normal.woff2"))
    const manifest = baseManifest({ theme: undefined, font: { name: "Test", regular: "fonts/page.woff2" } })
    const pack = await readPackFile(await zipOf({ "manifest.json": JSON.stringify(manifest), "fonts/page.woff2": new Uint8Array(woff2) }))
    assert.equal(pack.assets.get("fonts/page.woff2")?.mime, "font/woff2")
    const disguised = baseManifest({ theme: undefined, typing: { keys: ["x.ogg"] } })
    await expectRejected(
      readPackFile(await zipOf({ "manifest.json": JSON.stringify(disguised), "x.ogg": new Uint8Array(woff2) })),
      /should be an OGG, MP3, WAV, FLAC, or M4A sound, but it is font\/woff2/,
    )
  })

  await test("the bundled Hearth pack cannot be imported as if it were someone else's", async () => {
    const bytes = readFileSync(resolve(__dirname, "../public/packs/hearth.ascrivia-pack"))
    await expectRejected(readPackFile(bytes), /reserved/)
  })

  await test("round-trips a companion pack through the writer and reader", async () => {
    const manifest = parsePackManifest(companionManifest(32)) as PackManifest
    const bytes = await writePackFile(manifest, new Map([["art/pet.png", tinyPng(32, 16)]]))
    const pack = await readPackFile(bytes)
    assert.equal(pack.assets.get("art/pet.png")?.width, 32)
  })

  await test("rejects files that are not zips", () => expectRejected(readPackFile(new TextEncoder().encode("<html>")), /could not be opened as a zip/))

  await test("rejects zips without a top-level manifest", async () =>
    expectRejected(readPackFile(await zipOf({ "pack/manifest.json": JSON.stringify(baseManifest()) })), /no manifest.json/))

  await test("rejects a manifest that is not JSON", async () =>
    expectRejected(readPackFile(await zipOf({ "manifest.json": "{ nope" })), /not valid UTF-8 JSON/))

  await test("rejects oversized manifests before parsing them", async () =>
    expectRejected(
      readPackFile(await zipOf({ "manifest.json": `${JSON.stringify(baseManifest())}${" ".repeat(PACK_LIMITS.manifestBytes)}` })),
      /larger than/,
    ))

  await test("rejects referenced files that are missing", async () => {
    const manifest = baseManifest({
      theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00" }, backdrop: "art/missing.png" } },
    })
    await expectRejected(readPackFile(await zipOf({ "manifest.json": JSON.stringify(manifest) })), /missing from the pack/)
  })

  await test("identifies files by their bytes: SVG, HTML, and scripts are never images", async () => {
    const manifest = baseManifest({
      theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00" }, backdrop: "art/bg.png" } },
    })
    for (const disguised of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      "<html><script>alert(1)</script></html>",
      "alert(document.cookie)",
    ]) {
      await expectRejected(
        readPackFile(await zipOf({ "manifest.json": JSON.stringify(manifest), "art/bg.png": disguised })),
        /art\/bg.png: is not a supported image/,
      )
    }
  })

  await test("a file must be the kind the manifest expects", async () => {
    const manifest = baseManifest({
      theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00" }, backdrop: "art/bg.png" } },
    })
    await expectRejected(
      readPackFile(await zipOf({ "manifest.json": JSON.stringify(manifest), "art/bg.png": tinyWav() })),
      /should be a PNG, JPEG, or WebP image, but it is audio\/wav/,
    )
  })

  await test("stops unpacking a zip bomb at the size limit", async () => {
    const manifest = baseManifest({
      theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00" }, backdrop: "art/bg.png" } },
    })
    // About 9 MB of zeros behind a PNG signature compresses to a few kilobytes.
    const bomb = new Uint8Array(PACK_LIMITS.assetBytes.image + 1024 * 1024)
    bomb.set(tinyPng())
    const started = Date.now()
    await expectRejected(readPackFile(await zipOf({ "manifest.json": JSON.stringify(manifest), "art/bg.png": bomb })), /larger than 8 MB/)
    assert.ok(Date.now() - started < 5000)
  })

  await test("rejects images beyond the dimension limit", async () => {
    const manifest = baseManifest({
      theme: { dark: { colors: { background: "#000", text: "#fff", accent: "#f00" }, backdrop: "art/bg.png" } },
    })
    await expectRejected(
      readPackFile(await zipOf({ "manifest.json": JSON.stringify(manifest), "art/bg.png": tinyPng(PACK_LIMITS.imageDimension + 1, 1) })),
      /at most 4096/,
    )
  })

  await test("rejects companion animations that run off the sprite sheet", async () => {
    const manifest = companionManifest(64)
    await expectRejected(
      readPackFile(await zipOf({ "manifest.json": JSON.stringify(manifest), "art/pet.png": tinyPng(32, 16) })),
      /animations.idle: runs past the edge/,
    )
  })

  await test("ignores files the manifest does not name", async () => {
    const pack = await readPackFile(
      await zipOf({ "manifest.json": JSON.stringify(baseManifest()), "payload.js": "alert(1)", "index.html": "<script></script>" }),
    )
    assert.equal(pack.assets.size, 0)
  })

  // --- Theme tokens ------------------------------------------------------------------------------

  await test("every built-in theme derives a complete, safe set of variables", () => {
    for (const manifest of BUILTIN_THEMES) {
      for (const tone of ["light", "dark"] as const) {
        const variant = manifest.theme?.[tone]
        if (!variant) continue
        const variables = deriveThemeVariables(variant.colors, tone)
        for (const name of THEME_VARIABLE_NAMES) {
          assert.ok(isSafeCssValue(variables[name]), `${manifest.id} ${tone} ${name} = ${variables[name]}`)
        }
      }
    }
  })

  await test("built-in themes keep body text readable", () => {
    for (const manifest of BUILTIN_THEMES) {
      for (const tone of ["light", "dark"] as const) {
        const variant = manifest.theme?.[tone]
        if (!variant) continue
        const failing = checkThemeContrast(variant.colors, tone).filter((check) => !check.ok && check.label !== "Muted text on panels")
        assert.deepEqual(failing, [], `${manifest.id} ${tone}`)
      }
    }
  })

  await test("derived accent text is readable on any accent", () => {
    for (const accent of ["#ffff00", "#000080", "#ff8800", "#777777", "#7c4a2d", "#8fb3ff"]) {
      const palette = resolveThemePalette({ background: "#ffffff", text: "#111111", accent }, "light")
      const ratio = contrastRatio(palette.accentText, palette.accent)
      assert.ok(ratio >= 4.5, `${accent}: ${ratio.toFixed(2)}`)
    }
  })

  await test("status colors stay readable as text on every built-in theme", () => {
    for (const manifest of BUILTIN_THEMES) {
      for (const tone of ["light", "dark"] as const) {
        const variant = manifest.theme?.[tone]
        if (!variant) continue
        const palette = resolveThemePalette(variant.colors, tone)
        const variables = deriveThemeVariables(variant.colors, tone)
        for (const name of ["--destructive-text", "--warning-text", "--success-text"] as const) {
          const [h, s, l] = variables[name].split(" ").map((part) => Number.parseFloat(part))
          const color = hslToRgb(h, s / 100, l / 100)
          const ratio = contrastRatio(color, palette.surface)
          assert.ok(ratio >= 4.5, `${manifest.id} ${tone} ${name}: ${ratio.toFixed(2)}`)
        }
      }
    }
  })

  await test("every atmosphere effect keeps drawing a bounded number of shapes", () => {
    for (const effect of ATMOSPHERE_EFFECTS) {
      for (const scale of [1, 0.4]) {
        let marks = 0
        let invalid = 0
        const record = (...values: number[]) => {
          if (values.some((value) => !Number.isFinite(value))) invalid += 1
        }
        const gradient = (...values: number[]) => {
          record(...values)
          return { addColorStop() {} }
        }
        const ctx = {
          lineCap: "",
          lineWidth: 0,
          strokeStyle: "",
          fillStyle: "",
          globalAlpha: 1,
          globalCompositeOperation: "source-over",
          save() {},
          restore() {},
          scale: record,
          translate: record,
          rotate: record,
          beginPath() {},
          closePath() {},
          moveTo: record,
          lineTo: record,
          stroke() {
            marks += 1
          },
          arc(x: number, y: number, radius: number) {
            record(x, y, radius)
            marks += 1
          },
          ellipse(x: number, y: number, radiusX: number, radiusY: number) {
            record(x, y, radiusX, radiusY)
            marks += 1
          },
          fill() {},
          fillRect(...values: number[]) {
            record(...values)
            marks += 1
          },
          drawImage(_image: unknown, ...values: number[]) {
            record(...values)
            marks += 1
          },
          createLinearGradient: gradient,
          createRadialGradient: gradient,
        } as unknown as CanvasRenderingContext2D
        const system = createEffect({ effect, density: 1, speed: 2, opacity: 1 }, "dark", seededRandom(3), { scale })
        system.resize(1920, 1080)
        // Thirty seconds at 30 frames a second, then one frame drawn.
        for (let frame = 0; frame < 900; frame += 1) system.step(1 / 30, frame / 30)
        system.draw(ctx)
        assert.ok(marks > 0, `${effect} drew nothing`)
        assert.ok(marks <= 1500, `${effect} at ${scale} drew ${marks} shapes`)
        assert.equal(invalid, 0, `${effect} at ${scale} produced non-finite coordinates`)
      }
    }
  })

  await test("built-in atmospheres parse and use known effects", () => {
    assert.ok(BUILTIN_ATMOSPHERES.length >= 4)
    for (const manifest of BUILTIN_ATMOSPHERES) assert.ok(manifest.atmosphere?.layers.length)
  })

  // --- Writing streak, spotlight, keystrokes ---------------------------------------------------------

  await test("the streak counts days that reach the daily goal, ending today or yesterday", () => {
    const day = (offset: number) => {
      const date = new Date(2026, 9, 10)
      date.setDate(date.getDate() - offset)
      return localDayKey(date)
    }
    const now = new Date(2026, 9, 10, 12)
    const goal = STREAK_WORDS_PER_DAY
    assert.deepEqual(streakStatus({}, now), { days: 0, todayWords: 0, todayCounts: false, week: [0, 0, 0, 0, 0, 0, 0] })
    // The week runs oldest first and ends today, for the desk's chart and the writing room's dots.
    assert.deepEqual(streakStatus({ [day(6)]: 10, [day(1)]: 20, [day(0)]: 30 }, now).week, [10, 0, 0, 0, 0, 20, 30])
    assert.equal(streakStatus({ [day(1)]: goal, [day(2)]: goal }, now).days, 2)
    assert.equal(streakStatus({ [day(0)]: goal, [day(1)]: goal, [day(2)]: goal }, now).days, 3)
    assert.equal(streakStatus({ [day(0)]: goal, [day(2)]: goal }, now).days, 1)
    assert.equal(streakStatus({ [day(1)]: goal - 1, [day(2)]: goal }, now).days, 0)
    const log = addWordsToLog(addWordsToLog({}, 30, now), 25, now)
    assert.equal(log[day(0)], 55)
    assert.equal(streakStatus(log, now).todayCounts, true)
  })

  await test("the word log keeps a bounded history", () => {
    let log: Record<string, number> = {}
    const start = new Date(2026, 0, 1, 12)
    for (let offset = 0; offset < 200; offset += 1) {
      const date = new Date(start)
      date.setDate(date.getDate() + offset)
      log = addWordsToLog(log, 60, date)
    }
    assert.equal(Object.keys(log).length, 120)
  })

  await test("late-night writing is named by the evening it began", () => {
    assert.equal(lateNightKey(new Date(2026, 9, 10, 23, 30)), "2026-10-10")
    assert.equal(lateNightKey(new Date(2026, 9, 11, 2, 0)), "2026-10-10")
    assert.equal(lateNightKey(new Date(2026, 9, 11, 9, 0)), null)
  })

  await test("the spotlight finds the sentence around the cursor", () => {
    const text = "It was late. The fire \u201cwhispered.\u201d She wrote on! Then stopped"
    const sentence = (offset: number) => text.slice(...findSentenceRange(text, offset))
    assert.equal(sentence(3), "It was late.")
    assert.equal(sentence(12), "It was late.")
    assert.equal(sentence(13), "The fire \u201cwhispered.\u201d")
    assert.equal(sentence(text.indexOf("She") + 2), "She wrote on!")
    assert.equal(sentence(text.length), "Then stopped")
    assert.deepEqual(findSentenceRange("", 0), [0, 0])
  })

  await test("typing sounds only hear the kind of key, never shortcuts or held keys", () => {
    const key = (init: KeyboardEventInit) => ({ isComposing: false, metaKey: false, ctrlKey: false, altKey: false, repeat: false, key: "a", ...init }) as KeyboardEvent
    assert.equal(classifyKeystroke(key({ key: "q" })), "key")
    assert.equal(classifyKeystroke(key({ key: " " })), "space")
    assert.equal(classifyKeystroke(key({ key: "Enter" })), "enter")
    assert.equal(classifyKeystroke(key({ key: "Backspace", repeat: true })), "backspace")
    assert.equal(classifyKeystroke(key({ key: "s", metaKey: true })), null)
    assert.equal(classifyKeystroke(key({ key: "a", repeat: true })), null)
    assert.equal(classifyKeystroke(key({ key: "ArrowLeft" })), null)
    assert.equal(classifyKeystroke(key({ key: "a", isComposing: true })), null)
  })

  await test("the CSS value guard refuses anything that could load or escape", () => {
    for (const value of ['url("https://x.test")', "url(x)", "red;}body{display:none", 'a"b', "\\61", "expression:1", "a{b}"]) {
      assert.equal(isSafeCssValue(value), false, value)
    }
    assert.equal(isSafeCssValue("0 1px 2px rgba(0, 0, 0, 0.12)"), true)
    assert.equal(isSafeCssValue("linear-gradient(180deg, rgba(1, 2, 3, 1), rgba(4, 5, 6, 1))"), true)
  })

  await test("one-sided themes keep their tone", () => {
    const darkOnly = parsePackManifest(baseManifest()).theme
    assert.equal(effectiveTone(darkOnly, "light"), "dark")
    assert.equal(effectiveTone(darkOnly, "dark"), "dark")
  })

  // --- Boot script ---------------------------------------------------------------------------------

  const runBootScript = (storage: Record<string, string>, prefersDark = false, pathname?: string) => {
    const properties = new Map<string, string>()
    const classes = new Set<string>()
    const attributes = new Map<string, string>()
    const documentElement = {
      style: {
        colorScheme: "",
        setProperty: (name: string, value: string) => properties.set(name, value),
      },
      classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) },
      setAttribute: (name: string, value: string) => attributes.set(name, value),
    }
    vm.runInNewContext(THEME_BOOT_SCRIPT, {
      document: { documentElement },
      window: {
        localStorage: { getItem: (key: string) => storage[key] ?? null },
        matchMedia: () => ({ matches: prefersDark }),
        location: pathname === undefined ? undefined : { pathname },
      },
    })
    return { properties, classes, attributes, colorScheme: documentElement.style.colorScheme }
  }

  await test("boot script follows the saved mode with no theme cached", () => {
    assert.ok(runBootScript({ "ascrivia-theme": "dark" }).classes.has("dark"))
    assert.ok(!runBootScript({ "ascrivia-theme": "light" }, true).classes.has("dark"))
    assert.ok(runBootScript({}, true).classes.has("dark"))
  })

  await test("boot script keeps a dark-only theme dark in light mode and applies its variables", () => {
    const variables = deriveThemeVariables({ background: "#101010", text: "#eeeeee", accent: "#ff8800" }, "dark")
    const result = runBootScript({ "ascrivia-theme": "light", [THEME_CACHE_KEY]: JSON.stringify({ v: 1, id: "tester.cozy", dark: variables }) })
    assert.ok(result.classes.has("dark"))
    assert.equal(result.colorScheme, "dark")
    assert.equal(result.properties.get("--background"), variables["--background"])
  })

  await test("boot script ignores tampered cache values and unknown properties", () => {
    const result = runBootScript({
      "ascrivia-theme": "dark",
      [THEME_CACHE_KEY]: JSON.stringify({
        v: 1,
        id: "x.y",
        dark: { "--background": 'url("https://tracker.test/p.gif")', "--foreground": "0 0% 100%", "--not-allowed": "1", "background-image": "red" },
      }),
    })
    assert.equal(result.properties.has("--background"), false)
    assert.equal(result.properties.get("--foreground"), "0 0% 100%")
    assert.equal(result.properties.has("--not-allowed"), false)
    assert.equal(result.properties.has("background-image"), false)
  })

  await test("boot script survives broken storage", () => {
    assert.doesNotThrow(() => runBootScript({ [THEME_CACHE_KEY]: "{broken" }))
  })

  await test("opening the circle, signing in, setting up, joining and About keep Ascrivia's light look on every device", () => {
    const variables = deriveThemeVariables({ background: "#101010", text: "#eeeeee", accent: "#ff8800" }, "dark")
    const saved = { "ascrivia-theme": "dark", [THEME_CACHE_KEY]: JSON.stringify({ v: 1, id: "tester.cozy", dark: variables }) }
    for (const pathname of ["/", "/login", "/signup", "/setup", "/join/abc123", "/invite/abc123", "/reset-password", "/about"]) {
      for (const prefersDark of [false, true]) {
        const page = runBootScript(saved, prefersDark, pathname)
        assert.equal(page.classes.has("dark"), false, pathname)
        assert.equal(page.colorScheme, "light", pathname)
        assert.equal(page.properties.size, 0, pathname)
        assert.equal(page.attributes.get("data-app-theme"), "brand", pathname)
      }
    }
    const app = runBootScript(saved, false, "/home")
    assert.ok(app.classes.has("dark"))
    assert.equal(app.properties.get("--background"), variables["--background"])
    assert.equal(app.attributes.has("data-app-theme"), false)
  })

  await test("books, profiles and challenges are behind sign-in, so they take the writer's theme", () => {
    const variables = deriveThemeVariables({ background: "#101010", text: "#eeeeee", accent: "#ff8800" }, "dark")
    const saved = { "ascrivia-theme": "dark", [THEME_CACHE_KEY]: JSON.stringify({ v: 1, id: "tester.cozy", dark: variables }) }
    for (const pathname of ["/books/wrk_1", "/u/maya_writes", "/challenges/chl_1"]) {
      const page = runBootScript(saved, false, pathname)
      assert.equal(page.properties.get("--background"), variables["--background"], pathname)
      assert.equal(page.attributes.has("data-app-theme"), false, pathname)
    }
    assert.ok(usesBrandLook("/") && usesBrandLook("/signup") && usesBrandLook("/about") && usesBrandLook("/join/abc123"))
    assert.ok(!usesBrandLook("/home") && !usesBrandLook("/u/maya") && !usesBrandLook("/challenges/chl_1") && !usesBrandLook("/library"))
    assert.ok(!usesBrandLook("/aboutx") && !usesBrandLook("/features/export") && !usesBrandLook("/community"))
    assert.ok(isWritingRoom("/write/prj_1") && isWritingRoom("/write") && !isWritingRoom("/writers") && !isWritingRoom("/home"))
  })

  const failed = results.filter((result) => result.error)
  for (const result of results) {
    console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  }
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
