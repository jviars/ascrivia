// Checks the pictures on the apps without a browser: every app has one, every logo file an app names is in public/apps/
// (and no file there goes unused), each is a plain picture with no script, event handler or link to anywhere else, and the
// README beside them says where they came from. The look of them is for the eyes, in Settings → Apps.
// Run with `npm run test:apps`.

import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { APP_LOOKS, CHAT_LOGOS, LOGOS, STORAGE_SERVICES, type LogoId } from "../components/settings/apps/app-logos"
import { APP_IDS } from "../lib/apps/registry"

const results: { name: string; error?: string }[] = []

function test(name: string, run: () => void) {
  try {
    run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const FOLDER = join(import.meta.dirname, "..", "public", "apps")
const fileOf = (logo: LogoId) => join(FOLDER, LOGOS[logo].src.replace(/^\/apps\//, ""))
const svgs = readdirSync(FOLDER).filter((name) => name.endsWith(".svg"))

test("every app has a picture, and nothing is left over for an app that's gone", () => {
  assert.deepEqual(Object.keys(APP_LOOKS).sort(), [...APP_IDS].sort())
})

test("each look is one the page can draw", () => {
  const glyphs = new Set(["mailbox", "newspaper", "smartphone", "backup", "tablet", "dictionary", "webhook"])
  for (const id of APP_IDS) {
    const look = APP_LOOKS[id]
    if (look.kind === "logo") assert.ok(look.logo in LOGOS, `${id} names a logo that isn't in the list: ${look.logo}`)
    else if (look.kind === "glyph") assert.ok(glyphs.has(look.glyph), `${id} names a glyph the page can't draw: ${look.glyph}`)
    else assert.ok(look.kind === "chats" || look.kind === "date", `${id} has an unknown look`)
  }
})

test("the real logos are on the apps they belong to", () => {
  assert.deepEqual(APP_LOOKS.email, { kind: "logo", logo: "resend" })
  assert.deepEqual(APP_LOOKS.languagetool, { kind: "logo", logo: "languagetool" })
  assert.deepEqual(APP_LOOKS.rss, { kind: "logo", logo: "rss" })
  assert.equal(APP_LOOKS.webhook.kind, "chats")
  assert.equal(APP_LOOKS.calendar.kind, "date")
  assert.deepEqual([...CHAT_LOGOS], ["discord", "slack", "telegram"])
  assert.deepEqual(
    STORAGE_SERVICES.map((service) => service.label),
    ["Backblaze B2", "Cloudflare R2", "Amazon S3", "Wasabi", "MinIO"],
  )
  // Kindle has no logo to use, and the README says so.
  assert.equal(APP_LOOKS.kindle.kind, "glyph")
  assert.match(readFileSync(join(FOLDER, "README.md"), "utf8"), /Kindle/)
})

test("every logo file an app, a chat or a storage service names is there, and has a name for a screen reader", () => {
  for (const [id, logo] of Object.entries(LOGOS)) {
    assert.equal(logo.src, `/apps/${id}.svg`, `${id}: its address should follow its id`)
    assert.ok(existsSync(fileOf(id as LogoId)), `${id}: ${logo.src} isn't in public/apps/`)
    assert.ok(logo.name.trim().length > 0, `${id} has no name`)
  }
  for (const service of STORAGE_SERVICES) assert.ok(service.logo in LOGOS, `${service.label} names a logo that isn't in the list`)
})

test("no logo file sits unused in public/apps/", () => {
  const named = new Set(Object.keys(LOGOS).map((id) => `${id}.svg`))
  assert.deepEqual(svgs.filter((name) => !named.has(name)).sort(), [])
})

test("every logo is a plain picture: no script, event handler, style, embedded page or link to anywhere else", () => {
  assert.ok(svgs.length >= Object.keys(LOGOS).length)
  for (const name of svgs) {
    const svg = readFileSync(join(FOLDER, name), "utf8")
    assert.match(svg.trimStart(), /^<svg[\s>]/, `${name} should start with <svg`)
    assert.doesNotMatch(svg, /<script|<foreignObject|<iframe|<object|<embed|<image|<style|<a[\s>]|<use[\s>]|<!ENTITY|<!DOCTYPE/i, `${name} has an element a logo shouldn't`)
    assert.doesNotMatch(svg, /\son[a-z]+\s*=/i, `${name} has an event handler`)
    assert.doesNotMatch(svg, /javascript:|data:|https?:\/\/(?!www\.w3\.org\/)/i, `${name} points somewhere else`)
    // The only references are to the picture's own gradients and clip paths.
    for (const [, target] of svg.matchAll(/\b(?:xlink:)?href\s*=\s*"([^"]*)"/g)) assert.match(target, /^#/, `${name} links to ${target}`)
    for (const [, target] of svg.matchAll(/url\(\s*['"]?([^)'"]*)/g)) assert.match(target, /^#/, `${name} reaches for ${target}`)
    // A logo that borrows the text colour would turn out black on a picture tag.
    assert.doesNotMatch(svg, /currentColor/, `${name} uses currentColor, which an image can't inherit`)
  }
})

test("each single-colour logo is in its brand's colour", () => {
  const brand: Partial<Record<LogoId, string>> = {
    resend: "#000000",
    rss: "#FFA500",
    languagetool: "#45A1FC",
    backblaze: "#E21E29",
    cloudflare: "#F38020",
    wasabi: "#01CD3E",
    minio: "#C72E49",
  }
  for (const [logo, hex] of Object.entries(brand)) assert.match(readFileSync(fileOf(logo as LogoId), "utf8"), new RegExp(`fill="${hex}"`), `${logo} should be ${hex}`)
})

test("the README says where the logos came from and whose they are", () => {
  const readme = readFileSync(join(FOLDER, "README.md"), "utf8")
  assert.match(readme, /trademarks of their owners/)
  assert.match(readme, /svgl\.app/)
  assert.match(readme, /Simple Icons/)
})

const failed = results.filter((result) => result.error)
for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
if (failed.length > 0) process.exit(1)
