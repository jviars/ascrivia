// Checks the notification apps without a web server, Docker or the internet: Email me (as it happens and the daily
// digest at each writer's own morning, the kinds they chose, the signed one-click stop link and the unsubscribe
// headers, the same Resend idempotency key for a repeat), the Sunday recap (only on a writer's own Sunday morning,
// once), phone and browser notifications (the circle's sealed keys, devices, the locked request that goes out, a
// gone device removed), Chat (the exact request for Discord, Slack, Telegram and a plain web hook, what the owner may
// save, a chat that refuses not holding up the rest or posting twice), the outbox streams that Chat reads, the
// "Ascrivia was updated" note and the CHANGELOG section it leads to. Every send goes through an injected stand-in for
// the internet, so lib/server/outbound.ts keeps refusing localhost. Run with `npm run test:notifications`.

import assert from "node:assert/strict"
import { createECDH, randomBytes } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { parseChangelog, sectionFor, shortened, firstSentence } from "../lib/changelog"
import { NOTIFICATION_CHOICES, appDef } from "../lib/apps/registry"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { HOUSE_USER_ID } from "../lib/community/groups"
import { LUCY_KINDS, notificationHref, notificationLine } from "../lib/community/notification-text"
import type { ActivityEvent, Challenge, GroupEvent, Notification, NotificationKind, PublishedWork, SprintRecord, Thread, User } from "../lib/community/types"
import { GiveUp, runOutbox, startOutbox, type Deliverer, type DeliverContext, type OutboxEvent } from "../lib/server/app-outbox"
import { AppProblem, getApp, personalPrefs, savePersonalPrefs, setApp, usersWithAppOn, type AppsDeps } from "../lib/server/apps"
import chatApp, { chatEventFor, chatsOf, deliverChat, describeChat, prepareChats, testChats } from "../lib/server/apps/webhook"
import emailNotificationsApp, { CHOICE_KINDS, deliverNotification, sendDigests, wantedKinds } from "../lib/server/apps/email-notifications"
import pushApp, { deliverPush, vapidSubject } from "../lib/server/apps/push"
import recapApp, { sendRecaps } from "../lib/server/apps/weekly-recap"
import { chatRequest, chatResult, escapeDiscord, isBotToken, isChatId, isDiscordHook, isSlackHook, sentence, testRequest, utcTime, type Chat, type ChatEvent } from "../lib/server/chat-messages"
import { readStopToken, stopEmails, stopLink, stopPage, stopToken, unsubscribeHeaders } from "../lib/server/email-stop"
import { isMorning, isSundayMorning, localTime } from "../lib/server/local-time"
import type { SendResult } from "../lib/server/mailer"
import { absolute, circleBase, pacedSender, renderEmail, resendSender, type MailSender, type OutgoingMail } from "../lib/server/notify-email"
import type { OutboundResponse, ResolvedAddress, Resolver, sendPinned } from "../lib/server/outbound"
import { addDevice, deviceIdOf, ensureVapid, isPushServiceAddress, listDevices, MAX_DEVICES, publicKey, pushToUser, readSubscription, removeDevice, VAPID_ID } from "../lib/server/push-service"
import { sealJson } from "../lib/server/crypto"
import { deriveSecret } from "../lib/server/stack"
import { compareVersions, noteVersion, updateNotification, VERSION_ID } from "../lib/server/version-note"
import { buildRecap, listOf, recapLines } from "../lib/server/week-recap"
import { readSigned, SIGNING_LABELS, signValue } from "../lib/signing"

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
const BASE = "https://circle.example.org"
const ENV = { APP_URL: BASE, RESEND_API_KEY: "re_serverkey1234567890", EMAIL_FROM: "circle@example.org" }
const CHAPTER_TEXT = "THE-SECRET-CHAPTER-TEXT-NOBODY-SHOULD-SEE"

const iso = (text: string) => new Date(text).toISOString()

