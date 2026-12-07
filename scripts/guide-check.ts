// Checks the first-run guide on the desk without a web server, Docker or a browser: which steps an owner and
// a member get, when each is done (from real state where there is some, from a mark the server keeps where
// there isn't), when the guide shows and when it goes away, that hiding it persists per writer, that the
// server only keeps what the guide knows, and the words about how paying for a circle on Railway works
// (their numbers are lib/hosting.ts's, and a quiet circle's $2 to $3 is only ever the usage inside the $5).
// Run with `npm run test:guide`.

import assert from "node:assert/strict"
import { APP_IDS } from "../lib/apps/registry"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { HOUSE_USER_ID } from "../lib/community/groups"
import {
  costsAsOf,
  costsExplainer,
  elsewhereLine,
  GUIDE_MARKS,
  GUIDE_STEP_IDS,
  guideProgress,
  guideShows,
  guideSteps,
  HEAR_APPS,
  isGuideMark,
  MARK_ON_OPEN,
  memberCostsParagraph,
  memberPaysLine,
  VISIT_MARKS,
  type GuideFacts,
  type GuideReply,
} from "../lib/getting-started"
import { RAILWAY_PAGES, RAILWAY_PLANS, RAILWAY_PRICES_CHECKED, RAILWAY_PRICING_PAGE, RAILWAY_TRIAL } from "../lib/hosting"
import { SETTINGS_HREF } from "../lib/settings-links"
import { readGuide, saveGuide, type GuideDeps, type GuideRecord } from "../lib/server/getting-started"
import { deriveSecret } from "../lib/server/stack"
import { SECTIONS } from "../components/settings/sections"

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
const RAILWAY_ENV = { RAILWAY_PUBLIC_DOMAIN: "tuesday.up.railway.app", RAILWAY_PROJECT_ID: "proj-1", RAILWAY_ENVIRONMENT_ID: "env-1", RAILWAY_SERVICE_ID: "svc-1" }
const EMAIL_ENV = { RESEND_API_KEY: "re_serverkey1234567890", EMAIL_FROM: "circle@example.org" }

const NO_FACTS: GuideFacts = { railwayConnected: false, invited: false, appsOn: [], mineOn: [], posted: false }
const reply = (over: Omit<Partial<GuideReply>, "facts"> & { facts?: Partial<GuideFacts> } = {}): GuideReply => ({
  hidden: false,
  marks: [],
  platform: "railway",
  role: "owner",
  owner: "Mara",
  ...over,
  facts: { ...NO_FACTS, ...over.facts },
})
const steps = (over: Parameters<typeof reply>[0] = {}, hasProject = false) => guideSteps({ reply: reply(over), circleName: "Tuesday Writers", hasProject })
const ids = (list: { id: string }[]) => list.map((step) => step.id)
const stepOf = (list: ReturnType<typeof steps>, id: string) => {
  const step = list.find((entry) => entry.id === id)
  assert.ok(step, `no ${id} step in ${ids(list).join(", ")}`)
  return step
}

