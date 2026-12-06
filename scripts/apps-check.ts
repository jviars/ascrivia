// Checks the Apps framework without a web server, Docker or the internet: the registry of apps and its words,
// the field checks (a secret is never shown again), the safe way to send to an address an owner typed in (loopback,
// private, link-local and metadata addresses, IPv6, names that resolve to private addresses, redirects, plain
// http, size and time limits, and that the connection goes to the address that was checked), what the owner
// and everyone else may do (every app off until the owner turns it on; settings sealed; needs; a personal app
// never on for a writer who didn't turn it on), the Test button, the notification the owner gets when an app
// stops working (at most once a day), the outbox (where an app starts, order, a place that survives a restart,
// the same idempotency key for a repeat, one app failing never holding up another) and the scheduler's calls.
// Run with `npm run test:apps`.

import assert from "node:assert/strict"
import { readFileSync, existsSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { checkFields, endingOf, missingFields, viewFields } from "../lib/apps/fields"
import { APP_CATEGORIES, APP_IDS, APPS, appDef, appsIn, hasPersonalSwitch, isAppId, needsLine, type AppId } from "../lib/apps/registry"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { HOUSE_USER_ID } from "../lib/community/groups"
import type { Notification } from "../lib/community/types"
import { clearDeliverers, deliverers, GiveUp, registerDeliverer, runOutbox, SETTLE_MS, startOutbox, stopOutbox, TURN_BUDGET_MS, type Deliverer, type OutboxEvent } from "../lib/server/app-outbox"
import {
  ALERT_GAP_MS,
  AppProblem,
  appConfig,
  appFailed,
  getApp,
  isAppOn,
  loadAppConfig,
  markApp,
  ownersOf,
  personalPrefs,
  setApp,
  usersWithAppOn,
  type AppRecord,
  type PreferenceRecord,
} from "../lib/server/apps"
import emailApp from "../lib/server/apps/email"
import { serverApp } from "../lib/server/apps/index"
import type { ServerApp } from "../lib/server/apps/types"
import { appsInUse, listApps, readMine, saveApp, saveMine, testApp, type AppsServiceDeps } from "../lib/server/apps-service"
import { runAppTask, tickTask } from "../lib/server/app-tasks"
import { deriveSecret } from "../lib/server/stack"
import {
  checkOutboundAddress,
  isBlockedAddress,
  isRailwayPrivateAddress,
  outboundFetch,
  OutboundError,
  sendPinned,
  type OutboundReason,
  type ResolvedAddress,
  type Resolver,
} from "../lib/server/outbound"
import { APP_TASK_PREFIX, CRON_HEADER, MAINTENANCE_TASK, OUTBOX_TASK, readSigned, SIGNING_LABELS, signValue } from "../lib/signing"
import { cronMatches } from "../server/cron"
import { appTasks, maintenanceTask, outboxTask } from "../server/scheduler"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"
const KEY = deriveSecret("apps", SECRET)
const EMAIL_KEY = deriveSecret("email-config", SECRET)

const rejects = async (work: Promise<unknown>, reason: OutboundReason, message?: RegExp) => {
  try {
    await work
  } catch (error) {
    assert.ok(error instanceof OutboundError, `expected an OutboundError, got ${String(error)}`)
    assert.equal(error.reason, reason, error.message)
    if (message) assert.match(error.message, message)
    return
  }
  assert.fail(`expected it to be refused as ${reason}`)
}

async function main() {
  const spoken = { error: console.error, warn: console.warn, log: console.log }
  const quiet = () => Object.assign(console, { error: () => {}, warn: () => {} })
  const loud = () => Object.assign(console, spoken)

  /* ---------- the registry ------------------------------------------------------------------------ */

  await test("all eleven apps are declared, each with its words, and none hints at AI", () => {
    assert.deepEqual([...APP_IDS].sort(), ["backups", "calendar", "dictionary", "email", "email-notifications", "kindle", "languagetool", "push", "rss", "webhook", "weekly-recap"])
    assert.equal(new Set(APP_IDS).size, APPS.length, "ids are unique")
    for (const app of APPS) {
      assert.ok(app.name && app.summary && app.sends && app.about.length > 0 && app.steps.length > 0, `${app.id} has its words`)
      assert.ok(APP_CATEGORIES.includes(app.category), `${app.id} is in a known category`)
      assert.ok(app.docsHref.startsWith("https://ascrivia.com/docs/apps/"), `${app.id} links to the site's docs`)
      for (const need of app.needs ?? []) assert.ok(isAppId(need) && need !== app.id, `${app.id} needs a real, other app`)
      assert.ok(existsSync(new URL(`../lib/server/apps/${app.id}.ts`, import.meta.url)), `${app.id} has lib/server/apps/${app.id}.ts`)
      assert.ok(existsSync(new URL(`../components/settings/apps/${app.id}-panel.tsx`, import.meta.url)), `${app.id} has its panel`)
      assert.ok(serverApp(app.id), `${app.id} is in the server map`)
      // Plain words: no jargon that a friend in a writing group wouldn't know, and nothing about AI.
      const words = JSON.stringify([app.name, app.summary, app.about, app.sends, app.steps, app.configFields.map((field) => [field.label, field.help]), app.personalFields.map((field) => [field.label, field.help])])
      assert.doesNotMatch(words, /\bAI\b|\bGPT|\bLLM|OpenAI|Anthropic|Claude|machine learning|artificial intelligence/i, `${app.id} says nothing about AI`)
      for (const field of [...app.configFields, ...app.personalFields]) {
        if (field.type === "select" || field.type === "checks") assert.ok(field.options && field.options.length > 0, `${app.id}.${field.key} has choices`)
      }
      if (app.schedule) assert.doesNotThrow(() => cronMatches(app.schedule!.cron, new Date()), `${app.id}'s schedule is a cron expression`)
    }
    assert.equal(APPS.filter((app) => app.category === "Chat").length, 1)
    assert.equal(APP_CATEGORIES.flatMap((category) => appsIn(category)).length, 11, "every app is in a category that's listed")
  })

  await test("automations run through another app, and every app that needs one says which", () => {
    assert.deepEqual(appsIn("Automations").map((app) => app.id), ["email-notifications", "weekly-recap"])
    for (const app of appsIn("Automations")) assert.ok(app.needs && app.needs.length > 0, `${app.id} is an automation, so it runs through another app`)
    assert.equal(needsLine(appDef("email-notifications")), "Needs Email (Resend)")
    assert.equal(needsLine(appDef("kindle")), "Needs Email (Resend)")
    assert.equal(needsLine(appDef("calendar")), null)
    const grid = readFileSync(new URL("../components/settings/sections/apps-section.tsx", import.meta.url), "utf8")
    const page = readFileSync(new URL("../components/settings/apps/app-page.tsx", import.meta.url), "utf8")
    assert.match(grid, /needsLine\(def\)/, "a card says what its app needs")
    assert.match(page, /needsLine\(def\)/, "an app's page says what it needs")
  })

  await test("the two kinds of app, and what each needs", () => {
    assert.deepEqual(APPS.filter((app) => app.kind === "circle").map((app) => app.id), ["email", "webhook", "backups", "dictionary", "languagetool"])
    assert.deepEqual(APPS.filter((app) => app.kind === "personal").map((app) => app.id), ["email-notifications", "weekly-recap", "push", "calendar", "rss", "kindle"])
    assert.equal(hasPersonalSwitch(appDef("languagetool")), true, "Grammar and spelling is the owner's and each writer's")
    assert.equal(hasPersonalSwitch(appDef("backups")), false)
    for (const id of ["email-notifications", "weekly-recap", "kindle"] as const) assert.deepEqual(appDef(id).needs, ["email"])
    assert.equal(appDef("email").needs, undefined)
    assert.deepEqual(APPS.filter((app) => app.schedule).map((app) => app.id), ["email-notifications", "weekly-recap", "backups"])
    // Every app says what leaves the circle, and the ones that send writing say they don't.
    assert.match(appDef("email-notifications").sends, /Never chapter text/)
    assert.match(appDef("webhook").sends, /Never chapter text/)
    assert.match(appDef("dictionary").sends, /Only the word you look up/)
  })

  /* ---------- the field checks ---------------------------------------------------------------------- */

  await test("a form is checked against the registry's fields, and a secret is never shown again", () => {
    const fields = appDef("backups").configFields
    const good = { endpoint: "https://s3.example.com", region: "auto", bucket: "circle", accessKeyId: "AKIA1234", secretAccessKey: "very-secret-value-1a2b", passphrase: "correct horse battery staple", keep: "7" }
    const checked = checkFields(fields, good)
    assert.ok(checked.ok)
    assert.equal(checked.ok && checked.values.keep, 7, "a number typed as text is a number")
    assert.equal(checked.ok && checked.values.secretAccessKey, "very-secret-value-1a2b")
    // Left out, a secret stays; sent empty, it stays; a value that isn't a field is dropped.
    const again = checkFields(fields, { endpoint: "https://s3.example.com", region: "auto", bucket: "circle", accessKeyId: "AKIA1234", secretAccessKey: "", extra: "x" }, checked.ok ? checked.values : {})
    assert.ok(again.ok && again.values.secretAccessKey === "very-secret-value-1a2b" && !("extra" in again.values))
    assert.equal(again.ok && again.values.keep, 7, "what wasn't sent is kept")
    // What's missing is asked for, by name.
    assert.deepEqual(checkFields(fields, { ...good, bucket: "" }), { ok: false, message: "Bucket is needed." })
    assert.equal(checkFields(fields, { ...good, bucket: "" }, {}, { partial: true }).ok, true, "settings can be saved for later")
    assert.match(JSON.stringify(checkFields(fields, { ...good, passphrase: "short" })), /at least 12 characters/)
    assert.match(JSON.stringify(checkFields(fields, { ...good, keep: "0" })), /between 1 and 365/)
    assert.match(JSON.stringify(checkFields(fields, { ...good, keep: "many" })), /whole number/)
    assert.match(JSON.stringify(checkFields(fields, { ...good, endpoint: "https://user:pass@s3.example.com" })), /name or password/)
    assert.match(JSON.stringify(checkFields(fields, { ...good, endpoint: "ftp://s3.example.com" })), /https/)
    assert.match(JSON.stringify(checkFields(fields, { ...good, bucket: "a\nb" })), /line breaks/)
    assert.match(JSON.stringify(checkFields(fields, { ...good, bucket: 5 })), /should be text/)
    // Choices and ticks.
    assert.match(JSON.stringify(checkFields(appDef("email-notifications").personalFields, { mode: "weekly" })), /Pick one of the choices/)
    const ticks = checkFields(appDef("webhook").configFields, { events: ["board", "joined"] })
    assert.deepEqual(ticks.ok && ticks.values.events, ["joined", "board"], "ticks come back in the registry's order")
    assert.match(JSON.stringify(checkFields(appDef("webhook").configFields, { events: ["everything"] })), /Pick from the choices/)
    assert.match(JSON.stringify(checkFields(appDef("webhook").configFields, { events: [] })), /What to post is needed/)
    const none = checkFields(appDef("email-notifications").personalFields, { kinds: [] })
    assert.ok(none.ok && Array.isArray(none.values.kinds) && none.values.kinds.length === 0, "none ticked is a choice when nothing is required")
    assert.deepEqual(viewFields(appDef("email-notifications").personalFields, none.ok ? none.values : {}).kinds, [])
    assert.equal((viewFields(appDef("email-notifications").personalFields, null).kinds as string[]).length, 5, "everything is ticked until someone chooses")
    const kindle = checkFields(appDef("kindle").personalFields, { address: "Bo@Kindle.com" })
    assert.ok(kindle.ok && kindle.values.address === "bo@kindle.com")
    assert.match(JSON.stringify(checkFields(appDef("kindle").personalFields, { address: "not an address" })), /email address/)
    assert.ok(checkFields(appDef("weekly-recap").personalFields, { timezone: "Europe/London" }).ok)
    // A zone the server doesn't know is kept as none rather than refused (it counts as UTC): see the block at the end.
    const unknownZone = checkFields(appDef("weekly-recap").personalFields, { timezone: "Mars/Olympus" })
    assert.ok(unknownZone.ok && !("timezone" in unknownZone.values))

    // What a browser may see: the secret's last four characters at most, never the secret.
    const shown = viewFields(fields, checked.ok ? checked.values : {})
    assert.deepEqual(shown.secretAccessKey, { set: true, ending: "1a2b" })
    assert.deepEqual(shown.passphrase, { set: true, ending: null }, "a passphrase shows only that it's saved")
    assert.doesNotMatch(JSON.stringify(shown), /very-secret-value|correct horse/)
    assert.equal(shown.bucket, "circle")
    assert.deepEqual(viewFields(fields, null).secretAccessKey, { set: false, ending: null })
    assert.equal(viewFields(fields, null).keep, 14, "defaults show until something else is saved")
    assert.equal(endingOf("short"), null, "a short secret shows nothing of itself")
    assert.deepEqual(missingFields(fields, { bucket: "x" }).slice(0, 2), ["Storage address (endpoint)", "Region"])
    assert.deepEqual(missingFields(fields, checked.ok ? checked.values : {}), [])
  })

  /* ---------- sending to an address the owner typed ----------------------------------------------------- */

  await test("loopback, private, link-local, shared and metadata addresses are never the internet's", () => {
    for (const blocked of [
      "127.0.0.1", "127.255.255.254", "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.168.255.255", "169.254.169.254", "169.254.0.1",
      "100.64.0.1", "100.127.255.255", "100.100.100.200", "192.0.0.1", "192.0.2.5", "198.18.0.1", "198.51.100.7", "203.0.113.9", "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255", "168.63.129.16",
    ]) {
      assert.equal(isBlockedAddress(blocked), true, `${blocked} is blocked`)
    }
    for (const open of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "11.0.0.1", "169.253.1.1", "198.17.0.1", "198.20.0.1"]) {
      assert.equal(isBlockedAddress(open), false, `${open} is public`)
    }
  })

  await test("IPv6: loopback, unique-local, link-local, mapped, translated and documentation addresses are blocked", () => {
    for (const blocked of [
      "::", "::1", "::2", "fe80::1", "fe80::abcd:1", "fc00::1", "fd12:3456:789a::5", "fdff::1", "ff02::1", "ff00::", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:169.254.169.254",
      "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::8.8.8.8", "100::1", "2001:db8::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2002:7f00:1::", "2002:808:808::", "3fff::1", "fec0::1", "1::1", "4000::1",
      "not an address",
    ]) {
      assert.equal(isBlockedAddress(blocked), true, `${blocked} is blocked`)
    }
    for (const open of ["2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001:81b::200e", "::ffff:8.8.8.8", "2001:1::1"]) {
      assert.equal(isBlockedAddress(open), false, `${open} is public`)
    }
    // Railway's private network is the one thing a .railway.internal name may answer with.
    for (const railway of ["fd12:abcd::5", "fc00::1", "10.0.0.5", "100.64.3.4", "::ffff:10.1.2.3"]) assert.equal(isRailwayPrivateAddress(railway), true, `${railway} is Railway's`)
    for (const other of ["127.0.0.1", "::1", "169.254.169.254", "fe80::1", "192.168.0.1", "172.16.0.1", "8.8.8.8", "::", "ff02::1"]) assert.equal(isRailwayPrivateAddress(other), false, `${other} isn't`)
  })

  const resolvesTo =
    (map: Record<string, string[]>): Resolver =>
    async (host) => {
      const found = map[host]
      if (!found) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" })
      return found.map((address): ResolvedAddress => ({ address, family: address.includes(":") ? 6 : 4 }))
    }
  const PUBLIC = resolvesTo({ "hooks.example.com": ["93.184.216.34"], "dual.example.com": ["93.184.216.34", "2606:4700:4700::1111"] })

  await test("an address is refused when it names an inside place, however it is written", async () => {
    const check = (address: string) => checkOutboundAddress(address, { resolve: PUBLIC })
    for (const address of [
      "https://127.0.0.1/hook",
      "https://127.1/hook",
      "https://2130706433/hook",
      "https://0x7f.0.0.1/hook",
      "https://0177.0.0.1/hook",
      "https://[::1]/hook",
      "https://[::ffff:127.0.0.1]/hook",
      "https://[::ffff:7f00:1]/",
      "https://[fd12:3456::1]/",
      "https://[fe80::1]/",
      "https://10.1.2.3/",
      "https://192.168.1.10:8443/",
      "https://169.254.169.254/latest/meta-data/",
      "https://[fd00:ec2::254]/latest/meta-data/",
      "https://100.100.100.200/",
      "https://localhost/",
      "https://LOCALHOST./",
      "https://app.localhost/",
      "https://printer.local/",
      "https://nas.lan/",
      "https://metadata.google.internal/",
      "https://intranet/",
      "https://hooks.example.com@127.0.0.1/",
    ]) {
      await rejects(check(address), address.includes("@") ? "bad-address" : "blocked", undefined)
    }
    await rejects(check("https://user:pass@hooks.example.com/"), "bad-address", /name or password/)
    await rejects(check("not a url"), "bad-address", /https/)
    await rejects(check("ftp://hooks.example.com/"), "insecure")
    await rejects(check("file:///etc/passwd"), "insecure")
    await rejects(check("javascript:alert(1)"), "insecure")
    // A public name is fine, and the check hands back what a request needs.
    const fine = await check("https://hooks.example.com/api/webhooks/1/abc")
    assert.equal(fine.url.hostname, "hooks.example.com")
    assert.deepEqual(fine.addresses, [{ address: "93.184.216.34", family: 4 }])
    assert.ok((await check("https://8.8.8.8/")).addresses.length === 1, "a public address needs no lookup")
    assert.ok((await check("https://[2606:4700:4700::1111]/")).addresses[0].family === 6)
  })

  await test("a name that resolves to an inside address is refused, even when other answers are public", async () => {
    const resolve = resolvesTo({
      "evil.example.com": ["10.0.0.5"],
      "metadata.example.com": ["169.254.169.254"],
      "mixed.example.com": ["93.184.216.34", "127.0.0.1"],
      "six.example.com": ["fd12::1"],
      "mapped.example.com": ["::ffff:192.168.0.9"],
      "good.example.com": ["93.184.216.34"],
      "none.example.com": [],
    })
    for (const name of ["evil", "metadata", "mixed", "six", "mapped"]) await rejects(checkOutboundAddress(`https://${name}.example.com/hook`, { resolve }), "blocked", /private network/)
    await rejects(checkOutboundAddress("https://missing.example.com/", { resolve }), "not-found", /couldn’t find that address/)
    await rejects(checkOutboundAddress("https://none.example.com/", { resolve }), "not-found")
    // A name server that didn't answer this time is worth another try, unlike a name that doesn't exist.
    const flaky: Resolver = async () => {
      throw Object.assign(new Error("getaddrinfo EAI_AGAIN hooks.example.com"), { code: "EAI_AGAIN" })
    }
    await rejects(checkOutboundAddress("https://hooks.example.com/", { resolve: flaky }), "network", /try again/)
    assert.ok((await checkOutboundAddress("https://good.example.com/", { resolve })).addresses.length === 1)
    // A lookup that never answers is a timeout, not a hang.
    await rejects(checkOutboundAddress("https://slow.example.com/", { resolve: () => new Promise(() => {}), timeoutMs: 40 }), "timeout")
  })

  await test("plain http is refused, except to a .railway.internal name when the app says so", async () => {
    const resolve = resolvesTo({
      "hooks.example.com": ["93.184.216.34"],
      "languagetool.railway.internal": ["fd12:abcd::5"],
      "v4.railway.internal": ["100.64.9.9"],
      "db.railway.internal": ["fd12:abcd::9"],
      "auth.railway.internal": ["fd12:abcd::8"],
      "ascrivia.railway.internal": ["fd12:abcd::7"],
      "loop.railway.internal": ["127.0.0.1"],
      "meta.railway.internal": ["169.254.169.254"],
      "linklocal.railway.internal": ["fe80::1"],
    })
    await rejects(checkOutboundAddress("http://hooks.example.com/", { resolve }), "insecure", /https/)
    await rejects(checkOutboundAddress("http://hooks.example.com/", { resolve, allowRailwayInternal: true }), "insecure", /railway\.internal/)
    await rejects(checkOutboundAddress("http://languagetool.railway.internal:8010/", { resolve }), "insecure", /https/)
    // Not for an address typed as numbers, even a private one that Railway might use.
    await rejects(checkOutboundAddress("http://10.0.0.5:8010/", { resolve, allowRailwayInternal: true }), "insecure")
    await rejects(checkOutboundAddress("http://[fd12:abcd::5]:8010/", { resolve, allowRailwayInternal: true }), "insecure")
    // The private network's own name works, over http or https, when allowed.
    const allowed = await checkOutboundAddress("http://languagetool.railway.internal:8010/v2/check", { resolve, allowRailwayInternal: true })
    assert.equal(allowed.viaRailway, true)
    assert.equal(allowed.url.port, "8010")
    assert.equal((await checkOutboundAddress("https://languagetool.railway.internal/", { resolve, allowRailwayInternal: true })).viaRailway, true)
    assert.equal((await checkOutboundAddress("http://v4.railway.internal:8010/", { resolve, allowRailwayInternal: true })).addresses[0].address, "100.64.9.9")
    // But not to the circle's own services, and not to anything that isn't on the private network.
    for (const own of ["db", "auth", "ascrivia"]) await rejects(checkOutboundAddress(`http://${own}.railway.internal:8010/`, { resolve, allowRailwayInternal: true }), "blocked", /circle’s own services/)
    for (const name of ["loop", "meta", "linklocal"]) await rejects(checkOutboundAddress(`http://${name}.railway.internal/`, { resolve, allowRailwayInternal: true }), "blocked")
    // Without the allowance a .railway.internal name is just an inside name.
    await rejects(checkOutboundAddress("https://languagetool.railway.internal/", { resolve }), "blocked")
    await rejects(checkOutboundAddress("http://railway.internal/", { resolve, allowRailwayInternal: true }), "insecure")
  })

  // A server that stands in for the other end, reached by going straight to the address we hand it.
  let hits = 0
  let lastHost = ""
  const stand: Server = createServer((request, response) => {
    hits += 1
    lastHost = request.headers.host ?? ""
    const url = request.url ?? "/"
    if (url === "/redirect") {
      response.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" })
      response.end()
    } else if (url === "/big") {
      response.on("error", () => {})
      response.writeHead(200, { "content-length": String(2_000_000) })
      response.end("x".repeat(2_000_000))
    } else if (url === "/stream") {
      response.writeHead(200)
      const timer = setInterval(() => response.write("y".repeat(400)), 5)
      response.on("close", () => clearInterval(timer))
    } else if (url === "/slow") {
      // Never answers.
    } else if (url === "/echo") {
      const chunks: Buffer[] = []
      request.on("data", (chunk: Buffer) => chunks.push(chunk))
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json", "x-seen-length": String(request.headers["content-length"] ?? "") })
        response.end(JSON.stringify({ method: request.method, body: Buffer.concat(chunks).toString("utf8"), encoding: request.headers["accept-encoding"], agent: request.headers["user-agent"], custom: request.headers["x-custom"] }))
      })
    } else {
      response.writeHead(url === "/missing" ? 404 : 200, { "content-type": "text/plain" })
      response.end("ok")
    }
  })
  await new Promise<void>((resolve) => stand.listen(0, "127.0.0.1", resolve))
  const port = (stand.address() as AddressInfo).port
  const LOCAL: ResolvedAddress[] = [{ address: "127.0.0.1", family: 4 }]
  const pinned = (path: string, over: Partial<Parameters<typeof sendPinned>[0]> = {}) =>
    sendPinned({ url: new URL(`http://chat.example.test:${port}${path}`), addresses: LOCAL, method: "GET", headers: {}, timeoutMs: 2000, maxBytes: 10_000, ...over })

  try {
    await test("the connection goes to the address that was checked, not to the name again", async () => {
      // chat.example.test doesn't exist anywhere: the only way to reach the server is the address we gave.
      const response = await pinned("/ok")
      assert.equal(response.status, 200)
      assert.equal(response.text(), "ok")
      assert.equal(lastHost, `chat.example.test:${port}`, "the name is still what the other end is asked for")
      assert.equal((await pinned("/missing")).ok, false, "a 404 comes back as an answer, for the caller to read")
    })

    await test("a redirect is refused, not followed", async () => {
      const before = hits
      await rejects(pinned("/redirect"), "redirect", /somewhere else/)
      assert.equal(hits, before + 1, "one request, and nothing was fetched from where it pointed")
    })

    await test("an answer bigger than the limit is refused, whether it says so or not", async () => {
      await rejects(pinned("/big"), "too-large", /more than Ascrivia will read/)
      await rejects(pinned("/stream", { maxBytes: 1000 }), "too-large")
      assert.equal((await pinned("/ok", { maxBytes: 2 })).text(), "ok", "exactly the limit is fine")
    })

    await test("a request that never answers times out", async () => {
      const started = Date.now()
      await rejects(pinned("/slow", { timeoutMs: 150 }), "timeout", /didn’t answer within/)
      assert.ok(Date.now() - started < 1500)
    })

    await test("a refused connection is said in plain words", async () => {
      const dead = createServer()
      await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", resolve))
      const deadPort = (dead.address() as AddressInfo).port
      await new Promise<void>((resolve) => dead.close(() => resolve()))
      await rejects(sendPinned({ url: new URL(`http://chat.example.test:${deadPort}/`), addresses: LOCAL, method: "GET", headers: {}, timeoutMs: 1000, maxBytes: 100 }), "network", /couldn’t connect/)
    })

    await test("outboundFetch checks first, then sends the body and headers it was given, and nothing else", async () => {
      // To the stand-in by way of the real check: a name that resolves to loopback is stopped before any request.
      const before = hits
      await rejects(outboundFetch(`https://chat.example.test:${port}/ok`, { resolve: resolvesTo({ "chat.example.test": ["127.0.0.1"] }) }), "blocked")
      await rejects(outboundFetch(`http://chat.example.test:${port}/ok`, { resolve: PUBLIC }), "insecure")
      assert.equal(hits, before, "nothing reached the server")

      // A public name goes through `send` with the vetted addresses; a test's stand-in for the network.
      const sent: Parameters<typeof sendPinned>[0][] = []
      const answer = await outboundFetch("https://hooks.example.com/api/hook", {
        resolve: PUBLIC,
        method: "POST",
        headers: { "Content-Type": "application/json", Host: "evil.example", "content-length": "1", "x-custom": "yes" },
        body: JSON.stringify({ content: "Ben added Chapter 4" }),
        maxBytes: 500,
        send: async (request) => {
          sent.push(request)
          return { status: 204, ok: true, headers: {}, body: Buffer.alloc(0), text: () => "", json: () => ({}) as never }
        },
      })
      assert.equal(answer.status, 204)
      assert.equal(sent.length, 1)
      assert.equal(sent[0].url.href, "https://hooks.example.com/api/hook")
      assert.deepEqual(sent[0].addresses, [{ address: "93.184.216.34", family: 4 }])
      assert.equal(sent[0].method, "POST")
      assert.equal(sent[0].maxBytes, 500)
      assert.deepEqual(Object.keys(sent[0].headers).sort(), ["Content-Type", "x-custom"], "Host and Content-Length are the library's to set")
      assert.equal(sent[0].body?.toString("utf8"), '{"content":"Ben added Chapter 4"}')
      assert.ok(sent[0].timeoutMs <= 10_000 && sent[0].timeoutMs > 5000, "ten seconds by default, the lookup counted")
    })

    await test("a real request sends its body and asks for no compression", async () => {
      const response = await pinned("/echo", { method: "POST", headers: { "x-custom": "yes" }, body: Buffer.from("héllo") })
      const seen = response.json<{ method: string; body: string; encoding: string; agent: string; custom: string }>()
      assert.equal(seen.method, "POST")
      assert.equal(seen.body, "héllo")
      assert.equal(seen.encoding, "identity", "an answer is never decompressed, so it can't be inflated past the limit")
      assert.equal(seen.agent, "Ascrivia")
      assert.equal(seen.custom, "yes")
      assert.equal(response.headers["x-seen-length"], String(Buffer.byteLength("héllo")))
    })
  } finally {
    stand.closeAllConnections()
    await new Promise<void>((resolve) => stand.close(() => resolve()))
  }

  /* ---------- the apps: who may do what ------------------------------------------------------------- */

  const user = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, handle: name.toLowerCase(), displayName: name, createdAt: "2026-01-01T00:00:00.000Z", ...over })
  const seedCircle = async (db: CloudDb) => {
    await db.put("users", user("usr_owner", "Mara") as never)
    await db.put("users", user("usr_co", "Ines") as never)
    await db.put("users", user("usr_member", "Bo") as never)
    await db.put("users", user("usr_other", "Cass") as never)
    await db.put("users", user("usr_server", "Sol") as never)
    await db.put("users", { ...user(HOUSE_USER_ID, "Tuesday Writers"), house: true } as never)
    await db.put("siteRoles", { id: "usr_owner", userId: "usr_owner", role: "owner", grantedBy: null, grantedAt: "2026-01-01T00:00:00.000Z" } as never)
    await db.put("siteRoles", { id: "usr_co", userId: "usr_co", role: "admin", grantedBy: "usr_owner", grantedAt: "2026-01-01T00:00:00.000Z" } as never)
  }

  const RESOLVE = resolvesTo({ "languagetool.railway.internal": ["fd12::5"], "api.languagetool.org": ["93.184.216.34"], "s3.example.com": ["93.184.216.34"] })
  // Stand-ins for the apps that aren't built yet: just enough to try the framework's rules on.
  const built: Partial<Record<AppId, ServerApp>> = {
    email: emailApp,
    backups: { ready: true },
    kindle: { ready: true },
    dictionary: {
      ready: true,
      async test() {
        throw new AppProblem("Datamuse didn’t answer. Try again in a minute.")
      },
    },
    "email-notifications": { ready: true },
    languagetool: {
      ready: true,
      async prepare({ values }) {
        await checkOutboundAddress(String(values.server), { allowRailwayInternal: true, resolve: RESOLVE })
        return values
      },
      async test(context) {
        return `LanguageTool at ${String(context.config.server)} answered.`
      },
    },
  }
  let clock = Date.parse("2026-10-30T12:00:00Z")
  const deps = (db: CloudDb, over: Partial<AppsServiceDeps> = {}): AppsServiceDeps => ({
    db,
    keyHex: KEY,
    emailKeyHex: EMAIL_KEY,
    env: {},
    adminIds: [],
    now: () => clock,
    emailOf: async () => "mara@example.com",
    circleName: async () => "Tuesday Writers",
    hook: (id) => built[id] ?? { ready: false },
    ...over,
  })
  const OWNER = { userId: "usr_owner", role: "owner" as const }
  const CO = { userId: "usr_co", role: "admin" as const }
  const MEMBER = { userId: "usr_member", role: null }
  const ENV_EMAIL = { RESEND_API_KEY: "re_serverkey1234567890", EMAIL_FROM: "circle@example.org" }
  const okOf = <T extends { ok: boolean }>(result: T) => {
    assert.ok(result.ok, JSON.stringify(result))
    return result as Extract<T, { ok: true }>
  }
  const refusedWith = (result: { ok: boolean; status?: number; message?: string }, status: number, message: RegExp) => {
    assert.equal(result.ok, false, "expected a refusal")
    assert.equal(result.status, status, result.message)
    assert.match(result.message ?? "", message)
  }
  const stateOf = async (d: AppsServiceDeps, viewer: { userId: string; role: "owner" | "admin" | null }, id: AppId) => (await listApps(d, viewer)).apps.find((app) => app.id === id)!

  await test("every app is off until the owner turns it on, and only the owner sees settings", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    for (const viewer of [OWNER, CO, MEMBER]) {
      const reply = await listApps(d, viewer)
      assert.deepEqual(reply.apps.map((app) => app.id), APP_IDS)
      for (const app of reply.apps) {
        assert.equal(app.on, false, `${app.id} is off`)
        assert.equal(app.status, "off")
        assert.equal(app.mine === null ? false : app.mine.on, false)
      }
      assert.deepEqual(reply.apps.filter((app) => app.available).map((app) => app.id), ["email", "email-notifications", "backups", "kindle", "dictionary", "languagetool"], "the ones this test has built")
      assert.deepEqual(reply.apps.filter((app) => app.mine).map((app) => app.id), ["email-notifications", "weekly-recap", "push", "calendar", "rss", "kindle", "languagetool"])
    }
    assert.notEqual((await stateOf(d, OWNER, "backups")).config, null)
    for (const viewer of [CO, MEMBER]) assert.equal((await stateOf(d, viewer, "backups")).config, null, "a co-owner can't see settings either")
    assert.equal(await isAppOn(d, "dictionary"), false)
    assert.deepEqual(await appsInUse(d), [])
  })

  await test("an app that isn't built in this version can't be turned on, in plain words", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    refusedWith(await saveApp(deps(db), "usr_owner", "push", { enabled: true }), 409, /Phone and browser notifications isn’t ready in this version of Ascrivia yet/)
    refusedWith(await saveApp(deps(db), "usr_owner", "webhook", { config: { events: ["joined"] } }), 409, /isn’t ready/)
    assert.equal(await db.count("apps"), 0, "nothing was saved")
    refusedWith(await saveMine(deps(db), "usr_member", "push", { enabled: true }), 409, /hasn’t turned on/)
  })

  await test("the owner turns an app on and off, and a request has to say something and say it right", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    refusedWith(await saveApp(d, "usr_owner", "dictionary", {}), 400, /nothing to change/)
    refusedWith(await saveApp(d, "usr_owner", "dictionary", { enabled: "yes" }), 400, /on or off/)
    refusedWith(await saveApp(d, "usr_owner", "dictionary", { config: "x" }), 400, /set of fields/)
    const on = okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: true }))
    assert.equal(on.app.on, true)
    assert.equal(on.app.status, "ok")
    assert.equal((await stateOf(d, MEMBER, "dictionary")).on, true, "everyone sees it's on")
    assert.deepEqual(await appsInUse(d), [{ id: "dictionary", name: "Word lookup", sends: appDef("dictionary").sends, personal: false }])
    const off = okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: false }))
    assert.equal(off.app.on, false)
    assert.equal(off.app.status, "off")
    assert.deepEqual(await appsInUse(d), [])
  })

  await test("settings are checked, kept sealed, and never sent back; they can be saved before the app is on", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    const settings = { endpoint: "https://s3.example.com", region: "auto", bucket: "circle", accessKeyId: "AKIA1234", secretAccessKey: "very-secret-value-1a2b", passphrase: "correct horse battery staple", keep: 7 }
    // Turning on with something missing says what.
    refusedWith(await saveApp(d, "usr_owner", "backups", { enabled: true }), 400, /Fill in Storage address \(endpoint\), Region, Bucket, Key ID, Secret key, Backup passphrase before turning it on/)
    refusedWith(await saveApp(d, "usr_owner", "backups", { enabled: true, config: { ...settings, passphrase: "short" } }), 400, /at least 12 characters/)
    assert.equal(await db.count("apps"), 0, "a refusal saves nothing")
    // Saved for later: not on, but kept.
    const later = okOf(await saveApp(d, "usr_owner", "backups", { config: settings }))
    assert.equal(later.app.on, false)
    assert.deepEqual(later.app.config?.secretAccessKey, { set: true, ending: "1a2b" })
    assert.equal(later.app.config?.bucket, "circle")
    assert.doesNotMatch(JSON.stringify(later), /very-secret-value|correct horse/, "the answer never carries a secret")
    // What's in the database is sealed: none of it reads.
    const record = await db.get<AppRecord>("apps", "backups")
    assert.ok(record?.sealed?.startsWith("v1."))
    assert.doesNotMatch(JSON.stringify(record), /very-secret-value|correct horse|s3\.example\.com|AKIA1234/)
    assert.deepEqual(await appConfig(d, "backups"), settings)
    // The same record can't be opened as another app's, or without the key.
    await db.put("apps", { ...record!, id: "dictionary" } as AppRecord)
    assert.deepEqual(await loadAppConfig(d, "dictionary"), { kind: "unreadable" })
    assert.deepEqual(await loadAppConfig({ ...d, keyHex: deriveSecret("apps", "a different secret entirely, longer than 32 chars") }, "backups"), { kind: "unreadable" })
    await db.delete("apps", "dictionary")
    assert.equal((await stateOf(d, OWNER, "backups")).unreadable, false)
    // Edited later with the secrets left blank, they stay; changing one changes it.
    const edited = okOf(await saveApp(d, "usr_owner", "backups", { config: { bucket: "second", secretAccessKey: "", passphrase: "" } }))
    assert.equal(edited.app.config?.bucket, "second")
    assert.deepEqual((await appConfig(d, "backups"))?.secretAccessKey, "very-secret-value-1a2b")
    okOf(await saveApp(d, "usr_owner", "backups", { config: { secretAccessKey: "another-secret-value-9z8y" } }))
    assert.deepEqual(okOf(await saveApp(d, "usr_owner", "backups", { enabled: true })).app.config?.secretAccessKey, { set: true, ending: "9z8y" })
    // A secret this server can't open any more is said, not guessed.
    assert.equal((await stateOf(deps(db, { keyHex: deriveSecret("apps", "a different secret entirely, longer than 32 chars") }), OWNER, "backups")).unreadable, true)
  })

  await test("an app that needs another can't be turned on without it, and stops when it goes off", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    refusedWith(await saveApp(d, "usr_owner", "email-notifications", { enabled: true }), 409, /Turn on Email \(Resend\) first/)
    refusedWith(await saveApp(d, "usr_owner", "kindle", { enabled: true }), 409, /Turn on Email \(Resend\) first/)
    const withEmail = deps(db, { env: ENV_EMAIL })
    assert.equal((await saveApp(withEmail, "usr_owner", "email-notifications", { enabled: true })).ok, true)
    assert.equal(await isAppOn(withEmail, "email-notifications"), true)
    // Email goes away (the server's settings are removed): the app is turned on but can't work, and says so.
    const without = deps(db)
    assert.equal(await isAppOn(without, "email-notifications"), false)
    const stale = await stateOf(without, OWNER, "email-notifications")
    assert.equal(stale.on, false)
    assert.equal(stale.status, "error")
    assert.deepEqual(stale.missing, ["email"])
    assert.equal(stale.lastError, "Email (Resend) isn’t on, so Email me can’t work.")
    assert.equal((await stateOf(without, MEMBER, "email-notifications")).lastError, null, "the words are the owner's")
    assert.deepEqual(await appsInUse(without), [])
    assert.deepEqual(await usersWithAppOn(without, "email-notifications"), [])
  })

  /* ---------- Email moves in: the same checks, and the server's own settings still count ---------------- */

  await test("email is an app: saved with the same checks, sealed, shown only as its last four characters, and turned off by forgetting it", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    refusedWith(await saveApp(d, "usr_owner", "email", { enabled: true }), 400, /Paste your Resend API key and address first/)
    refusedWith(await saveApp(d, "usr_owner", "email", { config: { apiKey: "sk_live_notaresendkey", from: "circle@example.org" } }), 400, /start with re_/)
    refusedWith(await saveApp(d, "usr_owner", "email", { config: { apiKey: "re_dummykey1234567890", from: "me@gmail.com" } }), 400, /can't send from a gmail\.com address/)
    refusedWith(await saveApp(d, "usr_owner", "email", { config: { apiKey: "re_dummykey1234567890", from: "not an address" } }), 400, /doesn't look like an email address/)
    refusedWith(await saveApp(d, "usr_owner", "email", { config: { apiKey: "re_dummykey1234567890" } }), 400, /address the circle's email should come from/)
    assert.equal((await stateOf(d, OWNER, "email")).on, false)

    const saved = okOf(await saveApp(d, "usr_owner", "email", { config: { apiKey: "re_dummykey1234567890", from: "Our circle <circle@example.org>" } }))
    assert.equal(saved.app.on, true, "saving the key and address turns email on")
    assert.equal(saved.app.source, "app")
    assert.deepEqual(saved.app.config?.apiKey, { set: true, ending: "7890" })
    assert.equal(saved.app.config?.from, "Our circle <circle@example.org>")
    assert.doesNotMatch(JSON.stringify(saved), /re_dummykey/)
    assert.doesNotMatch(JSON.stringify(await db.get("accountSecrets", "email-config")), /re_dummykey|circle@example/, "sealed in the database")
    assert.equal((await stateOf(d, MEMBER, "email")).on, true)
    assert.equal((await stateOf(d, MEMBER, "email")).source, null)
    assert.deepEqual(await appsInUse(d), [{ id: "email", name: "Email (Resend)", sends: appDef("email").sends, personal: false }])

    // Turned off, it forgets the key.
    okOf(await saveApp(d, "usr_owner", "email", { enabled: false }))
    assert.equal(await db.get("accountSecrets", "email-config"), null)
    assert.equal((await stateOf(d, OWNER, "email")).on, false)
  })

  await test("the server's own email settings show as on, set on the server, and can't be turned off from the app", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db, { env: ENV_EMAIL })
    const email = await stateOf(d, OWNER, "email")
    assert.equal(email.on, true)
    assert.equal(email.source, "environment")
    assert.deepEqual(email.config?.apiKey, { set: true, ending: "7890" })
    assert.equal(email.config?.from, "circle@example.org")
    assert.equal((await stateOf(d, MEMBER, "email")).on, true)
    refusedWith(await saveApp(d, "usr_owner", "email", { enabled: false }), 409, /set on the server/)
    // The owner can put a key of their own over it, and taking that away goes back to the server's.
    const own = okOf(await saveApp(d, "usr_owner", "email", { config: { apiKey: "re_ownkey1234567890abcd", from: "own@example.org" } }))
    assert.equal(own.app.source, "app")
    assert.deepEqual(own.app.config?.apiKey, { set: true, ending: "abcd" })
    const back = okOf(await saveApp(d, "usr_owner", "email", { enabled: false }))
    assert.equal(back.app.on, true)
    assert.equal(back.app.source, "environment")
  })

  await test("the Test button on email says Resend's refusal in plain words, and marks an app that's on", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    refusedWith(await testApp(d, "usr_owner", "email"), 409, /Save its settings first/)
    okOf(await saveApp(d, "usr_owner", "email", { config: { apiKey: "re_dummykey1234567890", from: "circle@example.org" } }))
    const realFetch = globalThis.fetch
    const sent: { url: string; body: string; auth: string }[] = []
    let answer: { status: number; body: Record<string, unknown> } = { status: 401, body: { message: "API key is invalid" } }
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      sent.push({ url: String(url), body: String(init?.body), auth: String((init?.headers as Record<string, string>).Authorization) })
      return new Response(JSON.stringify(answer.body), { status: answer.status })
    }) as typeof fetch
    try {
      refusedWith(await testApp(d, "usr_owner", "email"), 400, /Resend didn't accept this API key\. It may have been deleted/)
      assert.equal(sent[0].url, "https://api.resend.com/emails")
      assert.equal(sent[0].auth, "Bearer re_dummykey1234567890")
      assert.deepEqual(JSON.parse(sent[0].body).to, ["mara@example.com"], "the test goes to the owner's own address")
      const marked = await stateOf(d, OWNER, "email")
      assert.equal(marked.status, "error")
      assert.match(marked.lastError ?? "", /Resend didn't accept this API key/)
      assert.equal((await stateOf(d, MEMBER, "email")).lastError, null)
      assert.equal((await stateOf(d, MEMBER, "email")).status, "error", "everyone can see it needs attention")
      answer = { status: 200, body: { id: "msg_1" } }
      const worked = okOf(await testApp(d, "usr_owner", "email"))
      assert.match(worked.message, /Test sent to mara@example\.com/)
      assert.equal((await stateOf(d, OWNER, "email")).status, "ok")
      assert.equal((await stateOf(d, OWNER, "email")).lastError, null)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  await test("the Test button is the owner's check of what's saved, and only for apps that have one", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    refusedWith(await testApp(d, "usr_owner", "rss"), 404, /nothing to test/)
    refusedWith(await testApp(d, "usr_owner", "webhook"), 409, /isn’t ready/)
    // A test that fails says why and marks an app that's on, not one that's off.
    refusedWith(await testApp(d, "usr_owner", "dictionary"), 400, /Datamuse didn’t answer/)
    assert.equal((await stateOf(d, OWNER, "dictionary")).status, "off")
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: true }))
    refusedWith(await testApp(d, "usr_owner", "dictionary"), 400, /Datamuse didn’t answer/)
    assert.equal((await stateOf(d, OWNER, "dictionary")).status, "error")
    assert.equal((await stateOf(d, OWNER, "dictionary")).lastError, "Datamuse didn’t answer. Try again in a minute.")
    // Turning it off and on again starts it clean.
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: false }))
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: true }))
    assert.equal((await stateOf(d, OWNER, "dictionary")).status, "ok")
    assert.equal((await stateOf(d, OWNER, "dictionary")).lastError, null)
  })

  await test("an address in an app's settings goes through the safe check when it's saved", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "http://example.com:8010" } }), 400, /Plain http:\/\/ only works for private Railway addresses/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://169.254.169.254/" } }), 400, /private network/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "http://db.railway.internal:5432" } }), 400, /circle’s own services/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "http://missing.railway.internal:8010" } }), 400, /couldn’t find that private Railway address/)
    assert.equal(await db.count("apps"), 0)
    const own = okOf(await saveApp(d, "usr_owner", "languagetool", { config: { server: "http://languagetool.railway.internal:8010" }, enabled: true }))
    assert.equal(own.app.on, true)
    assert.equal(own.app.config?.server, "http://languagetool.railway.internal:8010")
    assert.match(okOf(await testApp(d, "usr_owner", "languagetool")).message, /answered/)
    okOf(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://api.languagetool.org" } }))
  })

  /* ---------- a personal app is never on for a writer who didn't turn it on ----------------------------- */

  await test("a writer turns a personal app on for themselves, only once the owner has, and only for themselves", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db, { env: ENV_EMAIL })
    // The owner hasn't turned it on: nobody can.
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "bo@kindle.com" } }), 409, /hasn’t turned on Send to Kindle/)
    assert.deepEqual((okOf(await readMine(d, "usr_member", "kindle")).me), { on: false, available: false, values: {}, extra: null })
    okOf(await saveApp(d, "usr_owner", "kindle", { enabled: true }))
    // Making it available turns it on for nobody, the owner included.
    assert.deepEqual(await usersWithAppOn(d, "kindle"), [])
    assert.equal((await stateOf(d, OWNER, "kindle")).mine?.on, false)
    assert.equal((await stateOf(d, MEMBER, "kindle")).mine?.on, false)
    assert.equal((okOf(await readMine(d, "usr_member", "kindle"))).me.available, true)
    // Turning it on needs the address.
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: true }), 400, /Your Kindle email address is needed/)
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "bo" } }), 400, /email address/)
    const bo = okOf(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "Bo_123@Kindle.com" } }))
    assert.equal(bo.me.on, true)
    assert.equal(bo.me.values.address, "bo_123@kindle.com", "a writer sees their own address")
    assert.deepEqual(await usersWithAppOn(d, "kindle"), ["usr_member"])
    assert.equal((await stateOf(d, MEMBER, "kindle")).mine?.on, true)
    assert.equal((await stateOf(d, { userId: "usr_other", role: null }, "kindle")).mine?.on, false, "Cass didn't")
    assert.equal((okOf(await readMine(d, "usr_other", "kindle"))).me.on, false)
    assert.deepEqual((okOf(await readMine(d, "usr_other", "kindle"))).me.values, {})
    // A private setting is sealed in the database; the plain ones aren't.
    const record = await db.get<PreferenceRecord>("appPreferences", "kindle:usr_member")
    assert.ok(record?.sealed?.startsWith("v1."))
    assert.doesNotMatch(JSON.stringify(record), /kindle\.com|bo_123/)
    assert.equal((await personalPrefs(d, "kindle", "usr_member"))?.values.address, "bo_123@kindle.com")
    // Cass can't be switched on by anyone else: the only route is their own.
    okOf(await saveMine(d, "usr_member", "kindle", { enabled: false }))
    assert.deepEqual(await usersWithAppOn(d, "kindle"), [])
    assert.equal((okOf(await readMine(d, "usr_member", "kindle"))).me.values.address, "bo_123@kindle.com", "their address is kept for next time")
    // While the owner has it off it is off for everyone; their own choices wait.
    okOf(await saveMine(d, "usr_member", "kindle", { enabled: true }))
    okOf(await saveApp(d, "usr_owner", "kindle", { enabled: false }))
    assert.deepEqual(await usersWithAppOn(d, "kindle"), [])
    // A writer can always turn their own switch off, even then; turning it on waits for the owner.
    okOf(await saveMine(d, "usr_member", "kindle", { enabled: false }))
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: true }), 409, /hasn’t turned on/)
    assert.equal((await stateOf(d, MEMBER, "kindle")).mine?.on, false)
  })

  await test("only an app with a switch of its own has one, and a circle app is the owner's for everyone", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: true }))
    refusedWith(await readMine(d, "usr_member", "dictionary"), 404, /doesn’t have a switch of your own/)
    refusedWith(await saveMine(d, "usr_member", "backups", { enabled: true }), 404, /doesn’t have a switch/)
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: "yes" }), 400, /on or off/)
    refusedWith(await saveMine(d, "usr_member", "kindle", {}), 400, /nothing to change/)
    // Grammar and spelling is both: the owner picks the server, each writer turns it on.
    okOf(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://api.languagetool.org" }, enabled: true }))
    assert.equal((await stateOf(d, MEMBER, "languagetool")).on, true)
    assert.equal((await stateOf(d, MEMBER, "languagetool")).mine?.on, false, "on for the circle is not on for Bo")
    assert.deepEqual(await usersWithAppOn(d, "languagetool"), [])
    const language = okOf(await saveMine(d, "usr_member", "languagetool", { enabled: true, values: { language: "fr" } }))
    assert.equal(language.me.on, true)
    assert.equal(language.me.values.language, "fr")
    refusedWith(await saveMine(d, "usr_member", "languagetool", { values: { language: "klingon" } }), 400, /Pick one of the choices for Language/)
    assert.equal((okOf(await readMine(d, "usr_other", "languagetool"))).me.values.language, "auto", "the default until they choose")
    assert.deepEqual(await usersWithAppOn(d, "languagetool"), ["usr_member"])
  })

  await test("deleting an account takes its app settings with it", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    okOf(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://api.languagetool.org" }, enabled: true }))
    okOf(await saveMine(d, "usr_member", "languagetool", { enabled: true }))
    assert.equal(await db.count("appPreferences"), 1)
    const { deleteAccountData } = await import("../lib/community/removal")
    const { createForumKernel } = await import("../lib/community/forum-kernel")
    const kernel = createForumKernel({ db, getActorId: () => "usr_member", isServerOwner: () => false, notify: async () => {}, addActivity: async () => {} })
    await deleteAccountData(kernel, "usr_member")
    assert.equal(await db.count("appPreferences"), 0)
  })

  /* ---------- an app stops working: marked, and the owner told once a day -------------------------------- */

  await test("a failing app is marked in plain words and the owner is told, at most once a day for each app", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db, { adminIds: ["usr_server", "usr_ghost"] })
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: true }))
    clock = Date.parse("2026-10-30T12:00:00Z")
    assert.equal(await appFailed(d, "dictionary", "Datamuse didn’t answer."), true)
    const notes = (await db.getAll<Notification>("notifications")).sort((left, right) => left.userId.localeCompare(right.userId))
    assert.deepEqual(notes.map((note) => note.userId), ["usr_owner", "usr_server"], "the owner and the server's owners; not a co-owner, a member or an id with no account")
    for (const note of notes) {
      assert.equal(note.kind, "apps")
      assert.equal(note.actorId, HOUSE_USER_ID)
      assert.equal(note.targetId, "dictionary")
      assert.equal(note.link, "/settings?tab=apps&app=dictionary")
      assert.equal(note.label, "says Word lookup stopped working. Open it to see what went wrong.")
      assert.equal(note.read, false)
    }
    assert.deepEqual(await ownersOf(d), ["usr_owner", "usr_server"])
    assert.equal((await stateOf(d, OWNER, "dictionary")).lastError, "Datamuse didn’t answer.")
    assert.equal((await stateOf(d, OWNER, "dictionary")).status, "error")
    // Again within the day: still marked, but no second note. Another app gets its own.
    clock += 3_600_000
    assert.equal(await appFailed(d, "dictionary", "Datamuse still didn’t answer."), false)
    assert.equal(await db.count("notifications"), 2)
    assert.equal((await stateOf(d, OWNER, "dictionary")).lastError, "Datamuse still didn’t answer.")
    okOf(await saveApp(deps(db, { env: ENV_EMAIL }), "usr_owner", "kindle", { enabled: true }))
    assert.equal(await appFailed(d, "kindle", "Resend refused it."), true)
    assert.equal(await db.count("notifications"), 4)
    // A day later it tells again.
    clock += ALERT_GAP_MS
    assert.equal(await appFailed(d, "dictionary", "Datamuse is still down."), true)
    assert.equal(await db.count("notifications"), 6)
    clock = Date.parse("2026-10-30T12:00:00Z")
    await markApp(db, "dictionary", "ok", null, new Date(clock))
    assert.equal((await getApp(d, "dictionary")).lastRunAt, new Date(clock).toISOString())
    assert.equal((await getApp(d, "dictionary")).status, "ok")
  })

  /* ---------- the outbox ---------------------------------------------------------------------------- */

  const isoAt = (offsetSeconds: number, base = Date.parse("2026-10-30T12:00:00Z")) => new Date(base + offsetSeconds * 1000).toISOString()
  const note = (id: string, at: string, userId = "usr_member", kind = "share-granted"): Notification => ({ id, userId, kind: kind as never, actorId: "usr_owner", targetId: null, label: "shared Chapter 3 with you", read: false, createdAt: at })
  const keyOf = (event: OutboxEvent) => (event.stream === "notifications" ? event.notification.id : event.stream === "activity" ? event.activity.id : event.record.id)
  const recorder = (appId: AppId, over: { streams?: Deliverer["streams"]; fail?: (event: OutboxEvent) => unknown } = {}) => {
    const got: { id: string; key: string; config: unknown }[] = []
    const deliverer: Deliverer = {
      appId,
      streams: over.streams ?? ["notifications"],
      async deliver(event, context) {
        const failure = over.fail?.(event)
        if (failure) throw failure
        got.push({ id: keyOf(event), key: context.idempotencyKey, config: context.config })
        // It sent something.
        return true
      },
    }
    return { got, deliverer }
  }
  const outboxCircle = async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    clock = Date.parse("2026-10-30T12:00:00Z")
    return db
  }
  const turnOn = async (d: AppsServiceDeps, id: AppId, config?: Record<string, string>) => {
    await setApp(d, id, { enabled: true, config, userId: "usr_owner" })
    await startOutbox(d.db, id, new Date(clock))
  }

  await test("an app starts from the moment it's turned on, gets events in order once they have settled, and none twice", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    await db.put("notifications", note("ntf_before", isoAt(-600)))
    const { got, deliverer } = recorder("webhook")
    await turnOn(d, "webhook", { token: "t" })
    // Nothing yet: the past isn't sent, and nothing new has happened.
    clock += 10_000
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 0, skipped: 0, failed: 0 })
    await db.put("notifications", note("ntf_b", isoAt(3)))
    await db.put("notifications", note("ntf_a", isoAt(2)))
    await db.put("notifications", note("ntf_late", isoAt(9)))
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 2, skipped: 0, failed: 0 })
    assert.deepEqual(got.map((entry) => entry.id), ["ntf_a", "ntf_b"], "in the order they happened; the last one is too new to be sure of")
    assert.ok(SETTLE_MS >= 1000)
    clock += 20_000
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 1, skipped: 0, failed: 0 })
    assert.deepEqual(got.map((entry) => entry.id), ["ntf_a", "ntf_b", "ntf_late"])
    // Another turn, and a "restart" (new objects, same database): nothing comes again.
    assert.deepEqual(await runOutbox(deps(db), { deliverers: [deliverer] }), { delivered: 0, skipped: 0, failed: 0 })
    assert.equal(got.length, 3)
    // The deliverer gets the settings, opened, and a key for each event and app.
    assert.deepEqual(got[0].config, { token: "t" })
    assert.deepEqual(got.map((entry) => entry.key), ["webhook/notification:ntf_a", "webhook/notification:ntf_b", "webhook/notification:ntf_late"])
    // The app was working, and says when.
    assert.equal((await getApp(d, "webhook")).status, "ok")
    assert.equal((await getApp(d, "webhook")).lastRunAt, new Date(clock).toISOString())
  })

  await test("several events in the same millisecond are each delivered once", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    const { got, deliverer } = recorder("webhook")
    await turnOn(d, "webhook")
    const same = isoAt(2)
    for (const id of ["ntf_1", "ntf_2", "ntf_3"]) await db.put("notifications", note(id, same))
    clock += 20_000
    await runOutbox(d, { deliverers: [deliverer] })
    assert.deepEqual(got.map((entry) => entry.id).sort(), ["ntf_1", "ntf_2", "ntf_3"])
    // A fourth arrives with the same time after the first three were handed over.
    await db.put("notifications", note("ntf_4", same))
    await runOutbox(d, { deliverers: [deliverer] })
    await runOutbox(d, { deliverers: [deliverer] })
    assert.deepEqual(got.map((entry) => entry.id).sort(), ["ntf_1", "ntf_2", "ntf_3", "ntf_4"])
  })

  await test("a restart between a send and the app's place moving sends that one again, with the same key", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    const { got, deliverer } = recorder("webhook")
    await turnOn(d, "webhook")
    await db.put("notifications", note("ntf_1", isoAt(2)))
    await db.put("notifications", note("ntf_2", isoAt(3)))
    clock += 20_000
    // The database stops answering just as the first event's place is saved.
    let broken = true
    const flaky: CloudDb = {
      ...db,
      put: async (collection, value) => {
        if (broken && collection === "accountSecrets" && value.id.startsWith("app-outbox:")) {
          broken = false
          throw new Error("the database went away")
        }
        return db.put(collection, value)
      },
    }
    quiet()
    try {
      await runOutbox(deps(flaky), { deliverers: [deliverer] })
    } finally {
      loud()
    }
    assert.deepEqual(got.map((entry) => entry.id), ["ntf_1"], "sent, but its place wasn't saved")
    await runOutbox(d, { deliverers: [deliverer] })
    assert.deepEqual(got.map((entry) => entry.id), ["ntf_1", "ntf_1", "ntf_2"], "so it comes once more")
    assert.equal(got[0].key, got[1].key, "with the key that lets the other end ignore a repeat")
    await runOutbox(d, { deliverers: [deliverer] })
    assert.equal(got.length, 3)
  })

  await test("a failing app is marked, stays on that event and sends nothing after it, then catches up; the others aren't held up", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    let down = true
    const chat = recorder("webhook", { fail: () => (down ? new AppProblem("Discord didn’t accept the line (it said 404). The webhook may have been deleted.") : null) })
    const other = recorder("calendar")
    await turnOn(d, "webhook")
    await turnOn(d, "calendar")
    await db.put("notifications", note("ntf_1", isoAt(2)))
    await db.put("notifications", note("ntf_2", isoAt(3)))
    clock += 20_000
    quiet()
    try {
      const first = await runOutbox(d, { deliverers: [chat.deliverer, other.deliverer] })
      assert.deepEqual(first, { delivered: 2, skipped: 0, failed: 1 })
      assert.deepEqual(other.got.map((entry) => entry.id), ["ntf_1", "ntf_2"], "the other app got both")
      assert.equal(chat.got.length, 0)
      const marked = await stateOf(d, OWNER, "webhook")
      assert.equal(marked.status, "error")
      assert.equal(marked.lastError, "Discord didn’t accept the line (it said 404). The webhook may have been deleted.")
      assert.equal((await stateOf(d, OWNER, "calendar")).status, "ok")
      assert.equal(await db.count("notifications"), 2 + 1, "the owner was told once (the two seeded + one note)")
      const told = (await db.getAll<Notification>("notifications")).filter((entry) => entry.kind === "apps")
      assert.deepEqual(told.map((entry) => entry.userId), ["usr_owner"])
      // A minute later it's still down: tried again, still nothing after it, no second note.
      clock += 60_000
      assert.equal((await runOutbox(d, { deliverers: [chat.deliverer] })).failed, 1)
      assert.equal(await db.count("notifications"), 3)
      // Back up: it catches up in order and is working again.
      down = false
      clock += 60_000
      // It also gets the note the owner was sent about it: every notification goes past every app.
      assert.deepEqual(await runOutbox(d, { deliverers: [chat.deliverer] }), { delivered: 3, skipped: 0, failed: 0 })
      assert.deepEqual(chat.got.map((entry) => entry.id).filter((id) => !id.startsWith("ntf_apps_")), ["ntf_1", "ntf_2"])
      assert.equal(chat.got.length, 3)
      assert.equal((await stateOf(d, OWNER, "webhook")).status, "ok")
      assert.equal((await stateOf(d, OWNER, "webhook")).lastError, null)
    } finally {
      loud()
    }
  })

  await test("an unexpected error doesn't leak its text; the owner reads plain words", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    const chat = recorder("webhook", { fail: () => new Error("ECONNRESET at 10.1.2.3:5432 password=hunter2") })
    await turnOn(d, "webhook")
    await db.put("notifications", note("ntf_1", isoAt(2)))
    clock += 20_000
    quiet()
    try {
      await runOutbox(d, { deliverers: [chat.deliverer] })
    } finally {
      loud()
    }
    const marked = await stateOf(d, OWNER, "webhook")
    assert.equal(marked.lastError, "Chat (Discord, Slack, Telegram) couldn’t send something just now. Ascrivia will try again in a minute.")
    assert.doesNotMatch(JSON.stringify(await db.getAll("apps")), /hunter2|ECONNRESET/)
    assert.doesNotMatch(JSON.stringify(await db.getAll("notifications")), /hunter2|ECONNRESET/)
  })

  await test("an event that can never be sent is skipped, and one older than a day isn't sent at all", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    const chat = recorder("webhook", { fail: (event) => (keyOf(event) === "ntf_bad" ? new GiveUp() : null) })
    await turnOn(d, "webhook")
    // An app that was broken for days: its place is old.
    await db.put("accountSecrets", { id: "app-outbox:webhook", notifications: { at: isoAt(-3 * 86_400), seen: [] }, activity: { at: isoAt(-3 * 86_400), seen: [] }, updatedAt: isoAt(0) } as never)
    await db.put("notifications", note("ntf_old", isoAt(-2 * 86_400)))
    await db.put("notifications", note("ntf_bad", isoAt(-100)))
    await db.put("notifications", note("ntf_good", isoAt(-50)))
    clock += 20_000
    assert.deepEqual(await runOutbox(d, { deliverers: [chat.deliverer] }), { delivered: 1, skipped: 2, failed: 0 })
    assert.deepEqual(chat.got.map((entry) => entry.id), ["ntf_good"])
    assert.equal((await stateOf(d, OWNER, "webhook")).status, "ok", "giving up on one isn't the app breaking")
  })

  await test("a line that can't be sent because of something the owner can fix tells them once and moves on, and such a turn doesn't mark the app as working", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    const words = "Writers (Discord) says that web hook doesn’t exist any more (it said 404). It may have been deleted. Make a new one, and replace the address in Chat."
    const chat = recorder("webhook", { fail: (event) => (keyOf(event).startsWith("ntf_dead") ? new GiveUp(words, true) : null) })
    await turnOn(d, "webhook")
    await db.put("notifications", note("ntf_1", isoAt(2)))
    await db.put("notifications", note("ntf_dead", isoAt(3)))
    await db.put("notifications", note("ntf_2", isoAt(4)))
    clock += 20_000
    quiet()
    try {
      assert.deepEqual(await runOutbox(d, { deliverers: [chat.deliverer] }), { delivered: 2, skipped: 1, failed: 0 }, "the one after it was sent, not held back")
    } finally {
      loud()
    }
    assert.deepEqual(chat.got.map((entry) => entry.id), ["ntf_1", "ntf_2"])
    const marked = await stateOf(d, OWNER, "webhook")
    assert.equal(marked.status, "error", "it sent things this turn, and still needs attention")
    assert.equal(marked.lastError, words, "in the words the app gave")
    const told = () => db.getAll<Notification>("notifications").then((all) => all.filter((entry) => entry.kind === "apps"))
    assert.deepEqual((await told()).map((entry) => entry.userId), ["usr_owner"], "the owner was told")
    // It was given up on, not tried again; another like it tells no second note within the day, and the app stays marked.
    await db.put("notifications", note("ntf_dead2", isoAt(30)))
    clock += 60_000
    quiet()
    try {
      assert.deepEqual(await runOutbox(d, { deliverers: [chat.deliverer] }), { delivered: 1, skipped: 1, failed: 0 }, "the delivered one is the owner's own note about the app")
    } finally {
      loud()
    }
    assert.equal((await told()).length, 1, "told once a day")
    assert.equal((await stateOf(d, OWNER, "webhook")).status, "error")
    // A turn that sends and has nothing to give up on clears it.
    await db.put("notifications", note("ntf_3", isoAt(100)))
    clock += 60_000
    assert.deepEqual(await runOutbox(d, { deliverers: [chat.deliverer] }), { delivered: 1, skipped: 0, failed: 0 })
    assert.equal((await stateOf(d, OWNER, "webhook")).status, "ok")
  })

  await test("a turn that sent nothing doesn't clear 'needs attention', and a delivered count is only what was sent", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    await turnOn(d, "webhook")
    await appFailed(d, "webhook", "Discord didn’t answer.")
    let sends = 0
    // The chat has no use for most events: it says nothing for them, and true for the ones it posts.
    const picky: Deliverer = {
      appId: "webhook",
      streams: ["notifications"],
      async deliver(event) {
        if (keyOf(event) !== "ntf_real") return
        sends += 1
        return true
      },
    }
    await db.put("notifications", note("ntf_skip", isoAt(2)))
    clock += 20_000
    assert.deepEqual(await runOutbox(d, { deliverers: [picky] }), { delivered: 0, skipped: 0, failed: 0 }, "events it had no use for aren't counted")
    const still = await stateOf(d, OWNER, "webhook")
    assert.equal(still.status, "error", "nothing was sent, so nothing is fixed")
    assert.equal(still.lastError, "Discord didn’t answer.")
    await db.put("notifications", note("ntf_real", isoAt(30)))
    clock += 60_000
    assert.deepEqual(await runOutbox(d, { deliverers: [picky] }), { delivered: 1, skipped: 0, failed: 0 })
    assert.equal(sends, 1)
    assert.equal((await stateOf(d, OWNER, "webhook")).status, "ok", "a send is what clears it")
    assert.equal((await stateOf(d, OWNER, "webhook")).lastError, null)
  })

  await test("two turns never overlap: one that starts while another is going does nothing, and one that never finished doesn't block for ever", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    await turnOn(d, "webhook")
    await db.put("notifications", note("ntf_1", isoAt(2)))
    await db.put("notifications", note("ntf_2", isoAt(3)))
    clock += 20_000
    const sent: string[] = []
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let entered!: () => void
    const inside = new Promise<void>((resolve) => (entered = resolve))
    const slow: Deliverer = {
      appId: "webhook",
      streams: ["notifications"],
      async deliver(event) {
        sent.push(keyOf(event))
        entered()
        await held
        return true
      },
    }
    const first = runOutbox(d, { deliverers: [slow] })
    await inside
    // The scheduler gave up waiting after 55 seconds and a minute later asks again: the first is still going.
    const second = await runOutbox(d, { deliverers: [slow] })
    assert.deepEqual(second, { delivered: 0, skipped: 0, failed: 0, busy: 1 })
    assert.deepEqual(sent, ["ntf_1"], "nothing was handed over a second time")
    release()
    assert.deepEqual(await first, { delivered: 2, skipped: 0, failed: 0 })
    assert.deepEqual(sent, ["ntf_1", "ntf_2"], "each event once")
    assert.equal((await runOutbox(d, { deliverers: [slow] })).busy, undefined, "when the turn is over the next one runs")
    // It also lets go when the turn failed.
    const failing: Deliverer = { appId: "webhook", streams: ["notifications"], deliver: async () => { throw new Error("the database went away") } }
    await db.put("notifications", note("ntf_3", isoAt(40)))
    clock += 60_000
    quiet()
    try {
      assert.equal((await runOutbox(d, { deliverers: [failing] })).failed, 1)
    } finally {
      loud()
    }
    assert.equal((await runOutbox(d, { deliverers: [slow] })).busy, undefined)
    // A turn that has been "going" for ten minutes never finished (its process hung): the next one goes ahead.
    await db.put("notifications", note("ntf_4", isoAt(100)))
    clock += 60_000
    let hung = 0
    const stuck: Deliverer = { appId: "webhook", streams: ["notifications"], deliver: () => new Promise<boolean>(() => { hung += 1 }) }
    void runOutbox(d, { deliverers: [stuck], clock: () => 0 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(hung, 1)
    assert.equal((await runOutbox(d, { deliverers: [slow], clock: () => 5 * 60_000 })).busy, 1, "five minutes in, it may still be going")
    assert.equal((await runOutbox(d, { deliverers: [slow], clock: () => 11 * 60_000 })).busy, undefined, "eleven minutes in, it is not")
  })

  await test("a turn stops picking up new events after its time and leaves the rest for the next, and each app has a fair share of it", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    await turnOn(d, "webhook")
    await turnOn(d, "calendar")
    for (let index = 1; index <= 6; index += 1) await db.put("notifications", note(`ntf_${index}`, isoAt(index)))
    clock += 30_000
    assert.ok(TURN_BUDGET_MS > 0 && TURN_BUDGET_MS < 55_000, "inside the scheduler's 55 seconds")
    // Each delivery takes ten seconds of the (made up) time the turn is measured by.
    let spent = 0
    const slow = (appId: AppId) => {
      const got: string[] = []
      const deliverer: Deliverer = {
        appId,
        streams: ["notifications"],
        async deliver(event) {
          got.push(keyOf(event))
          spent += 10_000
          return true
        },
      }
      return { got, deliverer }
    }
    const one = slow("webhook")
    const two = slow("calendar")
    const turn = () => runOutbox(d, { deliverers: [one.deliverer, two.deliverer], budgetMs: 40_000, clock: () => spent })
    // 40 seconds between two apps: twenty each, so two events each, though the first has more waiting than it could do alone.
    assert.deepEqual(await turn(), { delivered: 4, skipped: 0, failed: 0 })
    assert.deepEqual(one.got, ["ntf_1", "ntf_2"])
    assert.deepEqual(two.got, ["ntf_1", "ntf_2"], "the second app wasn't starved by the first")
    // The rest are picked up from where each left off.
    assert.deepEqual(await turn(), { delivered: 4, skipped: 0, failed: 0 })
    assert.deepEqual(await turn(), { delivered: 4, skipped: 0, failed: 0 })
    assert.deepEqual(one.got, ["ntf_1", "ntf_2", "ntf_3", "ntf_4", "ntf_5", "ntf_6"], "in order, each once")
    assert.deepEqual(two.got, one.got)
    assert.equal((await stateOf(d, OWNER, "webhook")).status, "ok")
  })

  await test("an app's place never moves back, and isn't made again for an app that was turned off meanwhile", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    await turnOn(d, "webhook")
    for (let index = 1; index <= 3; index += 1) await db.put("notifications", note(`ntf_${index}`, isoAt(index)))
    clock += 20_000
    const placeOf = async () => (await db.get<{ id: string; notifications: { at: string; seen: string[] } }>("accountSecrets", "app-outbox:webhook"))!.notifications
    const seenAt: string[] = []
    const deliverer: Deliverer = {
      appId: "webhook",
      streams: ["notifications"],
      async deliver(event) {
        seenAt.push((await placeOf()).at)
        // While the first is being sent, another turn (one that was slow to finish) has moved the place on to the last.
        if (keyOf(event) === "ntf_1") await db.put("accountSecrets", { id: "app-outbox:webhook", notifications: { at: isoAt(3), seen: ["ntf_3"] }, activity: { at: isoAt(0), seen: [] }, records: {}, updatedAt: isoAt(0) } as never)
        return true
      },
    }
    await runOutbox(d, { deliverers: [deliverer] })
    assert.deepEqual(seenAt, [isoAt(0), isoAt(3), isoAt(3)], "after the first event's place was saved, it was still the one further on")
    assert.equal((await placeOf()).at, isoAt(3))
    // Turned off while a turn is sending: its place is gone, and the turn doesn't make it again.
    await db.put("notifications", note("ntf_4", isoAt(50)))
    await db.put("notifications", note("ntf_5", isoAt(51)))
    clock += 60_000
    const turnedOff: Deliverer = {
      appId: "webhook",
      streams: ["notifications"],
      async deliver() {
        await setApp(d, "webhook", { enabled: false, userId: "usr_owner" })
        await stopOutbox(db, "webhook")
        return true
      },
    }
    await runOutbox(d, { deliverers: [turnedOff] })
    assert.equal(await db.get("accountSecrets", "app-outbox:webhook"), null)
  })

  await test("activity events have a place of their own, for an app that asks for them", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    const both = recorder("webhook", { streams: ["notifications", "activity"] })
    const notesOnly = recorder("calendar")
    await turnOn(d, "webhook")
    await turnOn(d, "calendar")
    await db.put("activity", { id: "act_1", actorId: "usr_member", kind: "joined", cheers: [], createdAt: isoAt(2) } as never)
    await db.put("notifications", note("ntf_1", isoAt(3)))
    clock += 20_000
    await runOutbox(d, { deliverers: [both.deliverer, notesOnly.deliverer] })
    assert.deepEqual(both.got.map((entry) => entry.key), ["webhook/notification:ntf_1", "webhook/activity:act_1"])
    assert.deepEqual(notesOnly.got.map((entry) => entry.id), ["ntf_1"])
    await runOutbox(d, { deliverers: [both.deliverer] })
    assert.equal(both.got.length, 2)
  })

  await test("an app that's off gets nothing and keeps no place, and turning it back on never sends the past", async () => {
    const db = await outboxCircle()
    const d = deps(db)
    const chat = recorder("webhook")
    await turnOn(d, "webhook")
    await db.put("notifications", note("ntf_1", isoAt(2)))
    clock += 20_000
    await runOutbox(d, { deliverers: [chat.deliverer] })
    await setApp(d, "webhook", { enabled: false, userId: "usr_owner" })
    await stopOutbox(db, "webhook")
    await db.put("notifications", note("ntf_2", isoAt(30)))
    clock += 60_000
    await runOutbox(d, { deliverers: [chat.deliverer] })
    assert.deepEqual(chat.got.map((entry) => entry.id), ["ntf_1"])
    assert.equal(await db.get("accountSecrets", "app-outbox:webhook"), null)
    // Back on: from now.
    await turnOn(d, "webhook")
    await db.put("notifications", note("ntf_3", isoAt(100)))
    clock += 60_000
    await runOutbox(d, { deliverers: [chat.deliverer] })
    assert.deepEqual(chat.got.map((entry) => entry.id), ["ntf_1", "ntf_3"], "ntf_2 happened while it was off")
    // On with no place kept (turned on before the outbox existed) starts from then, not from the beginning.
    await db.delete("accountSecrets", "app-outbox:webhook")
    await runOutbox(d, { deliverers: [chat.deliverer] })
    assert.equal(chat.got.length, 2)
    assert.ok(await db.get("accountSecrets", "app-outbox:webhook"))
  })

  await test("the owner turning on an app that delivers starts its outbox at that moment", async () => {
    const db = await outboxCircle()
    const delivering: ServerApp = { ready: true, async deliver() {} }
    const d = deps(db, { hook: (id) => (id === "webhook" ? delivering : (built[id] ?? { ready: false })) })
    await db.put("notifications", note("ntf_before", isoAt(-60)))
    okOf(await saveApp(d, "usr_owner", "webhook", { config: { events: ["joined"] }, enabled: true }))
    const cursor = (await db.get("accountSecrets", "app-outbox:webhook")) as { notifications: { at: string } } | null
    assert.equal(cursor?.notifications.at, new Date(clock).toISOString())
    okOf(await saveApp(d, "usr_owner", "webhook", { enabled: false }))
    assert.equal(await db.get("accountSecrets", "app-outbox:webhook"), null)
    // An app with no deliverer keeps no place.
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: true }))
    assert.equal(await db.get("accountSecrets", "app-outbox:dictionary"), null)
  })

  await test("apps plug into the outbox with registerDeliverer, and the server's map registers any app that has a deliver", async () => {
    clearDeliverers()
    assert.deepEqual(deliverers(), [])
    const deliver = async () => {}
    registerDeliverer("push", deliver)
    registerDeliverer("webhook", deliver, { streams: ["notifications", "activity"] })
    registerDeliverer("push", deliver, { streams: ["activity"] })
    assert.deepEqual(deliverers().map((entry) => [entry.appId, entry.streams]), [["push", ["activity"]], ["webhook", ["notifications", "activity"]]], "again replaces; notifications by default")
    clearDeliverers()
  })

  /* ---------- scheduled work -------------------------------------------------------------------------- */

  await test("an app's scheduled run happens only while it's on, marks it working, and a failure marks it and tells the owner", async () => {
    const db = await outboxCircle()
    let runs = 0
    let breaks = false
    const scheduled: ServerApp = {
      ready: true,
      async run(context) {
        runs += 1
        if (breaks) throw new AppProblem("The storage said the bucket doesn’t exist.")
        return { backedUp: 1, config: Object.keys(context.config).length }
      },
    }
    const d = deps(db, { hook: (id) => (id === "backups" ? scheduled : (built[id] ?? { ready: false })) })
    assert.deepEqual(await runAppTask(d, "backups"), { skipped: "not on" })
    assert.deepEqual(await runAppTask(d, "dictionary"), { skipped: "nothing to run" })
    assert.equal(runs, 0)
    await setApp(d, "backups", { enabled: true, config: { bucket: "b" }, userId: "usr_owner" })
    assert.deepEqual(await runAppTask(d, "backups"), { backedUp: 1, config: 1 })
    assert.equal((await getApp(d, "backups")).lastRunAt, new Date(clock).toISOString())
    breaks = true
    quiet()
    try {
      assert.deepEqual(await runAppTask(d, "backups"), { failed: 1 })
    } finally {
      loud()
    }
    assert.equal((await getApp(d, "backups")).status, "error")
    assert.equal((await getApp(d, "backups")).lastError, "The storage said the bucket doesn’t exist.")
    assert.equal((await db.getAll<Notification>("notifications")).filter((entry) => entry.kind === "apps").length, 1)
  })

  await test("a scheduled run that did nothing doesn't clear 'needs attention', and a run never starts beside the same app's run that is still going", async () => {
    const db = await outboxCircle()
    let result: Record<string, unknown> = { sent: 0 }
    let runs = 0
    let hold: Promise<void> | null = null
    let entered: (() => void) | null = null
    let breaks = false
    const scheduled: ServerApp = {
      ready: true,
      async run() {
        runs += 1
        entered?.()
        if (hold) await hold
        if (breaks) throw new AppProblem("The storage said the bucket doesn’t exist.")
        return result
      },
    }
    const d = deps(db, { hook: (id) => (id === "backups" ? scheduled : (built[id] ?? { ready: false })) })
    await setApp(d, "backups", { enabled: true, config: { bucket: "b" }, userId: "usr_owner" })
    await appFailed(d, "backups", "The storage said the bucket doesn’t exist.")
    // Nothing was due, or it was already going: nothing was done, so nothing is fixed.
    assert.deepEqual(await runAppTask(d, "backups"), { sent: 0 })
    result = { skipped: "already running" }
    assert.deepEqual(await runAppTask(d, "backups"), result)
    assert.equal((await getApp(d, "backups")).status, "error")
    assert.equal((await getApp(d, "backups")).lastRunAt, null)
    // It did its work: the app is working again.
    result = { backedUp: 1, bytes: 120, removed: 0 }
    assert.deepEqual(await runAppTask(d, "backups"), result)
    assert.equal((await getApp(d, "backups")).status, "ok")
    assert.equal((await getApp(d, "backups")).lastError, null)
    assert.equal((await getApp(d, "backups")).lastRunAt, new Date(clock).toISOString())
    // A second run that starts while the first is going does nothing.
    runs = 0
    let release!: () => void
    hold = new Promise<void>((resolve) => (release = resolve))
    const inside = new Promise<void>((resolve) => (entered = resolve))
    const first = runAppTask(d, "backups")
    await inside
    assert.deepEqual(await runAppTask(d, "backups"), { skipped: "already running" })
    assert.equal(runs, 1)
    release()
    assert.deepEqual(await first, result)
    // Another app's run isn't held up by it, and when it's over the next one goes ahead, even after a failure.
    hold = null
    entered = null
    breaks = true
    quiet()
    try {
      assert.deepEqual(await runAppTask(d, "backups"), { failed: 1 })
      assert.deepEqual(await runAppTask(d, "backups"), { failed: 1 })
    } finally {
      loud()
    }
    assert.equal(runs, 3)
  })

  const secret = "an-example-server-signing-secret-for-the-tests"
  await test("the scheduler calls /api/apps/tick every minute for the outbox and at each app's time, signed so nobody else can", async () => {
    const seen: { url: string; header: string }[] = []
    const stub = createServer((request, response) => {
      seen.push({ url: request.url ?? "", header: String(request.headers[CRON_HEADER] ?? "") })
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ delivered: 0, skipped: 0, failed: 0 }))
    })
    await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve))
    const tickPort = (stub.address() as AddressInfo).port
    try {
      const outbox = outboxTask(tickPort, secret)
      assert.equal(outbox.cron, "* * * * *")
      assert.equal(cronMatches(outbox.cron, new Date("2026-10-30T12:34:00Z")), true)
      await outbox.run()
      assert.equal(seen[0].url, "/api/apps/tick")
      // Signed for the task and the minute it was made in, so a signature that gets out stops working within minutes.
      const signed = await readSigned(secret, SIGNING_LABELS.cron, seen[0].header)
      assert.match(signed ?? "", new RegExp(`^${OUTBOX_TASK}:\\d+$`))
      assert.equal(tickTask(signed, Date.now()), OUTBOX_TASK)
      assert.equal(tickTask(signed, Date.now() + 10 * 60_000), null, "ten minutes later it is refused")
      assert.equal(await readSigned("another secret", SIGNING_LABELS.cron, seen[0].header), null)
      assert.notEqual(tickTask(signed, Date.now()), MAINTENANCE_TASK, "a signature for one task isn't another's")

      const tasks = appTasks(tickPort, secret)
      assert.deepEqual(tasks.map((task) => task.name), ["app:email-notifications", "app:weekly-recap", "app:backups"])
      assert.deepEqual(tasks.map((task) => task.cron), [appDef("email-notifications").schedule!.cron, appDef("weekly-recap").schedule!.cron, appDef("backups").schedule!.cron])
      await tasks[2].run()
      assert.equal(tickTask(await readSigned(secret, SIGNING_LABELS.cron, seen[1].header), Date.now()), `${APP_TASK_PREFIX}backups`)
      // The other ticks (housekeeping, hosting) keep the plain name their routes check for.
      await maintenanceTask(tickPort, secret).run()
      assert.equal(await readSigned(secret, SIGNING_LABELS.cron, seen[2].header), MAINTENANCE_TASK)
      assert.equal(cronMatches(tasks[2].cron, new Date("2026-10-30T03:30:00Z")), true, "the nightly backup runs at 03:30 UTC")
      assert.equal(cronMatches(tasks[2].cron, new Date("2026-10-30T04:30:00Z")), false)
    } finally {
      await new Promise<void>((resolve) => stub.close(() => resolve()))
    }
  })

  await test("a call to the apps tick is good for the minute it was signed in and two either side, for the task it names", async () => {
    const now = Date.parse("2026-10-30T12:34:56Z")
    const minute = Math.floor(now / 60_000)
    assert.equal(tickTask(`${OUTBOX_TASK}:${minute}`, now), OUTBOX_TASK)
    assert.equal(tickTask(`${APP_TASK_PREFIX}backups:${minute}`, now), "app:backups", "a task name has a colon of its own")
    for (const off of [-2, -1, 0, 1, 2]) assert.equal(tickTask(`${OUTBOX_TASK}:${minute + off}`, now), OUTBOX_TASK, `${off} minutes`)
    for (const off of [-3, 3, -60, 1440, 100_000]) assert.equal(tickTask(`${OUTBOX_TASK}:${minute + off}`, now), null, `${off} minutes`)
    // What isn't a task and a minute.
    for (const bad of [null, "", OUTBOX_TASK, `${OUTBOX_TASK}:`, `:${minute}`, `${OUTBOX_TASK}:${minute}x`, `${OUTBOX_TASK}:-${minute}`, `${OUTBOX_TASK}:${minute}.5`, `${OUTBOX_TASK}:0x${minute.toString(16)}`, `${OUTBOX_TASK}: ${minute}`]) {
      assert.equal(tickTask(bad, now), null, String(bad))
    }
    // The old signature, a fixed word that never expires, is no longer accepted.
    assert.equal(tickTask(OUTBOX_TASK, now), null)
    // And the signature itself still has to be the server's own.
    const header = await signValue(secret, SIGNING_LABELS.cron, `${OUTBOX_TASK}:${minute}`)
    assert.equal(tickTask(await readSigned(secret, SIGNING_LABELS.cron, header), now), OUTBOX_TASK)
    assert.equal(tickTask(await readSigned("another secret", SIGNING_LABELS.cron, header), now), null)
    assert.equal(tickTask(await readSigned(secret, SIGNING_LABELS.cron, header), now + 5 * 60_000), null, "a stale one, even with the right signature")
  })

  /* ---------- the routes ask the right question ---------------------------------------------------------- */

  await test("the routes: only the owner changes or tests an app, any member reads, the tick is signed, and nothing reads a secret back", () => {
    const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
    const save = read("app/api/apps/[id]/route.ts")
    const tryIt = read("app/api/apps/[id]/test/route.ts")
    const mine = read("app/api/apps/[id]/me/route.ts")
    const list = read("app/api/apps/route.ts")
    const tick = read("app/api/apps/tick/route.ts")
    const inUse = read("app/api/apps/in-use/route.ts")
    for (const source of [save, tryIt]) assert.match(source, /requireCapability\(request, "owners"\)/, "owner only, not co-owners")
    for (const source of [save, tryIt]) assert.doesNotMatch(source, /requireCapability\(request, "manage"\)/)
    for (const source of [mine, list]) assert.match(source, /requireMember\(request\)/)
    assert.doesNotMatch(mine, /requireCapability/)
    assert.match(tick, /readSigned\(serverSigningSecret\(\), SIGNING_LABELS\.cron/)
    assert.match(tick, /Not found/)
    assert.doesNotMatch(inUse, /listApps|config/, "the public list is names and what they send, never a setting")
    for (const source of [save, tryIt, mine, list, inUse]) assert.match(source, /notReady\(\)/, "answers 503 while the server is starting")
    // The settings page asks for nothing but the apps routes, and Email's page keeps using the email routes it always did.
    assert.match(read("components/settings/apps/email-panel.tsx"), /useEmailState/)
    assert.doesNotMatch(read("lib/apps/views.ts"), /secretAccessKey|passphrase|apiKey/)
  })

  await test("the access check's list of Settings sections knows about Apps", async () => {
    const { SECTIONS, canSeeSection, sectionById } = await import("../components/settings/sections")
    assert.equal(sectionById("email"), null, "Email is an app now")
    assert.ok(sectionById("apps"))
    assert.equal(sectionById("apps")?.group, "circle")
    assert.equal(sectionById("apps")?.audience, "everyone")
    assert.equal(canSeeSection(sectionById("apps")!, null), true)
    const ids = SECTIONS.map((section) => section.id)
    assert.ok(ids.indexOf("apps") === ids.indexOf("usage") + 1, "Apps comes after Usage")
  })

  /* ---------- review fixes: a passphrase's ending, an unknown timezone, a writer's way out ---------- */

  await test("a backup passphrase shows only that it's saved: no ending in the list, the reply to a save, or the form's words", async () => {
    assert.equal(appDef("backups").configFields.find((field) => field.key === "passphrase")?.hint, false)
    assert.equal(appDef("backups").configFields.find((field) => field.key === "secretAccessKey")?.hint, undefined, "other secrets keep theirs")
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    const config = { endpoint: "https://s3.example.com", region: "auto", bucket: "circle", accessKeyId: "AKIA1234", secretAccessKey: "very-secret-value-1a2b", passphrase: "correct horse battery staple" }
    const saved = okOf(await saveApp(d, "usr_owner", "backups", { config, enabled: true }))
    assert.deepEqual(saved.app.config?.passphrase, { set: true, ending: null }, "the reply to the save")
    assert.deepEqual(saved.app.config?.secretAccessKey, { set: true, ending: "1a2b" })
    const listed = await stateOf(d, OWNER, "backups")
    assert.deepEqual(listed.config?.passphrase, { set: true, ending: null }, "the owner's list")
    assert.doesNotMatch(JSON.stringify([saved, await listApps(d, OWNER), await listApps(d, MEMBER)]), /staple|correct horse/)
    // A save that changes something else leaves it saved, and shows the same.
    assert.deepEqual(okOf(await saveApp(d, "usr_owner", "backups", { config: { keep: 7 } })).app.config?.passphrase, { set: true, ending: null })
    assert.equal((await appConfig(d, "backups"))?.passphrase, "correct horse battery staple", "and it is still the one saved")
    // The form says "Saved." with no ending when there is none.
    const parts = readFileSync(new URL("../components/settings/apps/parts.tsx", import.meta.url), "utf8")
    assert.match(parts, /Saved\$\{secret\.ending \? `, ending \$\{secret\.ending\}` : ""\}\./)
  })

  await test("a timezone the server doesn't know is saved as none, so it never blocks a writer's own switch", async () => {
    const fields = appDef("email-notifications").personalFields
    for (const zone of ["Mars/Olympus", "Not_A_Zone", "Etc/NoSuchPlace"]) {
      const checked = checkFields(fields, { mode: "daily", timezone: zone }, { timezone: "Europe/London" })
      assert.ok(checked.ok && !("timezone" in checked.values) && checked.values.mode === "daily", zone)
    }
    assert.deepEqual(checkFields(fields, { mode: "daily", timezone: "Europe/London" }), { ok: true, values: { mode: "daily", timezone: "Europe/London", kinds: appDef("email-notifications").personalFields[1].default } })
    // End to end: a browser that reports a zone this server hasn't heard of still turns the app on, and off.
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db, { env: ENV_EMAIL })
    okOf(await saveApp(d, "usr_owner", "email-notifications", { enabled: true }))
    okOf(await saveMine(d, "usr_member", "email-notifications", { enabled: true, values: { mode: "daily", timezone: "Mars/Olympus" } }))
    const on = await personalPrefs(d, "email-notifications", "usr_member")
    assert.equal(on?.enabled, true)
    assert.equal(on?.timezone, null, "none, which counts as UTC")
    assert.equal(on?.values.mode, "daily")
    okOf(await saveMine(d, "usr_member", "email-notifications", { enabled: false, values: { timezone: "Mars/Olympus" } }))
    assert.equal((await personalPrefs(d, "email-notifications", "usr_member"))?.enabled, false)
    // A known zone is still kept.
    okOf(await saveMine(d, "usr_member", "email-notifications", { enabled: true, values: { mode: "daily", timezone: "Europe/London" } }))
    assert.equal((await personalPrefs(d, "email-notifications", "usr_member"))?.timezone, "Europe/London")
  })

  await test("a writer can always turn their own switch off, even while the owner has the app off, and can't turn it on", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db, { env: ENV_EMAIL })
    okOf(await saveApp(d, "usr_owner", "kindle", { enabled: true }))
    okOf(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "bo@kindle.com" } }))
    okOf(await saveMine(d, "usr_other", "kindle", { enabled: true, values: { address: "cass@kindle.com" } }))
    okOf(await saveApp(d, "usr_owner", "kindle", { enabled: false }))
    assert.deepEqual(await usersWithAppOn(d, "kindle"), [])
    // On, or any other change, waits for the owner.
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: true }), 409, /hasn’t turned on Send to Kindle/)
    refusedWith(await saveMine(d, "usr_member", "kindle", { values: { address: "new@kindle.com" } }), 409, /hasn’t turned on Send to Kindle/)
    assert.equal((await personalPrefs(d, "kindle", "usr_member"))?.enabled, true, "their choice is waiting, as it was")
    // Off always works, and nothing else sent with it is kept.
    const off = okOf(await saveMine(d, "usr_member", "kindle", { enabled: false, values: { address: "other@kindle.com" } }))
    assert.equal(off.me.on, false)
    assert.equal(off.me.available, false)
    const prefs = await personalPrefs(d, "kindle", "usr_member")
    assert.equal(prefs?.enabled, false)
    assert.equal(prefs?.values.address, "bo@kindle.com", "the address they had, not the one sent while it was off")
    okOf(await saveMine(d, "usr_member", "kindle", { enabled: false }))
    // A writer who never touched it, and an app whose code isn't in this version, can be turned off too.
    okOf(await saveMine(d, "usr_server", "kindle", { enabled: false }))
    okOf(await saveMine(d, "usr_member", "push", { enabled: false }))
    // A request that isn't a plain yes or no is still refused.
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: "no" }), 400, /on or off/)
    // When the owner turns it back on, the switch they turned off is still off; the one they left stays theirs.
    okOf(await saveApp(d, "usr_owner", "kindle", { enabled: true }))
    assert.deepEqual(await usersWithAppOn(d, "kindle"), ["usr_other"])
    assert.equal((await stateOf(d, MEMBER, "kindle")).mine?.on, false)
  })

  /* ---------- against a real Postgres, when there is one ---------- */

  if (process.env.APPS_TEST_DB === "postgres") {
    await test("the outbox, an app's status and writers' switches run against a real Postgres as they do in memory", async () => {
      const { openTestDatabase, testPrefix } = await import("./test-database")
      const { createPostgresDb } = await import("../lib/cloud/postgres-db")
      const sql = openTestDatabase()
      const db = createPostgresDb(sql, { collectionPrefix: testPrefix() })
      try {
        await seedCircle(db)
        clock = Date.parse("2026-10-30T12:00:00Z")
        const d = deps(db, { env: ENV_EMAIL })
        const chat = recorder("webhook", { streams: ["notifications", "activity"] })
        await turnOn(d, "webhook", { token: "t" })
        await db.put("notifications", note("ntf_before", isoAt(-60)))
        await db.put("notifications", note("ntf_b", isoAt(3)))
        await db.put("notifications", note("ntf_a", isoAt(2)))
        await db.put("notifications", note("ntf_t1", isoAt(4)))
        await db.put("notifications", note("ntf_t2", isoAt(4)))
        await db.put("activity", { id: "act_1", actorId: "usr_member", kind: "joined", cheers: [], createdAt: isoAt(2) } as never)
        clock += 20_000
        assert.deepEqual(await runOutbox(d, { deliverers: [chat.deliverer] }), { delivered: 5, skipped: 0, failed: 0 })
        const ids = chat.got.map((entry) => entry.id)
        assert.deepEqual(ids.slice(0, 2), ["ntf_a", "ntf_b"], "in the order they happened")
        assert.deepEqual(ids.slice(2, 4).sort(), ["ntf_t1", "ntf_t2"], "two at the same moment are both delivered")
        assert.equal(ids[4], "act_1", "activity has its own place, read after the notifications")
        const again = await runOutbox(d, { deliverers: [chat.deliverer] })
        assert.deepEqual(again, { delivered: 0, skipped: 0, failed: 0 }, "the place was kept")
        // An app's status, on a record that didn't exist yet, and a switch the writer turned on.
        await markApp(db, "email", "error", "Resend refused it.")
        assert.equal((await getApp(d, "email")).lastError, "Resend refused it.")
        okOf(await saveApp(d, "usr_owner", "kindle", { enabled: true }))
        okOf(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "bo@kindle.com" } }))
        assert.deepEqual(await usersWithAppOn(d, "kindle"), ["usr_member"])
        assert.equal((await personalPrefs(d, "kindle", "usr_member"))?.values.address, "bo@kindle.com")
        assert.equal((await db.find<PreferenceRecord>("appPreferences", { userId: "usr_member" })).length, 1)
      } finally {
        await db.clearAll().catch(() => {})
        await sql.end()
      }
    })
  }

  Object.assign(console, spoken)
  const failed = results.filter((result) => result.error)
  for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