async function main() {
  const spoken = { error: console.error, warn: console.warn, log: console.log }
  const quiet = () => Object.assign(console, { error: () => {}, warn: () => {}, log: () => {} })
  const loud = () => Object.assign(console, spoken)

  let clock = Date.parse("2026-10-30T12:05:00Z")
  const person = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, handle: name.toLowerCase(), displayName: name, createdAt: "2026-01-01T00:00:00.000Z", ...over }) as unknown as User
  const seed = async (db: CloudDb) => {
    for (const [id, name] of [["usr_owner", "Mara"], ["usr_bo", "Bo"], ["usr_cass", "Cass"], ["usr_dee", "Dee"], ["usr_eli", "Eli"]]) await db.put("users", person(id, name))
    await db.put("users", person(HOUSE_USER_ID, "Tuesday Writers", { house: true }))
    await db.put("siteRoles", { id: "usr_owner", userId: "usr_owner", role: "owner", grantedBy: null, grantedAt: "2026-01-01T00:00:00.000Z" } as never)
  }
  const deps = (db: CloudDb, over: Partial<AppsDeps> = {}): AppsDeps => ({
    db,
    keyHex: KEY,
    emailKeyHex: EMAIL_KEY,
    env: ENV,
    adminIds: [],
    now: () => clock,
    emailOf: async (userId) => `${userId}@example.com`,
    circleName: async () => "Tuesday Writers",
    ...over,
  })
  const context = (d: AppsDeps, appId: "email-notifications" | "weekly-recap" | "push" | "webhook", config: Record<string, string | string[]> = {}, key = "key") => ({ ...d, appId, config, idempotencyKey: key }) as DeliverContext
  const note = (id: string, userId: string, kind: NotificationKind, label: string, at: string, over: Partial<Notification> = {}): Notification => ({ id, userId, kind, actorId: "usr_owner", targetId: "tgt_1", label, read: false, createdAt: at, ...over })
  const event = (notification: Notification): OutboxEvent => ({ stream: "notifications", key: `notification:${notification.id}`, at: notification.createdAt, notification })

  // A stand-in for Resend: remembers each email, and, like Resend, takes a repeat of the same key as already sent.
  const resend = (over: { fail?: (mail: OutgoingMail) => SendResult | null } = {}) => {
    const sent: { mail: OutgoingMail; key: string | undefined }[] = []
    const attempts: (string | undefined)[] = []
    const seen = new Set<string>()
    const sender: MailSender = async (mail, { idempotencyKey }) => {
      attempts.push(idempotencyKey)
      const failure = over.fail?.(mail)
      if (failure) return failure
      if (idempotencyKey && seen.has(idempotencyKey)) return { sent: true, id: "repeat" }
      if (idempotencyKey) seen.add(idempotencyKey)
      sent.push({ mail, key: idempotencyKey })
      return { sent: true, id: `em_${sent.length}` }
    }
    return { sent, attempts, sender }
  }

  const turnOnEmailMe = async (d: AppsDeps) => {
    await setApp(d, "email-notifications", { enabled: true, userId: "usr_owner" })
    await startOutbox(d.db, "email-notifications", new Date(clock))
  }
  const chooses = (d: AppsDeps, userId: string, values: Record<string, string | string[]>) => savePersonalPrefs(d, "email-notifications", userId, { enabled: true, values })

  /* ---------- a writer's own time ------------------------------------------------------------------ */

  await test("a writer's morning and Sunday morning are worked out in their own timezone, across daylight saving", () => {
    // 12:05 UTC on Friday 30 October 2026. London left summer time on the 25th; New York leaves it on 1 November.
    const at = new Date("2026-10-30T12:05:00Z")
    assert.deepEqual(localTime(at, "Europe/London"), { date: "2026-10-30", hour: 12, weekday: 5, zone: "Europe/London" })
    assert.equal(localTime(at, "America/New_York").hour, 8, "UTC-4 until the clocks go back")
    assert.equal(localTime(at, "Asia/Tokyo").hour, 21)
    assert.equal(localTime(at, "Asia/Kolkata").hour, 17, "half-hour zones")
    assert.equal(localTime(at, "Pacific/Auckland").date, "2026-10-31", "already tomorrow")
    assert.equal(localTime(at, "Pacific/Honolulu").hour, 2)
    // After the clocks go back in New York (1 November, 02:00), the same UTC hour is an hour earlier locally.
    assert.equal(localTime(new Date("2026-11-02T12:05:00Z"), "America/New_York").hour, 7)
    // A zone nobody knows, or none, is UTC. Midnight is hour 0, not 24.
    assert.equal(localTime(at, "Mars/Olympus").zone, "UTC")
    assert.equal(localTime(at, null).hour, 12)
    assert.equal(localTime(new Date("2026-10-30T00:30:00Z"), "UTC").hour, 0)
    // Who is in their morning (8 to 12) at that moment.
    const morning = (zone: string) => isMorning(localTime(at, zone))
    assert.deepEqual(["America/New_York", "Europe/London", "Asia/Tokyo", "Asia/Kolkata", "Pacific/Honolulu", "Europe/Paris"].filter(morning), ["America/New_York"])
    assert.equal(isMorning(localTime(new Date("2026-10-30T11:59:00Z"), "UTC")), true)
    assert.equal(isMorning(localTime(new Date("2026-10-30T12:00:00Z"), "UTC")), false)
    assert.equal(isMorning(localTime(new Date("2026-10-30T07:59:00Z"), "UTC")), false)
    // Sunday morning is a different instant for each zone: 1 November 2026 is a Sunday.
    assert.equal(isSundayMorning(localTime(new Date("2026-11-01T09:10:00Z"), "Europe/London")), true)
    assert.equal(isSundayMorning(localTime(new Date("2026-10-31T19:30:00Z"), "Pacific/Auckland")), true, "Sunday 08:30 there, still Saturday in London")
    assert.equal(isSundayMorning(localTime(new Date("2026-10-31T19:30:00Z"), "Europe/London")), false)
    assert.equal(isSundayMorning(localTime(new Date("2026-11-01T09:10:00Z"), "Pacific/Auckland")), false, "Monday evening there")
    assert.equal(isSundayMorning(localTime(new Date("2026-11-01T18:10:00Z"), "Pacific/Honolulu")), true)
    assert.equal(isSundayMorning(localTime(new Date("2026-11-01T14:00:00Z"), "Europe/London")), false, "Sunday, but afternoon")
  })

  /* ---------- what a notification says ------------------------------------------------------------- */

  await test("a notification is one line and a link, the same wherever it is shown", () => {
    const shared = note("n1", "usr_bo", "share-granted", "shared “The Long Road” with you", iso("2026-10-30T10:00:00Z"), { targetId: "shr_1" })
    assert.equal(notificationLine("Mara", shared), "Mara shared “The Long Road” with you")
    assert.equal(notificationHref(shared, "mara"), "/read/shr_1")
    assert.equal(notificationHref({ kind: "mention", targetId: "thr_1", link: undefined }, "mara"), "/groups/circle/t/thr_1")
    assert.equal(notificationHref({ kind: "updated", targetId: "0.5.0", link: "/settings?tab=about" }, "x"), "/settings?tab=about")
    assert.equal(notificationHref({ kind: "cheer", targetId: null }, "x"), "/home")
    assert.equal(notificationHref({ kind: "submission-follow-up", targetId: null }, "x"), "/submissions")
    assert.ok(LUCY_KINDS.has("updated") && LUCY_KINDS.has("new-chapter") && !LUCY_KINDS.has("cheer"))
    // Every choice on a writer's page covers kinds, and every kind is in one choice at most.
    assert.deepEqual(Object.keys(CHOICE_KINDS).sort(), NOTIFICATION_CHOICES.map((choice) => choice.value).sort())
    const all = Object.values(CHOICE_KINDS).flat()
    assert.equal(new Set(all).size, all.length)
    for (const kind of ["cheer", "content-removed", "event-starting", "role-changed", "hosting", "apps", "updated"] as NotificationKind[]) assert.ok(!all.includes(kind), `${kind} is never emailed`)
    assert.deepEqual([...wantedKinds({})].sort(), [...all].sort(), "everything until they've chosen")
    assert.deepEqual([...wantedKinds({ kinds: ["shares"] })], ["share-granted", "critique-swap"])
    assert.equal(wantedKinds({ kinds: [] }).size, 0, "none ticked is a choice")
  })

  /* ---------- the layout of an email ---------------------------------------------------------------- */

  await test("an email has the circle's name, text and HTML, the stop link, and escapes whatever people wrote", () => {
    const { text, html } = renderEmail({
      circle: "Tuesday <Writers>",
      greeting: "Hi Bo,",
      sections: [{ title: "Today", items: [{ text: "Mara shared <script>alert(1)</script> with you", href: `${BASE}/read/shr_1` }] }],
      reason: "You get this because you turned on Email me.",
      stopHref: `${BASE}/api/apps/email-notifications/stop?t=abc`,
      stopLabel: "Stop these emails",
      settingsHref: `${BASE}/settings?tab=apps`,
    })
    assert.match(text, /Hi Bo,/)
    assert.match(text, /Stop these emails: https:\/\/circle\.example\.org\/api\/apps\/email-notifications\/stop\?t=abc/)
    assert.match(html, /Tuesday &lt;Writers&gt;/)
    assert.doesNotMatch(html, /<script>/)
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
    assert.match(html, /<a href="https:\/\/circle\.example\.org\/read\/shr_1"/)
    assert.equal(circleBase({ APP_URL: "https://a.example.org/" }), "https://a.example.org")
    assert.equal(circleBase({ RAILWAY_PUBLIC_DOMAIN: "x.up.railway.app" }), "https://x.up.railway.app")
    assert.equal(circleBase({}), "")
    assert.equal(absolute(BASE, "/home"), `${BASE}/home`)
    assert.equal(absolute(BASE, "https://other.example.com/x"), "https://other.example.com/x")
  })

  await test("Resend gets the idempotency key, a too-many-at-once answer is tried again once, and sends keep a gap", async () => {
    const calls: { headers: Record<string, string>; body: Record<string, unknown> }[] = []
    let answers = [429, 200]
    const fetcher = (async (_url: string, init: RequestInit) => {
      calls.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) })
      const status = answers.shift() ?? 200
      return new Response(JSON.stringify(status === 200 ? { id: "em_1" } : { message: "Too many requests" }), { status })
    }) as unknown as typeof fetch
    const pauses: number[] = []
    const sender = resendSender({ fetch: fetcher, pause: async (ms) => void pauses.push(ms) })
    const mail: OutgoingMail = { to: "bo@example.com", subject: "Hi", text: "t", html: "<p>t</p>", fromName: "Tuesday Writers", headers: { "List-Unsubscribe": "<https://x>" } }
    const config = { apiKey: "re_serverkey1234567890", from: "circle@example.org" }
    const sent = await sender(mail, { config, idempotencyKey: "email-notifications/notification:n1" })
    assert.deepEqual(sent, { sent: true, id: "em_1" })
    assert.equal(calls.length, 2, "tried again once")
    assert.deepEqual(pauses, [1100])
    assert.equal(calls[0].headers["Idempotency-Key"], "email-notifications/notification:n1")
    assert.equal(calls[1].headers["Idempotency-Key"], "email-notifications/notification:n1", "the same key on the second try")
    assert.equal(calls[0].headers.Authorization, "Bearer re_serverkey1234567890")
    assert.equal(calls[0].body.from, `"Tuesday Writers" <circle@example.org>`)
    assert.deepEqual(calls[0].body.to, ["bo@example.com"])
    assert.deepEqual(calls[0].body.headers, { "List-Unsubscribe": "<https://x>" })
    assert.equal(calls[0].body.html, "<p>t</p>")
    // A daily limit is not "too many at once": it is said, not retried.
    answers = [429]
    const limited = await resendSender({ fetch: (async () => new Response(JSON.stringify({ message: "You have reached your daily email sending quota" }), { status: 429 })) as unknown as typeof fetch, pause: async () => {} })(mail, { config })
    assert.equal(limited.sent, false)
    assert.match(limited.reason ?? "", /daily sending limit/)
    // A rejected key is said in the owner's words.
    const rejected = await resendSender({ fetch: (async () => new Response(JSON.stringify({ message: "API key is invalid" }), { status: 401 })) as unknown as typeof fetch })(mail, { config })
    assert.equal(rejected.status, 401)
    assert.match(rejected.reason ?? "", /didn't accept this API key/)
    // Spaced out: three sends started together leave at least the gap between them.
    let now = 1_000
    const waited: number[] = []
    const spaced = pacedSender(async () => ({ sent: true }), { gapMs: 500, now: () => now, pause: async (ms) => void (waited.push(ms), (now += ms)) })
    await Promise.all([spaced(mail, { config }), spaced(mail, { config }), spaced(mail, { config })])
    assert.equal(waited.length, 2, "the first needs no wait")
    assert.ok(waited.every((ms) => ms >= 499 && ms <= 500))
  })

  /* ---------- the stop link ------------------------------------------------------------------------ */

  await test("the stop link is signed for one writer and one app, and stopping it turns off that writer only", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    await turnOnEmailMe(d)
    await chooses(d, "usr_bo", { mode: "instant", kinds: ["shares"], timezone: "Europe/London" })
    await chooses(d, "usr_cass", { mode: "daily" })
    const token = await stopToken(KEY, "email-notifications", "usr_bo")
    assert.deepEqual(await readStopToken(KEY, "email-notifications", token), { userId: "usr_bo" })
    // Not made by this server, made for the other app, cut short, changed, or not a token at all.
    assert.equal(await readStopToken(deriveSecret("apps", "another-secret-another-secret-another-secret"), "email-notifications", token), null)
    assert.equal(await readStopToken(KEY, "weekly-recap", token), null, "a token for one app doesn't stop the other")
    assert.equal(await readStopToken(KEY, "email-notifications", token.slice(0, -2)), null)
    const [body, signature] = token.split(".")
    assert.equal(await readStopToken(KEY, "email-notifications", `${Buffer.from("email-notifications:usr_cass").toString("base64url")}.${signature}`), null, "another writer's name with this signature")
    assert.equal(await readStopToken(KEY, "email-notifications", `${body}.`), null)
    assert.equal(await readStopToken(KEY, "email-notifications", undefined), null)
    // Made with the label for something else, it isn't a stop token.
    assert.equal(await readStopToken(KEY, "email-notifications", await signValue(KEY, SIGNING_LABELS.cron, "email-notifications:usr_bo")), null)
    assert.equal(await readSigned(KEY, SIGNING_LABELS.stopEmails, token), "email-notifications:usr_bo")
    // The link, and the headers a mail app's Unsubscribe button uses.
    const link = await stopLink(`${BASE}/`, KEY, "email-notifications", "usr_bo")
    assert.equal(link, `${BASE}/api/apps/email-notifications/stop?t=${encodeURIComponent(token)}`)
    assert.deepEqual(unsubscribeHeaders(link), { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" })
    // Stopping: a wrong token changes nothing; the right one turns it off for Bo, keeps what they chose, and is safe twice.
    assert.deepEqual(await stopEmails(d, KEY, "email-notifications", "nonsense"), { ok: false })
    assert.equal((await personalPrefs(d, "email-notifications", "usr_bo"))?.enabled, true)
    assert.deepEqual(await stopEmails(d, KEY, "email-notifications", token), { ok: true })
    assert.deepEqual(await stopEmails(d, KEY, "email-notifications", token), { ok: true })
    const after = await personalPrefs(d, "email-notifications", "usr_bo")
    assert.equal(after?.enabled, false)
    assert.deepEqual(after?.values.kinds, ["shares"], "what they chose is kept for if they turn it back on")
    assert.equal((await personalPrefs(d, "email-notifications", "usr_cass"))?.enabled, true, "nobody else")
    assert.deepEqual(await usersWithAppOn(d, "email-notifications"), ["usr_cass"])
    // The page: asking never says it's done, and says whose circle.
    const ask = stopPage("email-notifications", "ask", { circle: "Tuesday <Writers>", token: "a b", settingsHref: "/settings" })
    assert.match(ask, /Stop emails from Tuesday &lt;Writers&gt;\?/)
    assert.match(ask, /<form method="post" action="\/api\/apps\/email-notifications\/stop\?t=a%20b">/)
    assert.doesNotMatch(stopPage("email-notifications", "done", { circle: "x", settingsHref: "/settings" }), /<form/)
    assert.match(stopPage("weekly-recap", "done", { circle: "x", settingsHref: "/settings" }), /won’t get the Sunday recap any more/)
    assert.match(stopPage("weekly-recap", "invalid", { circle: "x", settingsHref: "/settings" }), /doesn’t work/)
  })

  /* ---------- Email me, as it happens --------------------------------------------------------------- */

  await test("Email me sends to a writer who turned it on, for the kinds they chose, with the stop link and headers, and never chapter text", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    await turnOnEmailMe(d)
    await chooses(d, "usr_dee", { mode: "instant", kinds: ["shares", "replies"], timezone: "Europe/London" })
    const fake = resend()
    const shared = note("n_share", "usr_dee", "share-granted", "shared “The Long Road” with you", iso("2026-10-30T12:00:00Z"), { targetId: "shr_1" })
    assert.equal(await deliverNotification(event(shared), context(d, "email-notifications", {}, "email-notifications/notification:n_share"), fake.sender), true, "it says it sent something")
    assert.equal(fake.sent.length, 1)
    const { mail, key } = fake.sent[0]
    assert.equal(key, "email-notifications/notification:n_share")
    assert.equal(mail.to, "usr_dee@example.com")
    assert.equal(mail.subject, "Mara shared “The Long Road” with you")
    assert.equal(mail.fromName, "Tuesday Writers")
    assert.match(mail.text, /Hi Dee,/)
    assert.match(mail.text, /Mara shared “The Long Road” with you\n  https:\/\/circle\.example\.org\/read\/shr_1/)
    assert.match(mail.html, /Tuesday Writers/)
    const stop = await stopLink(BASE, KEY, "email-notifications", "usr_dee")
    assert.ok(mail.text.includes(stop) && mail.html.includes(stop.replace(/&/g, "&amp;")), "the stop link is in both")
    assert.equal(mail.headers?.["List-Unsubscribe"], `<${stop}>`)
    assert.equal(mail.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click")
    // Nothing for: a kind they didn't choose, one nobody can choose, a writer who never turned it on, one who turned it off, the circle's own account.
    assert.equal(await deliverNotification(event(note("n_chap", "usr_dee", "new-chapter", "published a new chapter of “X”", iso("2026-10-30T12:01:00Z"))), context(d, "email-notifications"), fake.sender), undefined, "and says nothing when it sent nothing")
    await deliverNotification(event(note("n_cheer", "usr_dee", "cheer", "cheered for you", iso("2026-10-30T12:01:00Z"))), context(d, "email-notifications"), fake.sender)
    await deliverNotification(event(note("n_eli", "usr_eli", "share-granted", "shared “Y” with you", iso("2026-10-30T12:01:00Z"))), context(d, "email-notifications"), fake.sender)
    await chooses(d, "usr_cass", { mode: "instant" })
    await stopEmails(d, KEY, "email-notifications", await stopToken(KEY, "email-notifications", "usr_cass"))
    await deliverNotification(event(note("n_cass", "usr_cass", "share-granted", "shared “Z” with you", iso("2026-10-30T12:01:00Z"))), context(d, "email-notifications"), fake.sender)
    await deliverNotification({ stream: "activity", key: "activity:a1", at: iso("2026-10-30T12:01:00Z"), activity: { id: "a1", actorId: "usr_bo", kind: "joined", cheers: [], createdAt: iso("2026-10-30T12:01:00Z") } as ActivityEvent }, context(d, "email-notifications"), fake.sender)
    assert.equal(fake.sent.length, 1, "none of those sent anything")
    // Everything a writer is emailed is a notification's own line: the chapter text of a book in the database never reaches an email.
    await db.put("published", { id: "wrk_1", ownerId: "usr_owner", title: "The Long Road", chapters: [{ id: "c1", title: "One", html: `<p>${CHAPTER_TEXT}</p>`, wordCount: 6, kind: "chapter" }] } as never)
    assert.doesNotMatch(JSON.stringify(fake.sent), new RegExp(CHAPTER_TEXT))
  })

  await test("Email me needs the circle's address for its links, and says so to the owner", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db, { env: { ...ENV, APP_URL: "" } })
    await turnOnEmailMe(d)
    await chooses(d, "usr_dee", { mode: "instant" })
    const fake = resend()
    await assert.rejects(deliverNotification(event(note("n1", "usr_dee", "share-granted", "shared “A” with you", iso("2026-10-30T12:00:00Z"))), context(d, "email-notifications"), fake.sender), (error: unknown) => error instanceof AppProblem && /APP_URL/.test(error.message))
    assert.equal(fake.sent.length, 0)
  })

  await test("through the outbox, an email is tried again when Resend fails and sent once, with the same key every time", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    clock = Date.parse("2026-10-30T12:05:00Z")
    await turnOnEmailMe(d)
    await chooses(d, "usr_dee", { mode: "instant", timezone: "Europe/London" })
    let failing = true
    const fake = resend({ fail: () => (failing ? { sent: false, status: 503, reason: "Resend is having trouble right now. Try again in a few minutes." } : null) })
    const deliverer: Deliverer = { appId: "email-notifications", streams: ["notifications"], deliver: (e, c) => deliverNotification(e, c, fake.sender) }
    await db.put("notifications", note("n_a", "usr_dee", "share-granted", "shared “A” with you", iso("2026-10-30T12:05:03Z")))
    clock += 20_000
    quiet()
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 0, skipped: 0, failed: 1 })
    loud()
    const broken = await getApp(d, "email-notifications")
    assert.equal(broken.status, "error")
    assert.match(broken.lastError ?? "", /Resend is having trouble/)
    failing = false
    clock += 60_000
    // Two events: the email, and the note the owner got about the app having stopped (which is nobody's to be emailed, so isn't counted).
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 1, skipped: 0, failed: 0 })
    assert.equal((await getApp(d, "email-notifications")).status, "ok", "working again")
    // A restart that lost the place after the send: the event comes again with the same key, and Resend, like the stand-in, sends it once.
    await startOutbox(db, "email-notifications", new Date(Date.parse("2026-10-30T12:05:00Z")))
    clock += 60_000
    await runOutbox(d, { deliverers: [deliverer] })
    assert.equal(fake.sent.length, 1)
    assert.equal(new Set(fake.attempts).size, 1, "every attempt used one key")
    assert.equal(fake.attempts[0], "email-notifications/notification:n_a")
    // An address Resend turns down for good doesn't hold up the one behind it.
    const refusing = resend({ fail: (mail) => (mail.to === "usr_dee@example.com" ? { sent: false, status: 422, reason: "Resend refused it (422: invalid to)." } : null) })
    await db.put("notifications", note("n_b", "usr_dee", "share-granted", "shared “B” with you", iso("2026-10-30T12:09:00Z")))
    clock += 120_000
    const skipping: Deliverer = { appId: "email-notifications", streams: ["notifications"], deliver: (e, c) => deliverNotification(e, c, refusing.sender) }
    assert.deepEqual(await runOutbox(d, { deliverers: [skipping] }), { delivered: 0, skipped: 1, failed: 0 })
  })

  /* ---------- Email me, the daily digest ------------------------------------------------------------ */

  await test("the digest goes to each writer in their own morning, once a day, with only what's unread and wanted", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    clock = Date.parse("2026-10-30T09:00:00Z")
    await turnOnEmailMe(d)
    // Bo: New York. Cass: Tokyo. Dee: London, as it happens. Eli: no timezone, so UTC.
    await chooses(d, "usr_bo", { mode: "daily", kinds: ["shares", "replies"], timezone: "America/New_York" })
    await chooses(d, "usr_cass", { mode: "daily", timezone: "Asia/Tokyo" })
    await chooses(d, "usr_dee", { mode: "instant", timezone: "Europe/London" })
    await chooses(d, "usr_eli", { mode: "daily" })
    const fake = resend()
    const queue = async (id: string, userId: string, kind: NotificationKind, label: string, at: string, over: Partial<Notification> = {}) => {
      const made = note(id, userId, kind, label, at, over)
      await db.put("notifications", made)
      assert.equal(await deliverNotification(event(made), context(d, "email-notifications", {}, `email-notifications/notification:${id}`), fake.sender), undefined, "put in the digest, not sent")
      return made
    }
    await queue("n1", "usr_bo", "share-granted", "shared “The Long Road” with you", iso("2026-10-30T09:30:00Z"), { targetId: "shr_1" })
    await queue("n2", "usr_bo", "mention", "mentioned you in “Best pens?”", iso("2026-10-30T10:30:00Z"), { targetId: "thr_1" })
    await queue("n3", "usr_bo", "new-chapter", "published a new chapter of “X”", iso("2026-10-30T10:31:00Z"))
    await queue("n4", "usr_bo", "reader-comment", "commented on “Draft”", iso("2026-10-30T10:32:00Z"), { read: true })
    await queue("n5", "usr_cass", "co-writer-granted", "asked you to write “Y” together", iso("2026-10-30T10:33:00Z"))
    await queue("n6", "usr_eli", "submission-follow-up", "reminds you: follow up with an agent", iso("2026-10-30T10:34:00Z"))
    assert.equal(fake.sent.length, 0, "a digest writer is not emailed as it happens")
    assert.equal((await db.find("accountSecrets", { kind: "digest-item", userId: "usr_bo" })).length, 3, "n3 isn't a kind Bo chose, so it was never queued: n1, n2 and the read n4")
    clock = Date.parse("2026-10-30T12:05:00Z")
    // 12:05 UTC: 08:05 in New York. Nobody else's morning (London is 12:05, Tokyo 21:05, UTC 12:05).
    assert.deepEqual(await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), { sent: 1 })
    assert.equal(fake.sent.length, 1)
    const bo = fake.sent[0].mail
    assert.equal(bo.to, "usr_bo@example.com")
    assert.equal(bo.subject, "2 things are waiting for you in Tuesday Writers")
    assert.match(bo.text, /Mara shared “The Long Road” with you/)
    assert.match(bo.text, /Mara mentioned you in “Best pens\?”/)
    assert.doesNotMatch(bo.text, /Draft/, "read in the app already")
    assert.doesNotMatch(bo.text, /new chapter/, "not a kind Bo asked for")
    assert.equal(fake.sent[0].key, "email-notifications/digest:usr_bo:2026-10-30")
    assert.match(bo.headers?.["List-Unsubscribe"] ?? "", /\/api\/apps\/email-notifications\/stop\?t=/)
    assert.equal((await db.find("accountSecrets", { kind: "digest-item", userId: "usr_bo" })).length, 0, "the queue is emptied")
    // The same morning again: nothing, even with something new queued.
    await queue("n7", "usr_bo", "share-granted", "shared “Later” with you", iso("2026-10-30T12:10:00Z"))
    clock = Date.parse("2026-10-30T13:05:00Z")
    assert.deepEqual(await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), { sent: 0 }, "New York's 09:05 is the same morning, and today's is sent")
    // 23:10 UTC: Cass's morning in Tokyo (08:10 on the 31st), not Bo's.
    clock = Date.parse("2026-10-30T23:10:00Z")
    assert.deepEqual(await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), { sent: 1 })
    assert.equal(fake.sent[1].mail.to, "usr_cass@example.com")
    assert.equal(fake.sent[1].mail.subject, "1 thing is waiting for you in Tuesday Writers")
    assert.equal(fake.sent[1].key, "email-notifications/digest:usr_cass:2026-10-31")
    // The next morning in New York, the one thing Bo missed yesterday goes out; and Eli (UTC) gets theirs at 08:00 UTC.
    clock = Date.parse("2026-10-31T08:20:00Z")
    assert.deepEqual(await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), { sent: 1 })
    assert.equal(fake.sent[2].mail.to, "usr_eli@example.com")
    clock = Date.parse("2026-10-31T12:20:00Z")
    assert.deepEqual(await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), { sent: 1 })
    assert.equal(fake.sent[3].mail.to, "usr_bo@example.com")
    assert.match(fake.sent[3].mail.text, /shared “Later” with you/)
    assert.equal(fake.sent[3].key, "email-notifications/digest:usr_bo:2026-10-31")
    assert.equal(fake.sent.length, 4)
    // A day with nothing to say is no email at all.
    clock = Date.parse("2026-11-01T13:20:00Z")
    assert.deepEqual(await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), { sent: 0 })
  })

  await test("a digest that can't go is tried again at the next run in the same morning, and old or switched-off queues are let go", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    clock = Date.parse("2026-10-30T08:00:00Z")
    await turnOnEmailMe(d)
    await chooses(d, "usr_bo", { mode: "daily", timezone: "UTC" })
    await chooses(d, "usr_cass", { mode: "daily", timezone: "UTC" })
    let down = true
    const fake = resend({ fail: (mail) => (down && mail.to === "usr_bo@example.com" ? { sent: false, status: 503, reason: "Resend is having trouble right now. Try again in a few minutes." } : null) })
    for (const [id, userId] of [["n1", "usr_bo"], ["n2", "usr_cass"]]) {
      const made = note(id, userId, "share-granted", "shared “A” with you", iso("2026-10-30T07:00:00Z"))
      await db.put("notifications", made)
      await deliverNotification(event(made), context(d, "email-notifications"), fake.sender)
    }
    clock = Date.parse("2026-10-30T09:05:00Z")
    // Cass still gets theirs; the problem is thrown for the owner afterwards.
    await assert.rejects(sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), /Resend is having trouble/)
    assert.deepEqual(fake.sent.map((entry) => entry.mail.to), ["usr_cass@example.com"])
    down = false
    clock = Date.parse("2026-10-30T10:05:00Z")
    assert.deepEqual(await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender }), { sent: 1 })
    assert.deepEqual(fake.sent.map((entry) => entry.mail.to), ["usr_cass@example.com", "usr_bo@example.com"])
    // Someone who went back to "as it happens" leaves nothing queued; a queue over three days old is dropped.
    await db.put("accountSecrets", { id: "digest:usr_cass:old", kind: "digest-item", userId: "usr_cass", notificationId: "n_old", at: iso("2026-10-20T00:00:00Z") } as never)
    await db.put("accountSecrets", { id: "digest:usr_dee:x", kind: "digest-item", userId: "usr_dee", notificationId: "n_x", at: iso("2026-10-30T07:00:00Z") } as never)
    clock = Date.parse("2026-10-31T09:05:00Z")
    await sendDigests({ ...d, appId: "email-notifications", config: {} }, { sender: fake.sender })
    assert.equal((await db.find("accountSecrets", { kind: "digest-item" })).length, 0)
  })

  /* ---------- the Sunday recap --------------------------------------------------------------------- */

  const seedWeek = async (db: CloudDb) => {
    await db.put("users", person("usr_new", "Nell", { createdAt: iso("2026-10-28T10:00:00Z") }))
    await db.put("groupEvents", { id: "evt_1", hostId: "usr_owner", title: "Friday words", description: "", startsAt: iso("2026-10-30T19:00:00Z"), minutes: 25, goingCount: 2, createdAt: iso("2026-10-27T10:00:00Z"), cancelledAt: null } satisfies GroupEvent)
    await db.put("groupEvents", { id: "evt_2", hostId: "usr_owner", title: "Cancelled", description: "", startsAt: iso("2026-10-29T19:00:00Z"), minutes: 25, goingCount: 1, createdAt: iso("2026-10-27T10:00:00Z"), cancelledAt: iso("2026-10-28T10:00:00Z") } satisfies GroupEvent)
    const sprint = (id: string, userId: string, words: number, minutes: number, eventId: string | null, endedAt: string): SprintRecord => ({ id, userId, projectId: "p", projectName: "P", minutes, words, startedAt: endedAt, endedAt, endedLocalHour: 12, eventId })
    await db.put("sprints", sprint("s1", "usr_owner", 700, 25, "evt_1", iso("2026-10-30T19:25:00Z")))
    await db.put("sprints", sprint("s2", "usr_bo", 500, 25, "evt_1", iso("2026-10-30T19:25:00Z")))
    await db.put("sprints", sprint("s3", "usr_bo", 300, 15, null, iso("2026-10-29T08:00:00Z")))
    await db.put("sprints", sprint("s4", "usr_bo", 9999, 25, "evt_old", iso("2026-10-01T08:00:00Z")))
    await db.put("published", { id: "wrk_1", ownerId: "usr_owner", title: "The Long Road", mode: "full", publishedAt: iso("2026-10-29T10:00:00Z"), lastChapterAt: iso("2026-10-29T10:00:00Z"), chapters: [{ id: "c1", title: "One", html: `<p>${CHAPTER_TEXT}</p>`, wordCount: 6, kind: "chapter" }] } as never)
    await db.put("published", { id: "wrk_2", ownerId: "usr_bo", title: "Hidden", mode: "unlisted", publishedAt: iso("2026-10-29T10:00:00Z"), chapters: [] } as never)
    const thread = (id: string, title: string, state: Thread["state"]) => ({ id, authorId: "usr_cass", title, body: `${CHAPTER_TEXT} body`, state, createdAt: iso("2026-10-29T12:00:00Z") }) as unknown as Thread
    await db.put("threads", thread("thr_1", "Best pens?", "visible"))
    await db.put("threads", thread("thr_2", "Taken down", "removed"))
    await db.put("notifications", note("n_u1", "usr_bo", "cheer", "cheered for you", iso("2026-10-30T10:00:00Z")))
    await db.put("notifications", note("n_u2", "usr_bo", "cheer", "cheered for you", iso("2026-10-30T11:00:00Z"), { read: true }))
  }

  await test("the recap counts the circle's week and the writer's own, from titles and numbers only", async () => {
    const db = createMemoryDb()
    await seed(db)
    await seedWeek(db)
    const recap = await buildRecap(db, "usr_bo", new Date("2026-11-01T09:10:00Z"))
    assert.deepEqual(recap.circle.words, 1200, "the circle's sprints only: 700 and 500")
    assert.equal(recap.circle.writers, 2)
    assert.equal(recap.circle.sprints, 1, "the cancelled one doesn't count")
    assert.deepEqual(recap.circle.books, [{ title: "The Long Road", by: "Mara", href: "/books/wrk_1" }], "unlisted books stay out")
    assert.deepEqual(recap.circle.threads.map((thread) => thread.title), ["Best pens?"], "a taken-down thread stays out")
    assert.deepEqual(recap.circle.joined, ["Nell"])
    assert.deepEqual(recap.mine, { words: 800, sprints: 2, minutes: 40, waiting: 1 })
    const lines = recapLines(recap)
    assert.equal(lines.quiet, false)
    assert.ok(lines.circle.some((line) => /1,200 words written together in sprints, by 2 writers/.test(line.text)))
    assert.ok(lines.circle.some((line) => line.href === "/books/wrk_1"))
    assert.ok(lines.mine.some((line) => /You wrote 800 words in 2 sprints \(40 minutes\)/.test(line.text)))
    assert.ok(lines.mine.some((line) => /1 note is waiting/.test(line.text)))
    assert.doesNotMatch(JSON.stringify(recap), new RegExp(CHAPTER_TEXT))
    assert.equal(listOf(["Ben"]), "Ben")
    assert.equal(listOf(["Ben", "Ines", "Cass"]), "Ben, Ines and Cass")
    // A quiet week is said so, and a writer with no sprints is nudged kindly.
    const empty = recapLines(await buildRecap(createMemoryDb(), "usr_x", new Date("2026-11-01T09:10:00Z")))
    assert.equal(empty.quiet, true)
    assert.match(empty.mine[0].text, /didn’t run a sprint/)
  })

  await test("the Sunday recap goes out on each writer's own Sunday morning, once, and only to writers who turned it on", async () => {
    const db = createMemoryDb()
    await seed(db)
    await seedWeek(db)
    const d = deps(db)
    clock = Date.parse("2026-10-31T19:00:00Z")
    await setApp(d, "weekly-recap", { enabled: true, userId: "usr_owner" })
    const turnOn = (userId: string, timezone: string) => savePersonalPrefs(d, "weekly-recap", userId, { enabled: true, values: { timezone } })
    await turnOn("usr_bo", "Europe/London")
    await turnOn("usr_cass", "Pacific/Auckland")
    await turnOn("usr_dee", "Pacific/Honolulu")
    // Eli never turned it on.
    const fake = resend()
    const run = () => sendRecaps({ ...d, appId: "weekly-recap", config: {} }, { sender: fake.sender })
    // Saturday 19:00 UTC: Sunday 08:00 in Auckland (UTC+13), Saturday elsewhere.
    clock = Date.parse("2026-10-31T19:30:00Z")
    assert.deepEqual(await run(), { sent: 1 })
    assert.equal(fake.sent[0].mail.to, "usr_cass@example.com")
    assert.equal(fake.sent[0].key, "weekly-recap/recap:usr_cass:2026-11-01")
    // The same morning again: nothing.
    clock = Date.parse("2026-10-31T20:30:00Z")
    assert.deepEqual(await run(), { sent: 0 })
    // Sunday 09:10 UTC is Sunday morning in London; Honolulu's is later (18:10 UTC).
    clock = Date.parse("2026-11-01T09:10:00Z")
    assert.deepEqual(await run(), { sent: 1 })
    assert.equal(fake.sent[1].mail.to, "usr_bo@example.com")
    clock = Date.parse("2026-11-01T18:10:00Z")
    assert.deepEqual(await run(), { sent: 1 })
    assert.equal(fake.sent[2].mail.to, "usr_dee@example.com")
    // Monday: no one's Sunday.
    clock = Date.parse("2026-11-02T09:10:00Z")
    assert.deepEqual(await run(), { sent: 0 })
    assert.equal(fake.sent.length, 3)
    const recap = fake.sent[1].mail
    assert.equal(recap.subject, "Your week in Tuesday Writers")
    assert.match(recap.text, /Here is the week in Tuesday Writers\./)
    assert.match(recap.text, /1,200 words written together in sprints, by 2 writers\./)
    assert.match(recap.text, /New on the shelf: “The Long Road” by Mara\.\n  https:\/\/circle\.example\.org\/books\/wrk_1/)
    assert.match(recap.text, /Joined this week: Nell\./)
    assert.match(recap.text, /Stop the Sunday recap: https:\/\/circle\.example\.org\/api\/apps\/weekly-recap\/stop\?t=/)
    assert.match(recap.headers?.["List-Unsubscribe"] ?? "", /\/api\/apps\/weekly-recap\/stop\?t=/)
    assert.doesNotMatch(JSON.stringify(fake.sent), new RegExp(CHAPTER_TEXT))
    // The week's own link stops the recap and not Email me.
    await savePersonalPrefs(d, "email-notifications", "usr_bo", { enabled: true, values: {} })
    assert.deepEqual(await stopEmails(d, KEY, "weekly-recap", await stopToken(KEY, "weekly-recap", "usr_bo")), { ok: true })
    assert.equal((await personalPrefs(d, "weekly-recap", "usr_bo"))?.enabled, false)
    assert.equal((await personalPrefs(d, "email-notifications", "usr_bo"))?.enabled, true)
  })

  /* ---------- phone and browser notifications -------------------------------------------------------- */

  const PUSH_HOST = "fcm.googleapis.com"
  const resolve: Resolver = async (hostname) => {
    const table: Record<string, string[]> = {
      [PUSH_HOST]: ["142.250.1.95"],
      "web.push.apple.com": ["17.253.0.1"],
      "updates.push.services.mozilla.com": ["34.107.0.1"],
      "discord.com": ["162.159.128.233"],
      "hooks.slack.com": ["52.1.1.1"],
      "api.telegram.org": ["149.154.167.220"],
      "hooks.example.com": ["93.184.216.34"],
      "inside.example.com": ["10.0.0.7"],
    }
    const found = table[hostname]
    if (!found) throw new Error("ENOTFOUND")
    return found.map((address): ResolvedAddress => ({ address, family: address.includes(":") ? 6 : 4 }))
  }
  const answer = (status: number, text = ""): OutboundResponse => ({ status, ok: status >= 200 && status < 300, headers: {}, body: Buffer.from(text), text: () => text, json: <T>() => JSON.parse(text || "null") as T })
  type Wire = { url: string; method: string; headers: Record<string, string>; body: Buffer | undefined; address: string }
  // A stand-in for the internet that outbound.ts sends through: it records each request and answers as told.
  const internet = (respond: (wire: Wire) => number | [number, string] = () => 201) => {
    const wires: Wire[] = []
    const send: typeof sendPinned = async (request) => {
      const wire: Wire = { url: request.url.toString(), method: request.method, headers: request.headers, body: request.body, address: request.addresses[0].address }
      wires.push(wire)
      const result = respond(wire)
      return Array.isArray(result) ? answer(result[0], result[1]) : answer(result)
    }
    return { wires, send }
  }
  const subscriptionFor = (host: string, id: string) => {
    const ecdh = createECDH("prime256v1")
    ecdh.generateKeys()
    return { endpoint: `https://${host}/push/${id}`, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } }
  }

  await test("the circle makes its own notification keys once, keeps the private half sealed, and remakes them if its secret changes", async () => {
    const db = createMemoryDb()
    const d = deps(db)
    const [one, two] = await Promise.all([ensureVapid(d), ensureVapid(d)])
    assert.deepEqual(one, two, "two at once end up with the same keys")
    assert.deepEqual(await ensureVapid(d), one, "and so does every later one")
    assert.equal(await publicKey(d), one.publicKey)
    const stored = await db.get<{ id: string; sealed: string }>("accountSecrets", VAPID_ID)
    assert.ok(stored && !JSON.stringify(stored).includes(one.privateKey), "the private half isn't in the database as it is")
    assert.match(stored.sealed, /^v1\./)
    assert.equal(Buffer.from(one.publicKey, "base64url").length, 65, "an uncompressed P-256 key, as browsers want")
    // The circle's secret changed: the old keys can't be opened, so new ones are made.
    const changed = deps(db, { keyHex: deriveSecret("apps", "a-different-secret-a-different-secret-aaaa") })
    const remade = await ensureVapid(changed)
    assert.notEqual(remade.publicKey, one.publicKey)
    assert.deepEqual(await ensureVapid(changed), remade)
    await assert.rejects(ensureVapid(deps(db, { keyHex: "" })), /JWT_SECRET/)
    assert.equal(vapidSubject({ APP_URL: BASE }), BASE)
    assert.match(vapidSubject({ APP_URL: "http://localhost:3000" }), /^mailto:/, "a subject the push services accept")
  })

  await test("a writer's devices: checked, sealed, limited, listed and removed, and the app is on for them once they have one", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    assert.equal(readSubscription({ endpoint: "http://insecure.example.com/x", keys: { p256dh: "a".repeat(30), auth: "b".repeat(20) } }), null, "https only")
    assert.equal(readSubscription({ endpoint: "https://x.example.com/x", keys: { p256dh: "short", auth: "b".repeat(20) } }), null)
    assert.equal(readSubscription({ endpoint: "https://x.example.com/x" }), null)
    assert.equal(readSubscription(null), null)
    const first = subscriptionFor(PUSH_HOST, "one")
    const added = await addDevice(d, "usr_bo", { subscription: first, label: "  Safari\non iPhone  " }, { resolve })
    assert.equal(added.label, "Safari on iPhone")
    assert.equal(added.id, deviceIdOf(first.endpoint))
    assert.equal(added.id.length, 32)
    assert.equal((await personalPrefs(d, "push", "usr_bo"))?.enabled, true, "adding a device is turning it on for them")
    assert.equal((await personalPrefs(d, "push", "usr_cass"))?.enabled ?? false, false)
    // The same device again is the same device. Devices are only ever the writer's own.
    await addDevice(d, "usr_bo", { subscription: first, label: "Safari on iPhone" }, { resolve })
    assert.equal((await listDevices(d, "usr_bo")).length, 1)
    assert.deepEqual(await listDevices(d, "usr_cass"), [])
    const stored = JSON.stringify(await db.find("accountSecrets", { kind: "push-device" }))
    assert.ok(!stored.includes(first.endpoint) && !stored.includes(first.keys.auth), "the address and keys are sealed")
    assert.doesNotMatch(JSON.stringify(await listDevices(d, "usr_bo")), /push\/one|p256dh/)
    // An address that isn't the internet's is refused with words, and nothing is kept.
    await assert.rejects(addDevice(d, "usr_bo", { subscription: subscriptionFor(PUSH_HOST, "x") }, { resolve: async () => [{ address: "10.0.0.7", family: 4 }] }), /isn’t an address Ascrivia can send to/)
    await assert.rejects(addDevice(d, "usr_bo", { subscription: { endpoint: "https://127.0.0.1/push", keys: first.keys } }, { resolve }), AppProblem)
    // Nor is any service that isn't one the browser makers run: a member's browser says where to send, and the server would.
    await assert.rejects(addDevice(d, "usr_bo", { subscription: subscriptionFor("inside.example.com", "x") }, { resolve }), /isn’t one Ascrivia can send to/)
    await assert.rejects(addDevice(d, "usr_bo", { subscription: subscriptionFor("hooks.example.com", "x") }, { resolve }), /Chrome, Edge, Firefox and Safari/)
    assert.equal((await listDevices(d, "usr_bo")).length, 1, "nothing was kept")
    await assert.rejects(addDevice(d, "usr_bo", { subscription: { nonsense: true } }, { resolve }), /doesn’t look like a notification subscription/)
    // The limit, in plain words; removing makes room.
    for (let index = 1; index < MAX_DEVICES; index += 1) await addDevice(d, "usr_bo", { subscription: subscriptionFor(PUSH_HOST, `d${index}`) }, { resolve })
    assert.equal((await listDevices(d, "usr_bo")).length, MAX_DEVICES)
    await assert.rejects(addDevice(d, "usr_bo", { subscription: subscriptionFor(PUSH_HOST, "extra") }, { resolve }), /10 devices on already/)
    await removeDevice(d, "usr_bo", deviceIdOf(first.endpoint))
    assert.equal((await listDevices(d, "usr_bo")).length, MAX_DEVICES - 1)
    await removeDevice(d, "usr_cass", deviceIdOf(subscriptionFor(PUSH_HOST, "d1").endpoint))
    await removeDevice(d, "usr_bo", "../../etc")
    assert.equal((await listDevices(d, "usr_bo")).length, MAX_DEVICES - 1, "someone else's removal and nonsense do nothing")
  })

  await test("only the browser makers' push services are accepted as a device's address, whatever else the address says", () => {
    const keys = { p256dh: "a".repeat(30), auth: "b".repeat(20) }
    const accepted = (endpoint: string) => readSubscription({ endpoint, keys }) !== null
    for (const good of [
      "https://fcm.googleapis.com/fcm/send/dXk3:APA91bHq-_abc",
      "https://FCM.GoogleAPIs.com/fcm/send/abc",
      "https://fcm.googleapis.com:443/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABk",
      "https://web.push.apple.com/QGxwY3JhYw",
      "https://wns2-by3p.notify.windows.com/w/?token=BQYAAAB%2fabc%3d",
      "https://db5p.notify.windows.com/?token=abc",
    ]) assert.ok(accepted(good), good)
    for (const bad of [
      "https://attacker.example/push",
      "https://127.0.0.1/push",
      "https://[::1]/push",
      "http://fcm.googleapis.com/fcm/send/abc",
      "ftp://fcm.googleapis.com/x",
      "//fcm.googleapis.com/x",
      // Other hosts under the same company, or ending in the same letters, or with the right name inside a wrong one.
      "https://storage.googleapis.com/bucket/x",
      "https://attacker-fcm.googleapis.com/x",
      "https://fcm.googleapis.com.attacker.example/fcm/send/abc",
      "https://xfcm.googleapis.com/x",
      "https://push.apple.com/x",
      "https://evilpush.apple.com/x",
      "https://web.push.apple.com.attacker.example/x",
      "https://push.services.mozilla.com/x",
      "https://notify.windows.com/x",
      "https://attacker.example/web.push.apple.com",
      "https://attacker.example#.push.apple.com",
      "https://attacker.example?.notify.windows.com",
      // A name or password, another port, a trailing dot, an @ or a backslash that one reader would treat differently from another.
      "https://user:pass@fcm.googleapis.com/x",
      "https://fcm.googleapis.com@attacker.example/x",
      "https://attacker.example@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://fcm.googleapis.com./x",
      "https://fcm.googleapis.com\\@attacker.example/x",
      "https://attacker.example\\@fcm.googleapis.com/x",
      "https://fcm.googleapis.com/x y",
      "https://fcm.googleapis.com/x\u0000",
      "https://fcm.googleapis.com%2eattacker.example/x",
      `https://fcm.googleapis.com/${"a".repeat(1000)}`,
    ]) assert.ok(!accepted(bad), bad)
    assert.equal(isPushServiceAddress("https://fcm.googleapis.com/fcm/send/abc"), true)
    assert.equal(isPushServiceAddress("not an address"), false)
  })

  await test("a notification goes out locked for the device, through the guarded sender, and a gone device is removed", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    const phone = subscriptionFor("web.push.apple.com", "phone")
    const laptop = subscriptionFor(PUSH_HOST, "laptop")
    const stale = subscriptionFor("updates.push.services.mozilla.com", "stale")
    for (const [sub, label] of [[phone, "Safari on iPhone"], [laptop, "Chrome on Mac"], [stale, "Firefox on Linux"]] as const) await addDevice(d, "usr_bo", { subscription: sub, label }, { resolve })
    const net = internet((wire) => (wire.url.includes("/push/stale") ? 410 : 201))
    const message = { title: "Tuesday Writers", body: "Mara shared “The Long Road” with you", url: "/read/shr_1", tag: "share-granted:shr_1" }
    const outcome = await pushToUser(d, "usr_bo", message, { subject: BASE, send: net.send, resolve })
    assert.deepEqual(outcome, { delivered: 2, removed: 1, refused: 0, unreachable: 0 })
    assert.equal(net.wires.length, 3)
    assert.deepEqual((await listDevices(d, "usr_bo")).map((device) => device.label).sort(), ["Chrome on Mac", "Safari on iPhone"], "the one the service said is gone was removed")
    const wire = net.wires.find((entry) => entry.url.includes("/push/laptop"))!
    assert.equal(wire.method, "POST")
    assert.equal(wire.url, laptop.endpoint)
    assert.equal(wire.address, "142.250.1.95", "sent to the address that was checked")
    assert.equal(wire.headers["Content-Encoding"], "aes128gcm")
    assert.equal(wire.headers.TTL, String(24 * 60 * 60))
    assert.match(wire.headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/)
    const keys = await ensureVapid(d)
    assert.ok(wire.headers.Authorization.endsWith(`k=${keys.publicKey}`), "signed as the circle")
    assert.ok(wire.body && wire.body.length > 40, "there is a body")
    assert.ok(!wire.body.toString("utf8").includes("shared"), "and it is locked: the words aren't in it")
    // The service being down is "try again"; a refusal is a refusal; a device that can't be opened any more goes.
    const down = await pushToUser(d, "usr_bo", message, { subject: BASE, send: internet(() => 503).send, resolve })
    assert.deepEqual(down, { delivered: 0, removed: 0, refused: 0, unreachable: 2 })
    const refused = await pushToUser(d, "usr_bo", message, { subject: BASE, send: internet(() => 403).send, resolve })
    assert.deepEqual(refused, { delivered: 0, removed: 0, refused: 2, unreachable: 0 })
    const private_ = await pushToUser(d, "usr_bo", message, { subject: BASE, send: internet().send, resolve: async () => [{ address: "10.1.2.3", family: 4 }] })
    assert.deepEqual(private_, { delivered: 0, removed: 0, refused: 2, unreachable: 0 }, "a name that now points inside is refused")
    const reopened = await pushToUser(deps(db, { keyHex: deriveSecret("apps", "a-different-secret-a-different-secret-aaaa") }), "usr_bo", message, { subject: BASE, send: internet().send, resolve })
    assert.equal(reopened.removed, 2)
    assert.deepEqual(await listDevices(d, "usr_bo"), [])
    assert.deepEqual(await pushToUser(d, "usr_cass", message, { subject: BASE, send: net.send, resolve }), { delivered: 0, removed: 0, refused: 0, unreachable: 0 }, "no devices, nothing sent")
  })

  await test("the push app sends only what Lucy brings, and only to writers who turned it on", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    await setApp(d, "push", { enabled: true, userId: "usr_owner" })
    await addDevice(d, "usr_bo", { subscription: subscriptionFor(PUSH_HOST, "bo"), label: "Chrome on Mac" }, { resolve })
    const net = internet()
    const options = { send: net.send, resolve }
    const send = (made: Notification) => deliverPush(event(made), context(d, "push"), options)
    assert.equal(await send(note("p1", "usr_bo", "share-granted", "shared “A” with you", iso("2026-10-30T12:00:00Z"))), true, "it says it sent something")
    await send(note("p2", "usr_bo", "updated", "says Ascrivia was updated to 0.5.0. See what’s new.", iso("2026-10-30T12:00:00Z"), { actorId: HOUSE_USER_ID, link: "/settings?tab=about" }))
    assert.equal(net.wires.length, 2)
    // A cheer waits in the bell, as it does for Lucy. Someone without a device or the switch gets nothing.
    assert.equal(await send(note("p3", "usr_bo", "cheer", "cheered for you", iso("2026-10-30T12:00:00Z"))), undefined)
    assert.equal(await send(note("p4", "usr_cass", "share-granted", "shared “B” with you", iso("2026-10-30T12:00:00Z"))), undefined)
    await savePersonalPrefs(d, "push", "usr_bo", { enabled: false })
    await send(note("p5", "usr_bo", "share-granted", "shared “C” with you", iso("2026-10-30T12:00:00Z")))
    assert.equal(net.wires.length, 2)
    await savePersonalPrefs(d, "push", "usr_bo", { enabled: true })
    assert.ok(pushApp.ready && pushApp.deliver && pushApp.beforeOn)
    await pushApp.beforeOn!({ ...d, appId: "push", config: {} })
    assert.ok(await db.get("accountSecrets", VAPID_ID), "the keys are made when the owner turns it on")
    assert.ok(existsSync(new URL("../public/sw.js", import.meta.url)) && existsSync(new URL("../app/manifest.ts", import.meta.url)))
    const worker = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8")
    assert.match(worker, /showNotification/)
    assert.match(worker, /wanted\.origin === self\.location\.origin/, "a notification only ever opens a page on the circle's own address")
  })

  await test("one writer's device that doesn't answer or turns a message down loses that message and never holds back anyone else's", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    clock = Date.parse("2026-10-30T12:05:00Z")
    await setApp(d, "push", { enabled: true, userId: "usr_owner" })
    await startOutbox(db, "push", new Date(clock))
    await addDevice(d, "usr_bo", { subscription: subscriptionFor(PUSH_HOST, "bo"), label: "Chrome on Mac" }, { resolve })
    await addDevice(d, "usr_cass", { subscription: subscriptionFor("web.push.apple.com", "cass"), label: "Safari" }, { resolve })
    await addDevice(d, "usr_dee", { subscription: subscriptionFor("updates.push.services.mozilla.com", "dee"), label: "Firefox" }, { resolve })
    // Bo's push service is down, Dee's turns every message down, Cass's works.
    const net = internet((wire) => (wire.url.includes("/push/bo") ? 503 : wire.url.includes("/push/dee") ? 403 : 201))
    const deliverer: Deliverer = { appId: "push", streams: ["notifications"], deliver: (e, c) => deliverPush(e, c, { send: net.send, resolve }) }
    await db.put("notifications", note("q1", "usr_bo", "share-granted", "shared “A” with you", iso("2026-10-30T12:05:01Z")))
    await db.put("notifications", note("q2", "usr_dee", "share-granted", "shared “B” with you", iso("2026-10-30T12:05:02Z")))
    await db.put("notifications", note("q3", "usr_cass", "share-granted", "shared “C” with you", iso("2026-10-30T12:05:03Z")))
    clock += 20_000
    const logged: string[] = []
    Object.assign(console, { error: (...words: unknown[]) => void logged.push(words.join(" ")) })
    try {
      assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 1, skipped: 2, failed: 0 }, "Cass's was sent behind both")
    } finally {
      loud()
    }
    assert.deepEqual(net.wires.map((wire) => new URL(wire.url).pathname), ["/push/bo", "/push/dee", "/push/cass"])
    assert.equal(logged.filter((line) => /usr_bo/.test(line) && /didn't answer/.test(line)).length, 1, "each lost message is in the log")
    assert.equal(logged.filter((line) => /usr_dee/.test(line) && /turned it down/.test(line)).length, 1)
    // Nothing was wrong that the owner could fix: the app isn't marked and nobody is told.
    const record = await getApp(d, "push")
    assert.equal(record.status, "ok")
    assert.equal(record.lastError, null)
    assert.equal((await db.getAll<Notification>("notifications")).filter((entry) => entry.kind === "apps").length, 0)
    // And they aren't tried again: the place moved past them.
    clock += 60_000
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 0, skipped: 0, failed: 0 })
    assert.equal(net.wires.length, 3)
    // A message for a writer with a device that took it and one that didn't is sent, and the one that didn't is in the log.
    await addDevice(d, "usr_bo", { subscription: subscriptionFor("web.push.apple.com", "phone"), label: "Safari" }, { resolve })
    Object.assign(console, { error: (...words: unknown[]) => void logged.push(words.join(" ")) })
    try {
      assert.equal(await deliverPush(event(note("q4", "usr_bo", "share-granted", "shared “D” with you", iso("2026-10-30T12:00:00Z"))), context(d, "push"), { send: net.send, resolve }), true)
    } finally {
      loud()
    }
    assert.equal(logged.filter((line) => /usr_bo/.test(line)).length, 2)
  })

  await test("a fault that is the circle's own, not one device's, still marks the app and tells the owner", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    clock = Date.parse("2026-10-30T12:05:00Z")
    await setApp(d, "push", { enabled: true, userId: "usr_owner" })
    await startOutbox(db, "push", new Date(clock))
    await addDevice(d, "usr_bo", { subscription: subscriptionFor(PUSH_HOST, "bo"), label: "Chrome on Mac" }, { resolve })
    // Keys that exist but can't sign a message.
    await db.put("accountSecrets", { id: VAPID_ID, sealed: sealJson(KEY, { publicKey: "AAAA", privateKey: "BBBB" }, "ascrivia:push-vapid:v1"), createdAt: iso("2026-10-30T12:00:00Z") } as never)
    const net = internet()
    const options = { send: net.send, resolve }
    await db.put("notifications", note("q1", "usr_bo", "share-granted", "shared “A” with you", iso("2026-10-30T12:05:01Z")))
    quiet()
    try {
      await assert.rejects(deliverPush(event(note("q0", "usr_bo", "share-granted", "shared “A” with you", iso("2026-10-30T12:00:00Z"))), context(d, "push"), options), (error: unknown) => error instanceof AppProblem && /notification keys can’t be used to send/.test(error.message))
      clock += 20_000
      const deliverer: Deliverer = { appId: "push", streams: ["notifications"], deliver: (e, c) => deliverPush(e, c, options) }
      assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 0, skipped: 0, failed: 1 }, "held, to be tried again, as it is for everyone")
    } finally {
      loud()
    }
    assert.equal(net.wires.length, 0)
    const record = await getApp(d, "push")
    assert.equal(record.status, "error")
    assert.match(record.lastError ?? "", /notification keys can’t be used to send/)
    assert.equal((await db.getAll<Notification>("notifications")).filter((entry) => entry.kind === "apps").length, 1, "the owner was told")
  })

  await test("a device saved before only the browser makers' services were accepted is kept but never sent to", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    await addDevice(d, "usr_bo", { subscription: subscriptionFor(PUSH_HOST, "bo"), label: "Chrome on Mac" }, { resolve })
    const hostile = subscriptionFor("attacker.example", "old")
    const deviceId = deviceIdOf(hostile.endpoint)
    await db.put("accountSecrets", { id: `push-device:usr_bo:${deviceId}`, kind: "push-device", userId: "usr_bo", deviceId, sealed: sealJson(KEY, hostile, "ascrivia:push-device:usr_bo:v1"), label: "Old", addedAt: iso("2026-01-01T00:00:00Z"), lastSentAt: null } as never)
    assert.equal((await listDevices(d, "usr_bo")).length, 2)
    // Every name answers with a public address, so only the check on who runs the service stands between it and the message.
    const everywhere: Resolver = async () => [{ address: "93.184.216.34", family: 4 }]
    const net = internet()
    const outcome = await pushToUser(d, "usr_bo", { title: "Tuesday Writers", body: "Mara shared “A” with you", url: "/read/shr_1" }, { subject: BASE, send: net.send, resolve: everywhere })
    assert.deepEqual(outcome, { delivered: 1, removed: 0, refused: 1, unreachable: 0 })
    assert.deepEqual(net.wires.map((wire) => new URL(wire.url).hostname), [PUSH_HOST], "nothing went to the other address")
    assert.deepEqual((await listDevices(d, "usr_bo")).map((device) => device.label).sort(), ["Chrome on Mac", "Old"], "kept, so the writer can remove it")
  })

  /* ---------- Chat: the lines and the requests ------------------------------------------------------ */

  const EVENTS: Record<string, ChatEvent> = {
    joined: { kind: "joined", who: "Ben", circle: "Tuesday Writers", path: "/u/ben" },
    book: { kind: "book", who: "Ben", title: "The Long Road", circle: "Tuesday Writers", path: "/books/wrk_1" },
    chapter: { kind: "chapters", who: "Ben", title: "The Long Road", chapters: ["Chapter 4"], circle: "Tuesday Writers", path: "/books/wrk_1" },
    chapters: { kind: "chapters", who: "Ben", title: "The Long Road", chapters: ["Chapter 4", "Chapter 5"], circle: "Tuesday Writers", path: "/books/wrk_1" },
    thread: { kind: "thread", who: "Ines", title: "Best pens?", circle: "Tuesday Writers", path: "/groups/circle/t/thr_1" },
    planned: { kind: "sprint-planned", who: "Mara", title: "Friday words", startsAt: "2026-11-06T20:00:00.000Z", minutes: 25, circle: "Tuesday Writers", path: "/groups/circle/e/evt_1" },
    starting: { kind: "sprint-starting", title: "Friday words", minutes: 25, circle: "Tuesday Writers", path: "/groups/circle/e/evt_1" },
    challenge: { kind: "challenge-started", who: "Cass", title: "Novel in a month", words: 50000, endsOn: "2026-11-30", circle: "Tuesday Writers", path: "/challenges/chl_1" },
  }
  const LINK = `${BASE}/books/wrk_1`
  const AT = new Date("2026-10-30T12:00:00Z")
  const chatsByKind: Record<string, Chat> = {
    discord: { id: "chat_d", preset: "discord", name: "Writers", url: "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789" },
    slack: { id: "chat_s", preset: "slack", name: "Slack", url: "https://hooks.slack.com/services/T0000000/B0000000/XXXXXXXXXXXXXXXXXXXXXXXX" },
    telegram: { id: "chat_t", preset: "telegram", name: "Telegram", token: "123456789:AAEhBP0av28-example_token_with_enough_chars", chatId: "-1001234567890" },
    json: { id: "chat_j", preset: "json", name: "Mine", url: "https://hooks.example.com/ascrivia" },
  }

  await test("each event is a sentence, the way the owner described it, with names and titles written for the service", () => {
    assert.equal(sentence(EVENTS.chapter, "telegram"), "Ben added “Chapter 4” to “The Long Road”.")
    assert.equal(sentence(EVENTS.chapter, "discord"), "**Ben** added *Chapter 4* to *The Long Road*.")
    assert.equal(sentence(EVENTS.chapters, "slack"), "*Ben* added 2 new chapters to _The Long Road_.")
    assert.equal(sentence(EVENTS.joined, "json"), "Ben joined “Tuesday Writers”.")
    assert.equal(sentence(EVENTS.book, "telegram"), "Ben put a new book on the shelf: “The Long Road”.")
    assert.equal(sentence(EVENTS.thread, "telegram"), "Ines started a new post on the board: “Best pens?”.")
    assert.equal(sentence(EVENTS.starting, "telegram"), "The 25-minute sprint “Friday words” is starting now.")
    assert.equal(sentence(EVENTS.challenge, "telegram"), "Cass’s challenge “Novel in a month” has started: 50,000 words by 2026-11-30.")
    // A sprint's time is each reader's own where the service can do that, and UTC where it can't.
    assert.equal(sentence(EVENTS.planned, "discord"), `**Mara** planned a 25-minute sprint, *Friday words*, for <t:${Date.parse("2026-11-06T20:00:00Z") / 1000}:f>.`)
    assert.match(sentence(EVENTS.planned, "slack"), /<!date\^1793995200\^\{date_short_pretty\} at \{time\}\|Fri 6 Nov, 20:00 UTC>/)
    assert.match(sentence(EVENTS.planned, "telegram"), /for Fri 6 Nov, 20:00 UTC\.$/)
    assert.equal(utcTime("2026-11-06T20:00:00.000Z"), "Fri 6 Nov, 20:00 UTC")
    // What people wrote can't format the line or ping anyone.
    const mean: ChatEvent = { kind: "thread", who: "Eve **bold**", title: "@everyone [click](https://evil.example) _x_ <!channel>", circle: "C", path: "/" }
    assert.equal(sentence(mean, "discord"), "**Eve \\*\\*bold\\*\\***" + " started a new post on the board: *@everyone \\[click\\]\\(https://evil.example\\) \\_x\\_ \\<!channel\\>*.")
    assert.match(sentence(mean, "slack"), /&lt;!channel&gt;/)
    assert.doesNotMatch(sentence(mean, "slack"), /<!channel>/)
    assert.equal(escapeDiscord("a*b_c"), "a\\*b\\_c")
    assert.equal(sentence({ ...EVENTS.thread, title: "Line\nbreak\u0000" } as ChatEvent, "telegram"), "Ines started a new post on the board: “Line break”.")
  })

  await test("the request for each service has the exact shape it takes", () => {
    // Discord: the circle as the poster, the line and the link, and no mention can ping.
    const discord = chatRequest(chatsByKind.discord, EVENTS.chapter, LINK, AT)
    assert.equal(discord.url, chatsByKind.discord.url)
    assert.equal(discord.method, "POST")
    assert.equal(discord.headers["content-type"], "application/json")
    assert.deepEqual(JSON.parse(discord.body), { username: "Tuesday Writers", content: `**Ben** added *Chapter 4* to *The Long Road*.\n${LINK}`, allowed_mentions: { parse: [] } })
    // Slack: text with the link in its own syntax, and no previews.
    const slack = chatRequest(chatsByKind.slack, EVENTS.thread, `${BASE}/groups/circle/t/thr_1`, AT)
    assert.equal(slack.url, chatsByKind.slack.url)
    assert.deepEqual(JSON.parse(slack.body), { text: `*Ines* started a new post on the board: _Best pens?_.\n<${BASE}/groups/circle/t/thr_1|Open it>`, unfurl_links: false, unfurl_media: false })
    // Telegram: the bot's own address, the chat, and plain text (no markup to get wrong).
    const telegram = chatRequest(chatsByKind.telegram, EVENTS.joined, `${BASE}/u/ben`, AT)
    assert.equal(telegram.url, `https://api.telegram.org/bot${chatsByKind.telegram.token}/sendMessage`)
    assert.deepEqual(JSON.parse(telegram.body), { chat_id: "-1001234567890", text: `Ben joined “Tuesday Writers”.\n${BASE}/u/ben`, disable_web_page_preview: true })
    // A plain web hook: a small JSON document with the sentence, the kind of news, the link and the details.
    const json = chatRequest(chatsByKind.json, EVENTS.planned, `${BASE}/groups/circle/e/evt_1`, AT)
    assert.equal(json.url, "https://hooks.example.com/ascrivia")
    assert.deepEqual(JSON.parse(json.body), {
      source: "ascrivia",
      circle: "Tuesday Writers",
      event: "sprints",
      details: { kind: "sprint-planned", who: "Mara", title: "Friday words", startsAt: "2026-11-06T20:00:00.000Z", minutes: 25 },
      text: "Mara planned a 25-minute sprint, “Friday words”, for Fri 6 Nov, 20:00 UTC.",
      link: `${BASE}/groups/circle/e/evt_1`,
      at: AT.toISOString(),
    })
    // Without an address for the circle, the line goes without a link.
    assert.equal(JSON.parse(chatRequest(chatsByKind.json, EVENTS.joined, "", AT).body).link, null)
    assert.doesNotMatch(chatRequest(chatsByKind.discord, EVENTS.joined, "", AT).body, /\\n/)
    // The test line is the same shape and says it's a test.
    for (const chat of Object.values(chatsByKind)) {
      const request = testRequest(chat, "Tuesday Writers", AT)
      assert.match(request.body, /This is a test line from/)
      assert.equal(request.method, "POST")
    }
    assert.equal(JSON.parse(testRequest(chatsByKind.json, "Tuesday Writers", AT).body).event, "test")
    // A long title can't make a line past what the service takes.
    const long = chatRequest(chatsByKind.discord, { ...EVENTS.thread, title: "x".repeat(5000) } as ChatEvent, LINK, AT)
    assert.ok(JSON.parse(long.body).content.length <= 2000)
  })

  await test("what a service answers is turned into the owner's words, and a slow-down or an outage is tried again", () => {
    const ok = chatResult(chatsByKind.discord, { status: 204, body: "" })
    assert.deepEqual(ok, { ok: true })
    const gone = chatResult(chatsByKind.discord, { status: 404, body: '{"message":"Unknown Webhook"}' })
    assert.ok(!gone.ok && !gone.retry && /Writers \(Discord\) says that web hook doesn’t exist any more/.test(gone.words))
    const slow = chatResult(chatsByKind.slack, { status: 429, body: "" })
    assert.ok(!slow.ok && slow.retry)
    const down = chatResult(chatsByKind.json, { status: 502, body: "" })
    assert.ok(!down.ok && down.retry && /Mine \(Web hook\)/.test(down.words))
    const forbidden = chatResult(chatsByKind.slack, { status: 403, body: "invalid_token" })
    assert.ok(!forbidden.ok && !forbidden.retry && /may have been turned off/.test(forbidden.words))
    const badToken = chatResult(chatsByKind.telegram, { status: 401, body: '{"ok":false,"error_code":401,"description":"Unauthorized"}' })
    assert.ok(!badToken.ok && /bot token isn’t right/.test(badToken.words))
    const noChat = chatResult(chatsByKind.telegram, { status: 400, body: '{"ok":false,"description":"Bad Request: chat not found"}' })
    assert.ok(!noChat.ok && /can’t find that chat/.test(noChat.words))
    const okFalse = chatResult(chatsByKind.telegram, { status: 200, body: '{"ok":false,"description":"Forbidden: bot was kicked from the group chat"}' })
    assert.ok(!okFalse.ok && /isn’t allowed to post/.test(okFalse.words))
    assert.deepEqual(chatResult(chatsByKind.telegram, { status: 200, body: '{"ok":true,"result":{}}' }), { ok: true })
    // Nothing the owner reads carries an address or a token.
    for (const result of [gone, slow, down, forbidden, badToken, noChat, okFalse]) assert.ok(!result.ok && !/discord\.com\/api|hooks\.slack|AAEhBP0av28|api\.telegram/.test(result.words))
  })

  await test("the owner can save up to three chats; each is checked, secrets are kept when left empty, and a page never sees them", async () => {
    const good = [
      { preset: "discord", name: "Writers", url: chatsByKind.discord.url },
      { preset: "slack", name: "", url: chatsByKind.slack.url },
      { preset: "telegram", name: "Bot", token: chatsByKind.telegram.token, chatId: "@ourwriters" },
    ]
    const saved = await prepareChats(good, [], { resolve })
    assert.equal(saved.length, 3)
    assert.ok(saved.every((chat) => /^chat_[0-9a-f]{8}$/.test(chat.id)))
    assert.equal(saved[1].name, "Slack", "a blank name is the service's")
    await assert.rejects(prepareChats([...good, good[0]], [], { resolve }), /up to 3 chats/)
    // Editing: the id keeps the secret the form left empty; a different kind under the same id doesn't borrow it.
    const edited = await prepareChats([{ id: saved[0].id, preset: "discord", name: "Renamed" }, { id: saved[2].id, preset: "telegram", name: "Bot", token: "", chatId: "-100999" }], saved, { resolve })
    assert.deepEqual(edited[0], { ...saved[0], name: "Renamed" })
    assert.equal(edited[1].token, chatsByKind.telegram.token)
    assert.equal(edited[1].chatId, "-100999")
    await assert.rejects(prepareChats([{ id: saved[0].id, preset: "slack", name: "x" }], saved, { resolve }), /Paste the web hook’s address/)
    // Bad ones, each with its own words.
    await assert.rejects(prepareChats([{ preset: "discord", name: "x", url: "https://evil.example.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz" }], [], { resolve }), /isn’t a Discord web hook address/)
    await assert.rejects(prepareChats([{ preset: "discord", name: "x", url: "http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz" }], [], { resolve }), /isn’t a Discord web hook address/)
    await assert.rejects(prepareChats([{ preset: "slack", name: "x", url: "https://hooks.slack.com.evil.example/services/T0/B0/XXXXXXXX" }], [], { resolve }), /isn’t a Slack incoming web hook address/)
    await assert.rejects(prepareChats([{ preset: "telegram", name: "x", token: "nonsense", chatId: "-1" }], [], { resolve }), /bot token for x doesn’t look right/)
    await assert.rejects(prepareChats([{ preset: "telegram", name: "x", token: chatsByKind.telegram.token, chatId: "my chat" }], [], { resolve }), /chat for x should be its number/)
    await assert.rejects(prepareChats([{ preset: "email", name: "x" }], [], { resolve }), /Pick Discord, Slack, Telegram/)
    await assert.rejects(prepareChats("nope", [], { resolve }), /should be a list/)
    // A plain web hook can be anywhere on the internet, and nowhere else.
    assert.equal((await prepareChats([{ preset: "json", name: "Mine", url: "https://hooks.example.com/x" }], [], { resolve }))[0].url, "https://hooks.example.com/x")
    await assert.rejects(prepareChats([{ preset: "json", name: "In", url: "https://inside.example.com/x" }], [], { resolve }), (error: unknown) => (error as { reason?: string }).reason === "blocked")
    await assert.rejects(prepareChats([{ preset: "json", name: "In", url: "http://hooks.example.com/x" }], [], { resolve }), (error: unknown) => (error as { reason?: string }).reason === "insecure")
    await assert.rejects(prepareChats([{ preset: "json", name: "In", url: "https://169.254.169.254/latest" }], [], { resolve }), (error: unknown) => (error as { reason?: string }).reason === "blocked")
    // The page is told a name, a kind and the last four characters. Never an address or a token.
    for (const chat of saved) {
      const shown = JSON.stringify(describeChat(chat))
      assert.ok(!shown.includes(chat.url ?? "\u0000") && !shown.includes(chat.token ?? "\u0000"), shown)
    }
    assert.match(describeChat(saved[0]).hint, /^discord\.com, address ending 6789$/)
    assert.match(describeChat(saved[2]).hint, /^Chat @ourwriters, bot token ending .{4}$/)
    assert.deepEqual(chatsOf({ chats: ["{not json", JSON.stringify(saved[0]), JSON.stringify({ id: "x", preset: "fax", name: "y" })] }), [saved[0]])
    assert.deepEqual(chatsOf(null), [])
    assert.ok(isDiscordHook(chatsByKind.discord.url!) && !isDiscordHook("https://discord.com/api/webhooks/abc/def"))
    assert.ok(isSlackHook(chatsByKind.slack.url!) && !isSlackHook("https://hooks.slack.com/"))
    assert.ok(isBotToken(chatsByKind.telegram.token!) && !isBotToken("12345:short"))
    assert.ok(isChatId("-1001234567890") && isChatId("@abcde") && !isChatId("@a"))
  })

  /* ---------- Chat: what the circle writes, and posting it ------------------------------------------ */

  const config = (chats: Chat[], events: string[] = ["joined", "shelf", "board", "sprints", "challenges"]) => ({ events, chats: chats.map((chat) => JSON.stringify(chat)) })

  await test("each thing the circle writes becomes the right line, and what shouldn't be posted isn't", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    const at = iso("2026-10-30T12:00:00Z")
    const rec = (stream: "threads" | "sprints" | "sprint-starts" | "challenges" | "shelf", record: object): OutboxEvent => ({ stream, key: `${stream}:x`, at, record: record as never })
    const line = (e: OutboxEvent) => chatEventFor(e, d)
    assert.deepEqual(await line({ stream: "activity", key: "a", at, activity: { id: "a1", actorId: "usr_bo", kind: "joined", cheers: [], createdAt: at } }), { kind: "joined", who: "Bo", circle: "Tuesday Writers", path: "/u/bo" })
    assert.equal(await line({ stream: "activity", key: "a", at, activity: { id: "a2", actorId: "usr_bo", kind: "badge", cheers: [], createdAt: at } }), null, "a badge isn't news for the chat")
    assert.equal(await line({ stream: "activity", key: "a", at, activity: { id: "a3", actorId: "usr_bo", kind: "published", cheers: [], createdAt: at } }), null, "the shelf is read from the books themselves")
    assert.equal(await line({ stream: "activity", key: "a", at, activity: { id: "a4", actorId: HOUSE_USER_ID, kind: "joined", cheers: [], createdAt: at } }), null)
    assert.deepEqual(await line(rec("threads", { id: "thr_1", authorId: "usr_cass", title: "Best pens?", state: "visible" })), { kind: "thread", who: "Cass", title: "Best pens?", circle: "Tuesday Writers", path: "/groups/circle/t/thr_1" })
    assert.equal(await line(rec("threads", { id: "thr_2", authorId: "usr_cass", title: "Gone", state: "removed" })), null)
    const sprint = { id: "evt_1", hostId: "usr_owner", title: "Friday words", startsAt: iso("2026-11-06T20:00:00Z"), minutes: 25, cancelledAt: null }
    assert.equal((await line(rec("sprints", sprint)))?.kind, "sprint-planned")
    assert.deepEqual(await line(rec("sprint-starts", sprint)), { kind: "sprint-starting", title: "Friday words", minutes: 25, circle: "Tuesday Writers", path: "/groups/circle/e/evt_1" })
    assert.equal(await line(rec("sprints", { ...sprint, cancelledAt: at })), null)
    assert.equal(await line(rec("sprint-starts", { ...sprint, cancelledAt: at })), null)
    assert.deepEqual(await line(rec("challenges", { id: "chl_1", ownerId: "usr_dee", title: "Novel in a month", goal: { kind: "words", target: 50000 }, endsOn: "2026-11-30" })), {
      kind: "challenge-started",
      who: "Dee",
      title: "Novel in a month",
      words: 50000,
      endsOn: "2026-11-30",
      circle: "Tuesday Writers",
      path: "/challenges/chl_1",
    })
    // The shelf: a book's first moment is the book; later the chapters dated that moment. Titles only, whatever the listing carries.
    const chapters = [
      { id: "c1", title: "Chapter 1", html: CHAPTER_TEXT, kind: "chapter" },
      { id: "c2", title: "Chapter 2", html: CHAPTER_TEXT, kind: "chapter" },
      { id: "fm", title: "Preface", html: CHAPTER_TEXT, kind: "front" },
    ]
    const book = { id: "wrk_1", ownerId: "usr_owner", title: "The Long Road", mode: "full", publishedAt: "2026-10-01T00:00:00.000Z", lastChapterAt: "2026-10-01T00:00:00.000Z", chapters, chapterDates: { c1: "2026-10-01T00:00:00.000Z" } }
    assert.deepEqual(await line(rec("shelf", book)), { kind: "book", who: "Mara", title: "The Long Road", circle: "Tuesday Writers", path: "/books/wrk_1" })
    const later = { ...book, lastChapterAt: "2026-10-30T09:00:00.000Z", chapterDates: { c1: "2026-10-01T00:00:00.000Z", c2: "2026-10-30T09:00:00.000Z", fm: "2026-10-30T09:00:00.000Z" } }
    assert.deepEqual(await line(rec("shelf", later)), { kind: "chapters", who: "Mara", title: "The Long Road", chapters: ["Chapter 2"], circle: "Tuesday Writers", path: "/books/wrk_1" }, "a front-matter page isn't a chapter")
    assert.equal(await line(rec("shelf", { ...book, mode: "unlisted" })), null)
    assert.equal(await line(rec("shelf", { ...later, chapterDates: {} })), null, "no chapter came out then")
    assert.doesNotMatch(JSON.stringify([await line(rec("shelf", later)), await line(rec("shelf", book))]), new RegExp(CHAPTER_TEXT))
    assert.equal(await line({ stream: "notifications", key: "n", at, notification: note("n", "usr_bo", "cheer", "x", at) }), null)
  })

  await test("Chat posts what the owner chose to every chat, through the guarded sender, and a chat that refuses doesn't make the others post twice", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    const chats = [chatsByKind.discord, chatsByKind.slack, chatsByKind.telegram, chatsByKind.json]
    const at = iso("2026-10-30T12:00:00Z")
    const thread: OutboxEvent = { stream: "threads", key: "threads:thr_1@x", at, record: { id: "thr_1", authorId: "usr_cass", title: "Best pens?", state: "visible", createdAt: at } as never }
    const net = internet(() => 204)
    const post = (e: OutboxEvent, cfg: Record<string, string | string[]>, key: string) => deliverChat(e, context(d, "webhook", cfg, key), { send: net.send, resolve })
    // Only the kinds of news the owner chose.
    await post(thread, config(chats, ["joined"]), "webhook/threads:thr_1@x")
    assert.equal(net.wires.length, 0)
    await post(thread, config([]), "webhook/threads:thr_1@x")
    assert.equal(net.wires.length, 0, "no chats")
    await post(thread, config(chats.slice(0, 3)), "webhook/threads:thr_1@x")
    assert.deepEqual(net.wires.map((wire) => new URL(wire.url).hostname), ["discord.com", "hooks.slack.com", "api.telegram.org"])
    assert.deepEqual(net.wires.map((wire) => wire.address), ["162.159.128.233", "52.1.1.1", "149.154.167.220"], "each went to the address that was checked")
    assert.ok(net.wires.every((wire) => wire.method === "POST" && wire.headers["content-type"] === "application/json"))
    assert.match(JSON.parse(String(net.wires[0].body)).content, /\*\*Cass\*\* started a new post on the board: \*Best pens\?\*\.\nhttps:\/\/circle\.example\.org\/groups\/circle\/t\/thr_1/)
    // The second chat refuses: the others still get the line, and the retry posts only to the one that missed it.
    let slackDown = true
    const flaky = internet((wire) => (wire.url.includes("hooks.slack.com") && slackDown ? 500 : 204))
    const attempt = () => deliverChat(thread, context(d, "webhook", config(chats.slice(0, 3)), "webhook/threads:thr_1@x"), { send: flaky.send, resolve })
    await assert.rejects(attempt(), /Slack \(Slack\) is having trouble right now/)
    assert.deepEqual(flaky.wires.map((wire) => new URL(wire.url).hostname), ["discord.com", "hooks.slack.com", "api.telegram.org"])
    slackDown = false
    await attempt()
    assert.deepEqual(flaky.wires.slice(3).map((wire) => new URL(wire.url).hostname), ["hooks.slack.com"], "only Slack was tried again")
    assert.equal((await db.find("accountSecrets", { kind: "chat-sent" })).length, 0, "and nothing is left over")
    // A chat still down an hour after the news lets that line go, and the owner is told, so it holds nothing back after it.
    const down = internet((wire) => (wire.url.includes("hooks.slack.com") ? 500 : 204))
    const anHourOn = { ...d, now: () => Date.parse(at) + 61 * 60 * 1000 }
    const late = deliverChat(thread, context(anHourOn, "webhook", config(chats.slice(0, 3)), "webhook/threads:thr_1@late"), { send: down.send, resolve })
    await assert.rejects(late, (error: Error) => error instanceof GiveUp && error.tellOwner && /Slack/.test(error.message))
    assert.equal((await db.find("accountSecrets", { kind: "chat-sent" })).length, 0)
    // A web hook that points inside is never connected to, and the owner reads why.
    const inside = { ...chatsByKind.json, url: "https://inside.example.com/x" }
    const stand = internet()
    await assert.rejects(deliverChat(thread, context(d, "webhook", config([inside]), "k2"), { send: stand.send, resolve }), /private network/)
    assert.equal(stand.wires.length, 0)
    // The Test button: a line to every chat, and the first one to fail is named.
    const tester = internet(() => 204)
    assert.match(await testChats({ ...d, appId: "webhook", config: config(chats.slice(0, 2)) }, { send: tester.send, resolve }), /all 2 chats/)
    assert.equal(tester.wires.length, 2)
    assert.match(await testChats({ ...d, appId: "webhook", config: config([chats[0]]) }, { send: tester.send, resolve }), /went to Writers/)
    await assert.rejects(testChats({ ...d, appId: "webhook", config: config([chats[0]]) }, { send: internet(() => 404).send, resolve }), /Writers \(Discord\) says that web hook doesn’t exist/)
    await assert.rejects(testChats({ ...d, appId: "webhook", config: config([]) }, { send: tester.send, resolve }), /Add a chat first/)
    assert.ok(chatApp.ready && chatApp.deliver && chatApp.test && chatApp.prepare && chatApp.beforeOn && chatApp.describe)
    await assert.rejects(chatApp.beforeOn!({ ...d, appId: "webhook", config: config([]) }), /Add at least one chat first/)
    await chatApp.beforeOn!({ ...d, appId: "webhook", config: config([chats[0]]) })
    assert.deepEqual(chatApp.streams, ["activity", "threads", "sprints", "sprint-starts", "challenges", "shelf"])
  })

  await test("a chat that has said no for good is given up on with words for the owner, and the others still get the line", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    const at = iso("2026-10-30T12:00:00Z")
    const thread: OutboxEvent = { stream: "threads", key: "threads:thr_1@x", at, record: { id: "thr_1", authorId: "usr_cass", title: "Best pens?", state: "visible", createdAt: at } as never }
    const chats = [chatsByKind.discord, chatsByKind.slack, chatsByKind.telegram]
    const hosts = (wires: { url: string }[]) => wires.map((wire) => new URL(wire.url).hostname)
    // Discord's web hook is gone; Slack and Telegram take the line.
    const gone = internet((wire) => (wire.url.includes("discord.com") ? 404 : 204))
    let refusal: unknown
    try {
      await deliverChat(thread, context(d, "webhook", config(chats), "webhook/threads:thr_1@x"), { send: gone.send, resolve })
    } catch (error) {
      refusal = error
    }
    assert.ok(refusal instanceof GiveUp && refusal.tellOwner, "given up on, with words for the owner, rather than tried again for a day")
    assert.match((refusal as Error).message, /^Writers \(Discord\) says that web hook doesn’t exist any more .*replace the address in Chat\.$/)
    assert.deepEqual(hosts(gone.wires), ["discord.com", "hooks.slack.com", "api.telegram.org"], "the others got it")
    assert.equal((await db.find("accountSecrets", { kind: "chat-sent" })).length, 0, "and nothing is left over")
    // The same for a Telegram refusal, and for an address that now points inside.
    const tokenWrong = internet(() => [401, JSON.stringify({ ok: false, description: "Unauthorized" })])
    await assert.rejects(deliverChat(thread, context(d, "webhook", config([chatsByKind.telegram]), "k1"), { send: tokenWrong.send, resolve }), (error: unknown) => error instanceof GiveUp && error.tellOwner && /bot token isn’t right/.test(error.message))
    // One that is only down for a moment is still tried again, and the one that is gone is told when that one is done.
    let slackDown = true
    const mixed = internet((wire) => (wire.url.includes("discord.com") ? 404 : wire.url.includes("hooks.slack.com") && slackDown ? 500 : 204))
    const attempt = () => deliverChat(thread, context(d, "webhook", config(chats), "webhook/threads:thr_2@x"), { send: mixed.send, resolve })
    await assert.rejects(attempt(), (error: unknown) => error instanceof AppProblem && /Slack \(Slack\) is having trouble right now/.test(error.message))
    slackDown = false
    await assert.rejects(attempt(), (error: unknown) => error instanceof GiveUp && error.tellOwner && /Writers \(Discord\)/.test(error.message))
    assert.deepEqual(hosts(mixed.wires.slice(3)), ["discord.com", "hooks.slack.com"], "Telegram had it already")
    assert.equal((await db.find("accountSecrets", { kind: "chat-sent" })).length, 0)
    // It says whether a chat took the line.
    const fine = internet(() => 204)
    assert.equal(await deliverChat(thread, context(d, "webhook", config([chatsByKind.slack]), "k3"), { send: fine.send, resolve }), true)
    assert.equal(await deliverChat(thread, context(d, "webhook", config([chatsByKind.slack], ["joined"]), "k4"), { send: fine.send, resolve }), undefined, "not news it was asked for")
  })

  await test("through the outbox, a chat whose address is gone tells the owner once and the healthy chat keeps getting every line", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    clock = Date.parse("2026-10-30T12:00:00Z")
    await setApp(d, "webhook", { enabled: true, config: config([chatsByKind.discord, chatsByKind.slack]), userId: "usr_owner" })
    await startOutbox(db, "webhook", new Date(clock))
    let discordGone = true
    const net = internet((wire) => (wire.url.includes("discord.com") && discordGone ? 404 : 204))
    const deliverer: Deliverer = { appId: "webhook", streams: chatApp.streams!, deliver: (e, c) => deliverChat(e, c, { send: net.send, resolve }) }
    const thread = (id: string, at: string) => db.put("threads", { id, authorId: "usr_cass", title: `Post ${id}`, state: "visible", createdAt: at } as never)
    const slackLines = () => net.wires.filter((wire) => wire.url.includes("hooks.slack.com")).map((wire) => JSON.parse(String(wire.body)).text as string)
    await thread("thr_1", iso("2026-10-30T12:00:05Z"))
    await thread("thr_2", iso("2026-10-30T12:00:06Z"))
    await thread("thr_3", iso("2026-10-30T12:00:07Z"))
    clock += 30_000
    quiet()
    try {
      assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 0, skipped: 3, failed: 0 }, "none held; each given up on for the dead chat")
    } finally {
      loud()
    }
    assert.equal(slackLines().length, 3, "Slack got all three, in order")
    assert.match(slackLines().join("\n"), /Post thr_1[\s\S]*Post thr_2[\s\S]*Post thr_3/)
    const marked = await getApp(d, "webhook")
    assert.equal(marked.status, "error")
    assert.match(marked.lastError ?? "", /^Writers \(Discord\) says that web hook doesn’t exist any more/)
    const told = async () => (await db.getAll<Notification>("notifications")).filter((entry) => entry.kind === "apps")
    assert.deepEqual((await told()).map((entry) => entry.userId), ["usr_owner"])
    // Still gone a minute later with another line: Slack gets it, nothing is held, nobody is told a second time.
    await thread("thr_4", iso("2026-10-30T12:00:40Z"))
    clock += 60_000
    quiet()
    try {
      assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 0, skipped: 1, failed: 0 })
    } finally {
      loud()
    }
    assert.equal(slackLines().length, 4)
    assert.equal((await told()).length, 1)
    assert.equal((await getApp(d, "webhook")).status, "error", "still needs attention")
    // Once the address is mended, the next line goes to both and the app is working.
    discordGone = false
    await thread("thr_5", iso("2026-10-30T12:01:40Z"))
    clock += 60_000
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 1, skipped: 0, failed: 0 })
    assert.equal((await getApp(d, "webhook")).status, "ok")
    assert.equal(slackLines().length, 5)
  })

  await test("through the outbox, Chat starts from the moment it's turned on and reads the circle's own records once each", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    clock = Date.parse("2026-10-30T12:00:00Z")
    // Before it's turned on: not sent, ever.
    await db.put("threads", { id: "thr_old", authorId: "usr_bo", title: "Old", state: "visible", createdAt: iso("2026-10-30T11:00:00Z") } as never)
    await db.put("challenges", { id: "chl_old", ownerId: "usr_bo", title: "Old", description: "", goal: { kind: "words", target: 100 }, startsOn: "2026-10-30", endsOn: "2026-11-30", createdAt: iso("2026-10-01T00:00:00Z") } satisfies Challenge)
    await setApp(d, "webhook", { enabled: true, config: config([chatsByKind.discord]), userId: "usr_owner" })
    await startOutbox(db, "webhook", new Date(clock))
    const net = internet(() => 204)
    const deliverer: Deliverer = { appId: "webhook", streams: chatApp.streams!, deliver: (e, c) => deliverChat(e, c, { send: net.send, resolve }) }
    const lines = () => net.wires.map((wire) => JSON.parse(String(wire.body)).content.split("\n")[0] as string)
    clock += 10_000
    assert.deepEqual(await runOutbox(d, { deliverers: [deliverer] }), { delivered: 0, skipped: 0, failed: 0 })
    // Now: a thread, a sprint planned for later, a challenge starting tomorrow, a book, and someone joining.
    await db.put("threads", { id: "thr_1", authorId: "usr_cass", title: "Best pens?", state: "visible", createdAt: iso("2026-10-30T12:00:05Z") } as never)
    await db.put("groupEvents", { id: "evt_1", hostId: "usr_owner", title: "Friday words", description: "", startsAt: iso("2026-10-30T12:30:00Z"), minutes: 25, goingCount: 1, createdAt: iso("2026-10-30T12:00:06Z"), cancelledAt: null } satisfies GroupEvent)
    await db.put("challenges", { id: "chl_1", ownerId: "usr_dee", title: "Novel in a month", description: "", goal: { kind: "words", target: 50000 }, startsOn: "2026-10-31", endsOn: "2026-11-30", createdAt: iso("2026-10-30T12:00:07Z") } satisfies Challenge)
    await db.put("published", { id: "wrk_1", ownerId: "usr_owner", title: "The Long Road", mode: "full", publishedAt: iso("2026-10-30T12:00:08Z"), lastChapterAt: iso("2026-10-30T12:00:08Z"), chapters: [{ id: "c1", title: "One", html: CHAPTER_TEXT, wordCount: 3, kind: "chapter" }], chapterDates: { c1: iso("2026-10-30T12:00:08Z") } } as unknown as PublishedWork)
    await db.put("activity", { id: "act_1", actorId: "usr_eli", kind: "joined", cheers: [], createdAt: iso("2026-10-30T12:00:09Z") } satisfies ActivityEvent)
    clock += 30_000
    const first = await runOutbox(d, { deliverers: [deliverer] })
    assert.equal(first.failed, 0)
    assert.deepEqual(lines().sort(), [
      "**Cass** started a new post on the board: *Best pens?*.",
      "**Eli** joined *Tuesday Writers*.",
      `**Mara** planned a 25-minute sprint, *Friday words*, for <t:${Date.parse("2026-10-30T12:30:00Z") / 1000}:f>.`,
      "**Mara** put a new book on the shelf: *The Long Road*.",
    ].sort())
    // Again, and after a "restart": nothing comes twice.
    await runOutbox(deps(db), { deliverers: [deliverer] })
    assert.equal(net.wires.length, 4)
    // Half an hour later the sprint is starting; at midnight UTC the challenge starts.
    clock = Date.parse("2026-10-30T12:31:00Z")
    await runOutbox(d, { deliverers: [deliverer] })
    assert.equal(lines().filter((entry) => /is starting now/.test(entry)).length, 1)
    clock = Date.parse("2026-10-31T00:00:10Z")
    await runOutbox(d, { deliverers: [deliverer] })
    assert.equal(lines().filter((entry) => /challenge/.test(entry)).length, 1, "the challenge starts when its first day does")
    assert.match(lines().find((entry) => /challenge/.test(entry)) ?? "", /^\*\*Dee\*\*’s challenge \*Novel in a month\* has started: 50,000 words by 2026-11-30\.$/)
    assert.ok(!lines().some((entry) => /Old/.test(entry)), "nothing from before it was turned on")
    // A chapter added to the book later is a new line for the same book, once.
    await db.put("published", { id: "wrk_1", ownerId: "usr_owner", title: "The Long Road", mode: "full", publishedAt: iso("2026-10-30T12:00:08Z"), lastChapterAt: iso("2026-10-31T00:05:00Z"), chapters: [{ id: "c1", title: "One", html: CHAPTER_TEXT, wordCount: 3, kind: "chapter" }, { id: "c2", title: "Two", html: CHAPTER_TEXT, wordCount: 3, kind: "chapter" }], chapterDates: { c1: iso("2026-10-30T12:00:08Z"), c2: iso("2026-10-31T00:05:00Z") } } as unknown as PublishedWork)
    clock = Date.parse("2026-10-31T00:06:00Z")
    await runOutbox(d, { deliverers: [deliverer] })
    await runOutbox(d, { deliverers: [deliverer] })
    assert.ok(lines().includes("**Mara** added *Two* to *The Long Road*."))
    assert.equal(lines().filter((entry) => /added \*Two\*/.test(entry)).length, 1)
    assert.doesNotMatch(JSON.stringify(net.wires.map((wire) => String(wire.body))), new RegExp(CHAPTER_TEXT))
  })

  /* ---------- "Ascrivia was updated" ---------------------------------------------------------------- */

  await test("a newer version brings everyone one note, once; the first start, the same version and a rollback bring none", async () => {
    const db = createMemoryDb()
    await seed(db)
    await db.put("users", person("usr_gone", "Gone", { deletionScheduledFor: "2026-11-20T00:00:00.000Z" }))
    const d = deps(db)
    assert.deepEqual(await noteVersion(d, "0.4.0"), { kind: "first" }, "a brand-new circle was not updated")
    assert.equal((await db.getAll<Notification>("notifications")).length, 0)
    assert.equal((await db.get<{ id: string; version: string }>("accountSecrets", VERSION_ID))?.version, "0.4.0")
    assert.deepEqual(await noteVersion(d, "0.4.0"), { kind: "same" })
    assert.deepEqual(await noteVersion(d, "dev"), { kind: "unknown" })
    assert.deepEqual(await noteVersion(d, ""), { kind: "unknown" })
    assert.deepEqual(await noteVersion(d, undefined), { kind: "unknown" })
    clock = Date.parse("2026-11-02T09:00:00Z")
    assert.deepEqual(await noteVersion(d, "0.5.0"), { kind: "updated", from: "0.4.0", told: 5 })
    const notes = await db.getAll<Notification>("notifications")
    assert.deepEqual(notes.map((entry) => entry.userId).sort(), ["usr_bo", "usr_cass", "usr_dee", "usr_eli", "usr_owner"], "everyone in the circle, not its own account or someone leaving")
    const bo = notes.find((entry) => entry.userId === "usr_bo")!
    assert.deepEqual(bo, {
      id: "ntf_updated_0.5.0_usr_bo",
      userId: "usr_bo",
      kind: "updated",
      actorId: HOUSE_USER_ID,
      targetId: "0.5.0",
      label: "says Ascrivia was updated to 0.5.0. See what’s new.",
      link: "/settings?tab=about",
      read: false,
      createdAt: new Date(clock).toISOString(),
    })
    assert.equal(notificationLine("Tuesday Writers", bo), "Tuesday Writers says Ascrivia was updated to 0.5.0. See what’s new.")
    assert.equal((await db.get<{ id: string; version: string }>("accountSecrets", VERSION_ID))?.version, "0.5.0")
    // Started again on the same version, or run again after halfway: nobody is told twice, and a note someone read stays read.
    assert.deepEqual(await noteVersion(d, "0.5.0"), { kind: "same" })
    await db.put("notifications", { ...bo, read: true })
    await db.put("accountSecrets", { id: VERSION_ID, version: "0.4.0", at: new Date(clock).toISOString() } as never)
    assert.deepEqual(await noteVersion(d, "v0.5.0"), { kind: "updated", from: "0.4.0", told: 0 })
    assert.equal((await db.get<Notification>("notifications", bo.id))?.read, true)
    // Going back is recorded without a note; going forward again is told.
    assert.deepEqual(await noteVersion(d, "0.4.2"), { kind: "rollback" })
    assert.equal((await db.getAll<Notification>("notifications")).length, 5)
    assert.deepEqual(await noteVersion(d, "0.5.1"), { kind: "updated", from: "0.4.2", told: 5 })
    // Only the newest version's note waits: the 0.5.0 ones nobody had read are read now.
    const after = await db.getAll<Notification>("notifications")
    assert.deepEqual(after.filter((entry) => !entry.read).map((entry) => entry.targetId), ["0.5.1", "0.5.1", "0.5.1", "0.5.1", "0.5.1"])
    assert.equal(compareVersions("0.10.0", "0.9.9")! > 0, true, "numbers, not text")
    assert.equal(compareVersions("1.0.0", "1.0.0-beta"), 0)
    assert.equal(compareVersions("v2.0.0", "1.9.9")! > 0, true)
    assert.equal(compareVersions("dev", "1.0.0"), null)
    assert.equal(updateNotification("1.0.0", "u", new Date(0)).id, "ntf_updated_1.0.0_u")
  })

  await test("the update note reaches Email me never, push for those who turned it on, and Lucy and the bell for everyone", async () => {
    assert.ok(LUCY_KINDS.has("updated"))
    assert.ok(!Object.values(CHOICE_KINDS).flat().includes("updated"))
    assert.equal(notificationHref({ kind: "updated", targetId: "0.5.0", link: undefined }, "x"), "/settings?tab=about")
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    await turnOnEmailMe(d)
    await chooses(d, "usr_bo", { mode: "instant" })
    const fake = resend()
    await deliverNotification(event(updateNotification("0.5.0", "usr_bo", new Date(clock))), context(d, "email-notifications"), fake.sender)
    assert.equal(fake.sent.length, 0)
  })

  /* ---------- what's new, from the CHANGELOG -------------------------------------------------------- */

  await test("the CHANGELOG is cut to the running version's section and a few plain lines", () => {
    const sample = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "### Added",
      "- A new thing for **everyone**. It does more than one thing, and this second sentence is left out.",
      "- Another [linked](https://x.example) thing that is `plain` in the end.",
      "### Fixed",
      "- A fix that carries on",
      "  to a second line.",
      "### Added",
      "- A second Added heading in the same section.",
      "",
      "## [0.4.0] - 2026-03-01",
      "",
      "### Added",
      "- Old thing.",
      "",
    ].join("\n")
    const sections = parseChangelog(sample)
    assert.deepEqual(sections.map((section) => [section.version, section.date]), [["Unreleased", null], ["0.4.0", "2026-03-01"]])
    assert.deepEqual(sectionFor(sections, "0.4.0")?.groups[0].items, ["Old thing."])
    assert.equal(sectionFor(sections, "v0.4.0")?.version, "0.4.0")
    assert.equal(sectionFor(sections, "0.9.9"), null)
    assert.equal(sectionFor(sections, ""), null)
    const short = shortened(sections[0])
    assert.deepEqual(short.groups, [
      { title: "Added", items: ["A new thing for everyone.", "Another linked thing that is plain in the end.", "A second Added heading in the same section."] },
      { title: "Fixed", items: ["A fix that carries on to a second line."] },
    ])
    assert.equal(short.omitted, 0)
    assert.equal(shortened(sections[0], 1).omitted, 3, "cut to the limit, and says how many it left out")
    assert.equal(shortened(sections[0], 1).groups.length, 1)
    // One from each group in turn: with room for two, the second is the other group's, not the first group's second.
    assert.deepEqual(shortened(sections[0], 2).groups.map((group) => [group.title, group.items.length]), [["Added", 1], ["Fixed", 1]])
    assert.ok(firstSentence("x".repeat(500)).length <= 220)
    assert.match(firstSentence("Short one. Then another."), /^Short one\. Then another\.$/, "a very short first sentence isn't all there is")
    // The real file parses, has a section for package.json's version, and its newest section is short enough to show.
    const real = parseChangelog(readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8"))
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }
    assert.ok(sectionFor(real, version), `CHANGELOG.md has no section for ${version}`)
    assert.equal(new Set(real[0].groups.map((group) => group.title)).size, real[0].groups.length, "a heading that comes twice is one group")
    const top = shortened(real[0])
    assert.equal(top.groups.length, real[0].groups.length, "every group is heard, not only the first")
    assert.ok(top.groups.flatMap((group) => group.items).every((item) => item.length <= 220))
    assert.ok(top.groups.flatMap((group) => group.items).length <= 8)
  })

  /* ---------- the apps are ready, and say what they send -------------------------------------------- */

  await test("the four notification apps are built, on their schedules, and say they never send chapter text", () => {
    assert.ok(emailNotificationsApp.ready && recapApp.ready && pushApp.ready && chatApp.ready)
    assert.equal(appDef("email-notifications").schedule?.cron, "5 * * * *")
    assert.equal(appDef("weekly-recap").schedule?.cron, "10 * * * *")
    assert.ok(emailNotificationsApp.deliver && emailNotificationsApp.run && recapApp.run && pushApp.deliver && chatApp.deliver)
    assert.deepEqual(emailNotificationsApp.streams ?? ["notifications"], ["notifications"])
    for (const id of ["email-notifications", "webhook"] as const) assert.match(appDef(id).sends, /Never chapter text/)
    assert.doesNotMatch(JSON.stringify([appDef("push"), appDef("webhook"), appDef("email-notifications"), appDef("weekly-recap")]), /\bAI\b|OpenAI|Anthropic|Claude|machine learning/)
  })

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