async function main() {
  const spoken = { ...console }

  /* ---------- the owner's steps ------------------------------------------------------------------------ */

  await test("an owner on Railway gets the six steps, in order, and the spare keys are already done", () => {
    const list = steps()
    assert.deepEqual(ids(list), ["keys", "costs", "invite", "apps", "write", "look"])
    assert.equal(stepOf(list, "keys").done, true)
    assert.deepEqual(
      list.map((step) => step.optional),
      [false, false, false, true, false, true],
      "Choose your apps and Make it yours are the optional ones",
    )
  })

  await test("the first undone step is the one the screen makes prominent, and for a new Railway owner it is how paying works", () => {
    const progress = guideProgress(steps())
    assert.equal(progress.next?.id, "costs")
    assert.equal(progress.done, 1)
    assert.equal(progress.total, 6)
    assert.equal(stepOf(steps(), "costs").href, null, "it opens the explainer rather than going to a page")
  })

  await test("how paying works is done once it's read (Got it) or Railway is connected, and neither is needed off Railway", () => {
    assert.equal(stepOf(steps(), "costs").done, false)
    assert.equal(stepOf(steps({ marks: ["costs"] }), "costs").done, true)
    assert.equal(stepOf(steps({ facts: { railwayConnected: true } }), "costs").done, true)
    assert.equal(stepOf(steps({ marks: ["usage"] }), "costs").done, false, "only having seen Usage's panel open doesn't count as reading it")
    for (const platform of ["compose", "server"] as const) {
      assert.deepEqual(ids(steps({ platform })), ["keys", "invite", "apps", "write", "look"], `${platform} drops the cost step`)
    }
  })

  await test("inviting is done when an invite link exists or a friend has joined, and writing when there is a project", () => {
    assert.equal(stepOf(steps(), "invite").done, false)
    assert.equal(stepOf(steps({ facts: { invited: true } }), "invite").done, true)
    assert.equal(stepOf(steps(), "invite").href, "/settings?tab=people")
    assert.equal(stepOf(steps(), "write").done, false)
    assert.equal(stepOf(steps({}, true), "write").done, true)
    assert.equal(stepOf(steps(), "write").href, "/new")
  })

  await test("choosing apps is done once visited or any app is on; making it yours once Appearance was visited", () => {
    assert.equal(stepOf(steps(), "apps").done, false)
    assert.equal(stepOf(steps({ marks: ["apps"] }), "apps").done, true)
    assert.equal(stepOf(steps({ facts: { appsOn: ["email"] } }), "apps").done, true)
    assert.equal(stepOf(steps(), "apps").href, "/settings?tab=apps")
    assert.equal(stepOf(steps(), "look").done, false)
    assert.equal(stepOf(steps({ marks: ["look"] }), "look").done, true)
    assert.equal(stepOf(steps(), "look").href, "/settings?tab=appearance")
  })

  /* ---------- a member's steps ------------------------------------------------------------------------- */

  await test("a member gets four steps: write, say hello to the circle, find the shelf, and choose how to hear about things", () => {
    const list = steps({ role: null })
    assert.deepEqual(ids(list), ["write", "hello", "shelf", "hear"])
    assert.equal(stepOf(list, "write").title, "Start writing: it’s private until you share it.")
    assert.equal(stepOf(list, "hello").title, "Say hello to Tuesday Writers.")
    assert.equal(stepOf(list, "hello").href, "/community")
    assert.equal(stepOf(list, "shelf").href, "/library")
    assert.equal(stepOf(list, "hear").optional, true)
    assert.ok(list.filter((step) => step.id !== "hear").every((step) => !step.optional))
  })

  await test("a co-owner gets the member's steps: they don't pay Railway either", () => {
    assert.deepEqual(ids(steps({ role: "admin" })), ["write", "hello", "shelf", "hear"])
  })

  await test("a member has said hello once they post, or open the board; found the shelf once they open the library", () => {
    const base = { role: null } as const
    assert.equal(stepOf(steps({ ...base }), "hello").done, false)
    assert.equal(stepOf(steps({ ...base, facts: { posted: true } }), "hello").done, true)
    assert.equal(stepOf(steps({ ...base, marks: ["hello"] }), "hello").done, true)
    assert.equal(stepOf(steps({ ...base }), "shelf").done, false)
    assert.equal(stepOf(steps({ ...base, marks: ["shelf"] }), "shelf").done, true)
  })

  await test("how you hear about things names the personal apps the owner made available, and falls back to Appearance", () => {
    const none = stepOf(steps({ role: null }), "hear")
    assert.equal(none.href, "/settings?tab=appearance")
    assert.doesNotMatch(none.why, /Email me/)
    const some = stepOf(steps({ role: null, facts: { appsOn: ["email", "email-notifications", "push", "kindle"] } }), "hear")
    assert.equal(some.href, "/settings?tab=apps")
    assert.match(some.why, /Email me/)
    assert.match(some.why, /Phone and browser notifications/)
    assert.doesNotMatch(some.why, /Kindle/, "only the two the step names")
    const one = stepOf(steps({ role: null, facts: { appsOn: ["push"] } }), "hear")
    assert.match(one.why, /Phone and browser notifications/)
    assert.doesNotMatch(one.why, /Email me/)
  })

  await test("how you hear is done when one of those apps is on for the writer, or the step was visited", () => {
    assert.equal(stepOf(steps({ role: null, facts: { appsOn: ["push"] } }), "hear").done, false)
    assert.equal(stepOf(steps({ role: null, facts: { appsOn: ["push"], mineOn: ["push"] } }), "hear").done, true)
    assert.equal(stepOf(steps({ role: null, facts: { appsOn: ["kindle"], mineOn: ["kindle"] } }), "hear").done, false, "a Kindle address isn't hearing about things")
    assert.equal(stepOf(steps({ role: null, facts: { appsOn: ["push"] }, marks: ["hear"] }), "hear").done, true)
    // With nothing to turn on, the step points at Appearance, and opening Appearance is what does it.
    assert.equal(stepOf(steps({ role: null, marks: ["look"] }), "hear").done, true)
    assert.equal(stepOf(steps({ role: null, marks: ["hear"] }), "hear").done, false, "opening Apps doesn't count for a look")
    // Opening Appearance to change the theme isn't choosing how you hear about things.
    assert.equal(stepOf(steps({ role: null, facts: { appsOn: ["push"] }, marks: ["look"] }), "hear").done, false)
  })

  await test("members are told who pays, with the owner's name when it's easy to get", () => {
    assert.equal(memberPaysLine("Tuesday Writers", "Mara"), "Mara runs Tuesday Writers and pays for it. You don’t pay anything.")
    const nameless = memberPaysLine("Tuesday Writers", null)
    assert.match(nameless, /You don’t pay anything\.$/)
    assert.doesNotMatch(nameless, /null|undefined/)
  })

  await test("off Railway the owner is told where the circle runs, in one line, and on Railway nothing extra", () => {
    assert.equal(elsewhereLine("compose", true), "Your circle runs on this computer, so only people who can reach it can join.")
    assert.match(elsewhereLine("compose", false) ?? "", /not on Railway/)
    assert.match(elsewhereLine("server", false) ?? "", /not on Railway/)
    assert.equal(elsewhereLine("railway", false), null)
    assert.equal(elsewhereLine("railway", true), null)
  })

  /* ---------- when the guide shows --------------------------------------------------------------------- */

  await test("the guide shows until every step is done or the writer hides it, and comes back when asked", () => {
    const fresh = steps()
    assert.equal(guideShows(reply(), fresh), true)
    assert.equal(guideShows(reply({ hidden: true }), fresh), false, "hidden")
    assert.equal(guideShows(reply({ hidden: true }), fresh, true), true, "asked for it back")
    const everything = steps(
      { marks: ["costs", "apps", "look"], facts: { invited: true, railwayConnected: true } },
      true,
    )
    assert.equal(guideProgress(everything).complete, true)
    assert.equal(guideProgress(everything).next, null)
    assert.equal(guideShows(reply(), everything), false, "every step done")
    assert.equal(guideShows(reply(), everything, true), true, "asked for it back, even finished")
  })

  await test("the optional steps count: a guide with only optional steps left stays until they're done or it's hidden", () => {
    const almost = steps({ marks: ["costs"], facts: { invited: true } }, true)
    assert.deepEqual(almost.filter((step) => !step.done).map((step) => step.id), ["apps", "look"])
    assert.equal(guideShows(reply(), almost), true)
  })

  await test("every mark the screen can send is one the server accepts, and every step has a way to be done", () => {
    for (const id of GUIDE_STEP_IDS) assert.ok(isGuideMark(id), id)
    assert.ok(isGuideMark("usage"))
    for (const bad of ["", "hidden", "__proto__", 4, null, undefined, {}]) assert.equal(isGuideMark(bad), false, String(bad))
    for (const id of MARK_ON_OPEN) assert.ok(isGuideMark(id), id)
    for (const [section, marks] of Object.entries(VISIT_MARKS)) {
      assert.ok(SECTIONS.some((entry) => entry.id === section), `Settings has a ${section} section`)
      for (const mark of marks) assert.ok(isGuideMark(mark), mark)
    }
    assert.equal(SETTINGS_HREF.includes("appearance"), true)
    // Steps with nothing real to read are the ones a visit marks.
    for (const id of ["apps", "look", "hello", "shelf", "hear"] as const) assert.ok(MARK_ON_OPEN.includes(id), id)
    assert.ok(HEAR_APPS.every((id) => APP_IDS.includes(id)))
    assert.equal(GUIDE_MARKS.length, GUIDE_STEP_IDS.length + 1)
  })

  /* ---------- how paying for a circle on Railway works ------------------------------------------------- */

  await test("the explainer has the seven points in the order an owner needs them", () => {
    const points = costsExplainer("Tuesday Writers")
    assert.deepEqual(
      points.map((point) => point.id),
      ["free", "trial", "plans", "choose", "limit", "usage", "chip"],
    )
    assert.match(points[0].body, /Railway runs Tuesday Writers in your own account, and anything there is to pay is billed to you, the owner/)
    assert.match(points[0].body, /Nobody else pays anything unless you ask them to chip in/)
  })

  await test("the explainer's numbers are lib/hosting.ts's, and a quiet circle's $2 to $3 is only the usage inside the $5", () => {
    const text = costsExplainer("Tuesday Writers").map((point) => `${point.title} ${point.body}`).join("\n")
    assert.match(text, new RegExp(`${RAILWAY_TRIAL.days} days or \\$${RAILWAY_TRIAL.credit} of credit, whichever comes first`))
    assert.match(text, new RegExp(`\\$${RAILWAY_PLANS.hobby.price} a month and includes \\$${RAILWAY_PLANS.hobby.included} of usage`))
    assert.match(text, /a quiet circle uses about \$2 to \$3\./)
    assert.match(text, /the bill is usually just the \$5/)
    assert.match(text, /A busy circle can go a little over, and you pay the difference/)
    assert.doesNotMatch(text, /costs? (about )?\$2/i, "the circle never costs $2 to $3 a month")
    assert.doesNotMatch(text, /\$2 (to|–|-) ?\$?3 a month/, "that's usage, not the bill")
    // Nothing about a plan or price that isn't Railway's Free ($5 included), Hobby ($5, $5 included) or the trial.
    const prices = new Set(text.match(/\$\d+/g))
    assert.deepEqual([...prices].sort(), ["$10", "$2", "$3", "$5"])
    assert.equal(RAILWAY_PLANS.free.included, 5)
    const plans = costsExplainer("Tuesday Writers").find((point) => point.id === "plans")!
    assert.match(plans.title, /After that, Railway’s Free plan covers a quiet circle/)
    assert.match(plans.body, /It includes \$5 of usage a month with no card/)
    assert.match(plans.body, /A month that goes past it stops the circle until the next one/)
    assert.match(plans.body, /Free gives the database 0\.5 GB and no address of your own/)
    assert.match(plans.body, /it adds your own address, up to 5 GB, and a circle that stays on/)
  })

  await test("the explainer says when Railway's numbers were checked, and links to Railway's pricing page for what's current", () => {
    assert.match(costsAsOf.text, new RegExp(`as of ${RAILWAY_PRICES_CHECKED}, when this was written`))
    assert.match(costsAsOf.text, /check its pricing page for what it offers now/)
    assert.equal(costsAsOf.link.href, RAILWAY_PRICING_PAGE)
    assert.equal(RAILWAY_PRICING_PAGE, "https://railway.com/pricing")
  })

  await test("the explainer says what happens when the trial ends in the docs' words, and links to Railway's pages", () => {
    const points = costsExplainer("Tuesday Writers")
    const choose = points.find((point) => point.id === "choose")!
    assert.match(choose.title, /Before the trial ends, choose a plan in Railway/)
    assert.match(choose.body, /Railway doesn’t choose one for you/)
    assert.match(choose.body, /it stops the circle’s services, the address stops answering/)
    assert.match(choose.body, /Railway deletes a stopped trial’s data 30 days later/)
    assert.match(choose.body, /choose Free \(no card\) or Hobby \(with a card\), then redeploy the services/)
    assert.match(points.find((point) => point.id === "limit")!.title, /On Hobby, set a spending limit/)
    assert.equal(choose.link?.href, RAILWAY_PAGES.upgrade)
    assert.equal(points.find((point) => point.id === "limit")?.link?.href, RAILWAY_PAGES.usage)
    assert.match(points.find((point) => point.id === "limit")!.body, /set it well above what the circle normally costs/)
    const own = costsExplainer("Tuesday Writers", { pages: { usage: "https://railway.com/project/p1/usage", upgrade: "https://railway.com/upgrade/p1" } })
    assert.equal(own.find((point) => point.id === "choose")?.link?.href, "https://railway.com/upgrade/p1", "a circle that knows its project links to it")
  })

  await test("the explainer points at Usage and Circle, and reads 'this page' when it's on the Usage page", () => {
    const elsewhere = costsExplainer("Tuesday Writers").find((point) => point.id === "usage")!
    assert.match(elsewhere.body, /^Settings → Usage shows what Tuesday Writers is using once you connect Railway/)
    assert.match(elsewhere.body, /Lucy tells you when the trial is ending, the bill is heading over the plan, or the disk is filling/)
    assert.match(elsewhere.body, /never your card or billing details/)
    const here = costsExplainer("Tuesday Writers", { onUsagePage: true }).find((point) => point.id === "usage")!
    assert.match(here.body, /^This page shows what Tuesday Writers is using/)
    assert.match(costsExplainer("Tuesday Writers").find((point) => point.id === "chip")!.body, /Settings → Circle has a note.*Usage shows each writer’s share/)
  })

  await test("a co-owner or member gets one paragraph, with the owner's name when it's known", () => {
    const named = memberCostsParagraph("Tuesday Writers", "Mara")
    assert.match(named, /^Mara runs Tuesday Writers on Railway and pays Railway for it\./)
    assert.match(named, /you don’t pay anything unless Mara asks the friends to chip in/)
    const unnamed = memberCostsParagraph("Tuesday Writers", null)
    assert.match(unnamed, /^The owner runs Tuesday Writers on Railway/)
    assert.match(unnamed, /unless the owner asks the friends to chip in/)
    assert.doesNotMatch(unnamed, /null|undefined/)
    assert.equal(named.split("\n").length, 1)
  })

  await test("every string the guide shows uses curly apostrophes", () => {
    const all = [
      ...steps().flatMap((step) => [step.title, step.why, step.button]),
      ...steps({ role: null, facts: { appsOn: ["email-notifications", "push"] } }).flatMap((step) => [step.title, step.why, step.button]),
      ...costsExplainer("Tuesday Writers").flatMap((point) => [point.title, point.body]),
      costsAsOf.text,
      costsAsOf.link.label,
      memberPaysLine("Tuesday Writers", "Mara"),
      memberPaysLine("Tuesday Writers", null),
      memberCostsParagraph("Tuesday Writers", "Mara"),
      elsewhereLine("server", false) ?? "",
    ]
    for (const text of all) assert.doesNotMatch(text, /'/, text)
  })

  /* ---------- what the server keeps and tells ---------------------------------------------------------- */

  const user = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, handle: name.toLowerCase(), displayName: name, createdAt: "2026-01-01T00:00:00.000Z", ...over })
  const seed = async (db: CloudDb) => {
    await db.put("users", user("usr_owner", "Mara") as never)
    await db.put("users", user("usr_member", "Bo") as never)
    await db.put("users", user("usr_other", "Cass") as never)
    await db.put("users", { ...user(HOUSE_USER_ID, "Tuesday Writers"), house: true } as never)
    await db.put("siteRoles", { id: "usr_owner", userId: "usr_owner", role: "owner", grantedBy: null, grantedAt: "2026-01-01T00:00:00.000Z" } as never)
  }
  let clock = Date.parse("2026-10-30T12:00:00Z")
  const deps = (db: CloudDb, over: Partial<GuideDeps> = {}): GuideDeps => ({
    db,
    keyHex: deriveSecret("apps", SECRET),
    emailKeyHex: deriveSecret("email-config", SECRET),
    railwayKeyHex: deriveSecret("railway-access", SECRET),
    env: RAILWAY_ENV,
    adminIds: [],
    now: () => clock,
    ...over,
  })
  const OWNER = { userId: "usr_owner", role: "owner" as const }
  const MEMBER = { userId: "usr_member", role: null }
  const okOf = <T extends { ok: boolean }>(result: T) => {
    assert.ok(result.ok, JSON.stringify(result))
    return result as Extract<T, { ok: true }>
  }

  await test("a writer who has done nothing has no record, and sees an unhidden guide with no marks", async () => {
    const db = createMemoryDb()
    await seed(db)
    const guide = await readGuide(deps(db), MEMBER)
    assert.equal(guide.hidden, false)
    assert.deepEqual(guide.marks, [])
    assert.equal(await db.count("gettingStarted"), 0)
  })

  await test("hiding the guide is kept for that writer, wherever they sign in, and showing it again is too", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    assert.equal(okOf(await saveGuide(d, "usr_member", { hidden: true })).hidden, true)
    // A second device is a fresh read of the same record.
    assert.equal((await readGuide(d, MEMBER)).hidden, true)
    assert.equal((await readGuide(deps(db), MEMBER)).hidden, true)
    // Nobody else's guide is hidden.
    assert.equal((await readGuide(d, OWNER)).hidden, false)
    assert.equal((await readGuide(d, { userId: "usr_other", role: null })).hidden, false)
    assert.equal(okOf(await saveGuide(d, "usr_member", { hidden: false })).hidden, false)
    assert.equal((await readGuide(d, MEMBER)).hidden, false)
    // And the shown/hidden answer is what makes the guide show.
    const hidden = reply({ hidden: (await readGuide(d, MEMBER)).hidden })
    assert.equal(guideShows(hidden, steps({ role: null })), true)
  })

  await test("marks add up, repeat harmlessly, and stay with the writer; hiding keeps them and marking keeps hidden", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    okOf(await saveGuide(d, "usr_owner", { mark: ["costs"] }))
    okOf(await saveGuide(d, "usr_owner", { mark: "apps" }))
    okOf(await saveGuide(d, "usr_owner", { mark: ["costs", "look"] }))
    assert.deepEqual((await readGuide(d, OWNER)).marks.sort(), ["apps", "costs", "look"])
    okOf(await saveGuide(d, "usr_owner", { hidden: true }))
    assert.deepEqual((await readGuide(d, OWNER)).marks.sort(), ["apps", "costs", "look"])
    okOf(await saveGuide(d, "usr_owner", { mark: ["usage"] }))
    const after = await readGuide(d, OWNER)
    assert.equal(after.hidden, true)
    assert.ok(after.marks.includes("usage"))
    assert.deepEqual((await readGuide(d, MEMBER)).marks, [], "another writer's marks are their own")
    assert.equal(await db.count("gettingStarted"), 1)
  })

  await test("only the guide's own marks and a true/false hidden are accepted, and nothing is saved from a refused request", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    for (const body of [{ hidden: "yes" }, { hidden: 1 }, { mark: "everything" }, { mark: ["costs", "bogus"] }, { mark: [1] }, { mark: { 0: "costs" } }, { mark: Array(13).fill("costs") }]) {
      const result = await saveGuide(d, "usr_member", body as Record<string, unknown>)
      assert.equal(result.ok, false, JSON.stringify(body))
      if (!result.ok) {
        assert.equal(result.status, 400)
        assert.doesNotMatch(result.message, /bogus|everything/)
      }
    }
    assert.equal(await db.count("gettingStarted"), 0)
    // Extra fields are ignored rather than stored.
    okOf(await saveGuide(d, "usr_member", { mark: ["shelf"], role: "owner", userId: "usr_owner", marks: ["costs"] }))
    const record = await db.get<GuideRecord & Record<string, unknown>>("gettingStarted", "usr_member")
    assert.deepEqual(Object.keys(record ?? {}).sort(), ["hidden", "id", "marks", "updatedAt"])
    assert.deepEqual(record?.marks, ["shelf"])
    // A record from an older or odd version can't put an unknown mark on the screen.
    await db.put("gettingStarted", { id: "usr_other", hidden: false, marks: ["shelf", "mystery"], updatedAt: "" } as never)
    assert.deepEqual((await readGuide(d, { userId: "usr_other", role: null })).marks, ["shelf"])
  })

  await test("the owner's facts: an invite link, a friend who joined, Railway connected, the apps that are on", async () => {
    const db = createMemoryDb()
    await seed(db)
    // Only the house account and the owner and one other so far.
    const d = deps(db, { env: { ...RAILWAY_ENV, ...EMAIL_ENV } })
    await db.delete("users", "usr_member")
    await db.delete("users", "usr_other")
    let guide = await readGuide(d, OWNER)
    assert.equal(guide.platform, "railway")
    assert.equal(guide.role, "owner")
    assert.equal(guide.owner, "Mara")
    assert.equal(guide.facts.invited, false, "nobody invited, nobody else is here")
    assert.equal(guide.facts.railwayConnected, false)
    assert.deepEqual(guide.facts.appsOn, ["email"], "email is on because the server has a Resend key")
    // An invite link.
    await db.put("groupInvites", { id: "code1", createdBy: "usr_owner", createdAt: "2026-10-30T00:00:00.000Z", expiresAt: null, maxUses: 5, uses: 0, revokedAt: null, revision: 0 } as never)
    assert.equal((await readGuide(d, OWNER)).facts.invited, true)
    await db.delete("groupInvites", "code1")
    assert.equal((await readGuide(d, OWNER)).facts.invited, false)
    // A friend joined.
    await db.put("users", user("usr_member", "Bo") as never)
    assert.equal((await readGuide(d, OWNER)).facts.invited, true)
    // Railway connected (the record Settings → Usage keeps).
    await db.put("accountSecrets", { id: "railway", status: "connected", method: "token", lastError: null, oauthRefused: false, projectName: "Tuesday Writers", connectedBy: "usr_owner", connectedAt: "2026-10-30T00:00:00.000Z", sealed: null, updatedAt: "" } as never)
    guide = await readGuide(d, OWNER)
    assert.equal(guide.facts.railwayConnected, true)
    await db.put("accountSecrets", { id: "railway", status: "error", method: "token", lastError: "lost", oauthRefused: false, projectName: null, connectedBy: null, connectedAt: null, sealed: null, updatedAt: "" } as never)
    assert.equal((await readGuide(d, OWNER)).facts.railwayConnected, false, "a lost connection isn't a connected one")
    // The whole thing, as the screen takes it.
    const connected = { ...guide, facts: { ...guide.facts } }
    assert.equal(stepOf(guideSteps({ reply: connected, circleName: "Tuesday Writers", hasProject: true }), "costs").done, true)
  })

  await test("a member's facts: the owner's name, the apps they can turn on, the ones they did, and whether they posted", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db, { env: { ...RAILWAY_ENV, ...EMAIL_ENV } })
    await db.put("apps", { id: "push", enabled: true, sealed: null, status: "ok", lastError: null, lastRunAt: null, updatedAt: "", updatedBy: null } as never)
    await db.put("apps", { id: "email-notifications", enabled: true, sealed: null, status: "ok", lastError: null, lastRunAt: null, updatedAt: "", updatedBy: null } as never)
    let guide = await readGuide(d, MEMBER)
    assert.equal(guide.owner, "Mara")
    assert.equal(guide.role, null)
    assert.deepEqual([...guide.facts.appsOn].sort(), ["email", "email-notifications", "push"])
    assert.deepEqual(guide.facts.mineOn, [])
    assert.equal(guide.facts.posted, false)
    assert.equal(guide.facts.railwayConnected, false, "only the owner's guide asks Railway")
    assert.equal(guide.facts.invited, false)
    // They turned one on for themselves; one is off, and one is for an app that isn't on any more.
    await db.put("appPreferences", { id: "push:usr_member", appId: "push", userId: "usr_member", enabled: true, values: {}, sealed: null, updatedAt: "" } as never)
    await db.put("appPreferences", { id: "kindle:usr_member", appId: "kindle", userId: "usr_member", enabled: true, values: {}, sealed: null, updatedAt: "" } as never)
    await db.put("appPreferences", { id: "email-notifications:usr_member", appId: "email-notifications", userId: "usr_member", enabled: false, values: {}, sealed: null, updatedAt: "" } as never)
    guide = await readGuide(d, MEMBER)
    assert.deepEqual(guide.facts.mineOn, ["push"])
    // They said hello on the board, by replying.
    await db.put("threadComments", { id: "c1", threadId: "t1", authorId: "usr_member", body: "Hi!" } as never)
    assert.equal((await readGuide(d, MEMBER)).facts.posted, true)
    assert.equal((await readGuide(d, { userId: "usr_other", role: null })).facts.posted, false)
    await db.put("threads", { id: "t2", authorId: "usr_other", title: "Hello", body: "Hi" } as never)
    assert.equal((await readGuide(d, { userId: "usr_other", role: null })).facts.posted, true)
  })

  await test("the owner's name comes from ASCRIVIA_ADMIN_IDS too, and is left out when no owner can be found", async () => {
    const db = createMemoryDb()
    await db.put("users", user("usr_server", "Sol") as never)
    await db.put("users", user("usr_member", "Bo") as never)
    assert.equal((await readGuide(deps(db), MEMBER)).owner, null)
    assert.equal((await readGuide(deps(db, { adminIds: ["usr_server"] }), MEMBER)).owner, "Sol")
    // The circle's own account is never "the owner".
    await db.put("users", { ...user(HOUSE_USER_ID, "Tuesday Writers"), house: true } as never)
    await db.put("siteRoles", { id: HOUSE_USER_ID, userId: HOUSE_USER_ID, role: "owner", grantedBy: null, grantedAt: "" } as never)
    assert.equal((await readGuide(deps(db), MEMBER)).owner, null)
  })

  await test("off Railway the server says so, and never asks Railway anything", async () => {
    const db = createMemoryDb()
    await seed(db)
    const compose = await readGuide(deps(db, { env: { ASCRIVIA_PLATFORM: "compose" } }), OWNER)
    assert.equal(compose.platform, "compose")
    assert.equal(compose.facts.railwayConnected, false)
    const server = await readGuide(deps(db, { env: {} }), OWNER)
    assert.equal(server.platform, "server")
    assert.deepEqual(ids(guideSteps({ reply: compose, circleName: "Tuesday Writers", hasProject: false })), ["keys", "invite", "apps", "write", "look"])
  })

  await test("nothing in what the server tells the guide is secret", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db, { env: { ...RAILWAY_ENV, ...EMAIL_ENV, JWT_SECRET: SECRET } })
    await db.put("accountSecrets", { id: "railway", status: "connected", method: "token", lastError: null, oauthRefused: false, projectName: "Tuesday Writers", connectedBy: "usr_owner", connectedAt: "", sealed: "sealed-token-value", updatedAt: "" } as never)
    const text = JSON.stringify([await readGuide(d, OWNER), await readGuide(d, MEMBER)])
    for (const secret of [SECRET, EMAIL_ENV.RESEND_API_KEY, "sealed-token-value", deriveSecret("railway-access", SECRET)]) assert.ok(!text.includes(secret), "a secret reached the guide")
    assert.deepEqual(Object.keys(await readGuide(d, MEMBER)).sort(), ["facts", "hidden", "marks", "owner", "platform", "role"])
  })

  await test("deleting an account takes the guide's record with it", async () => {
    const db = createMemoryDb()
    await seed(db)
    const d = deps(db)
    okOf(await saveGuide(d, "usr_member", { hidden: true, mark: ["shelf"] }))
    okOf(await saveGuide(d, "usr_other", { mark: ["shelf"] }))
    assert.equal(await db.count("gettingStarted"), 2)
    const { deleteAccountData } = await import("../lib/community/removal")
    const { createForumKernel } = await import("../lib/community/forum-kernel")
    const kernel = createForumKernel({ db, getActorId: () => "usr_member", isServerOwner: () => false, notify: async () => {}, addActivity: async () => {} })
    await deleteAccountData(kernel, "usr_member")
    assert.equal(await db.get("gettingStarted", "usr_member"), null)
    assert.notEqual(await db.get("gettingStarted", "usr_other"), null, "only theirs")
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
