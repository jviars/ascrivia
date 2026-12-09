// Checks Settings → Usage without Railway or Docker: Railway's usage priced and forecast from answers
// shaped like what Railway gave Crewtavo's project on 2026-10-20, the warnings and when each is brought
// (once, to the owner and co-owners, through Lucy), Login with Railway's state, PKCE and cookie, the
// connection kept sealed and refreshed one at a time (a rotated refresh token used twice ends the whole
// authorization), a lost connection saying "connect again", what the app measures itself and each
// writer's share, and the scheduler's calls. Railway is a stand-in for fetch. With USAGE_TEST_DB=postgres
// (npm run test:usage:postgres) the measurements also run against a real Postgres. Run with `npm run
// test:usage`.

import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { HOUSE_USER_ID } from "../lib/community/groups"
import type { Notification } from "../lib/community/types"
import {
  assembleOverview,
  estimatedBillRange,
  hostingWarnings,
  LAPSED_WARNING,
  money,
  monthOf,
  priced,
  projectedBill,
  roughMonthlyEstimate,
  type HostingOverview,
} from "../lib/hosting"
import { SCOPE } from "../lib/server/railway"
import type { Measured } from "../lib/server/usage-report"
import { deriveSecret } from "../lib/server/stack"
import { CRON_HEADER, HOSTING_TASK, RAILWAY_TASK, readSigned, SIGNING_LABELS } from "../lib/signing"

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
const KEY = deriveSecret("railway-access", SECRET)
const ENV = {
  RAILWAY_PROJECT_ID: "proj-1",
  RAILWAY_ENVIRONMENT_ID: "env-1",
  RAILWAY_SERVICE_ID: "svc-ascrivia",
  RAILWAY_PROJECT_NAME: "Tuesday Writers",
  RAILWAY_PUBLIC_DOMAIN: "tuesday.up.railway.app",
}
/** The 20th at noon: 19.5 days into October, 11.5 left. */
const NOW = new Date("2026-10-20T12:00:00Z")
const DAY_MINUTES = 1440

/* ---------- Railway, as a stand-in for fetch ------------------------------------------------------ */

interface Call {
  method: string
  url: URL
  headers: Headers
  body: any
  query: string
}

const realFetch = globalThis.fetch

/** Answers every fetch from `answer`, remembers each call, and puts the real fetch back with the returned restore. */
function serve(answer: (call: Call) => Response | unknown) {
  const calls: Call[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const text = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : ""
    const headers = new Headers(init?.headers)
    const asJson = headers.get("content-type")?.includes("json")
    const body = text ? (asJson ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text))) : undefined
    const call: Call = { method: (init?.method ?? "GET").toUpperCase(), url, headers, body, query: body?.query ?? "" }
    calls.push(call)
    const out = answer(call)
    return out instanceof Response ? out : Response.json(out ?? {})
  }) as typeof fetch
  return calls
}

const restoreFetch = () => {
  globalThis.fetch = realFetch
}

const refused = () => Response.json({ errors: [{ message: "Not Authorized" }] })

/**
 * Railway's answers for a Hobby project made in September, running the same all month: the db at 0.3 GB
 * and the app at 0.1 GB and 0.01 processors, sending 0.1 GB a day ($0.145 a day). There's no usage from
 * before the project was made. `over` changes any of them.
 */
function railway(call: Call, over: Partial<Record<"project" | "usage" | "metrics" | "volumes", unknown>> = {}) {
  const pick = (name: keyof typeof over, fallback: unknown) => (name in over ? over[name] : fallback)
  const data = (value: unknown) => (value instanceof Response ? value : { data: value })
  if (call.query.includes("project(id")) {
    return data(
      pick("project", {
        project: {
          name: "Tuesday Writers",
          subscriptionType: "hobby",
          createdAt: "2026-09-01T00:00:00Z",
          services: { edges: [{ node: { id: "svc-db", name: "db" } }, { node: { id: "svc-ascrivia", name: "ascrivia" } }, { node: { id: "svc-auth", name: "auth" } }] },
        },
      }),
    )
  }
  if (call.query.includes("usage(projectId")) {
    const { start, end } = call.body.variables
    const made = (over.project as { project?: { createdAt?: string } } | undefined)?.project?.createdAt ?? "2026-09-01T00:00:00Z"
    const minutes = Math.max(0, (Date.parse(end) - Math.max(Date.parse(start), Date.parse(made))) / 60_000)
    const days = minutes / DAY_MINUTES
    return data(
      pick("usage", {
        usage: [
          { measurement: "MEMORY_USAGE_GB", value: 0.3 * minutes, tags: { serviceId: "svc-db" } },
          { measurement: "MEMORY_USAGE_GB", value: 0.1 * minutes, tags: { serviceId: "svc-ascrivia" } },
          { measurement: "CPU_USAGE", value: 0.01 * minutes, tags: { serviceId: "svc-ascrivia" } },
          { measurement: "NETWORK_TX_GB", value: 0.1 * days, tags: { serviceId: "svc-ascrivia" } },
          { measurement: "NETWORK_TX_GB", value: 0, tags: { serviceId: "svc-db" } },
        ],
      }),
    )
  }
  if (call.query.includes("metrics(")) {
    return data(
      pick("metrics", {
        metrics: [
          // Railway sends a series with no service, all zeros.
          { measurement: "MEMORY_USAGE_GB", tags: { serviceId: null }, values: [{ ts: 10_800, value: 0 }] },
          { measurement: "MEMORY_USAGE_GB", tags: { serviceId: "svc-db" }, values: [{ ts: 10_800, value: 0.14 }, { ts: 21_600, value: 0.15 }] },
          { measurement: "MEMORY_USAGE_GB", tags: { serviceId: "svc-ascrivia" }, values: [{ ts: 10_801, value: 0.05 }, { ts: 21_599, value: 0.05 }] },
          { measurement: "CPU_USAGE", tags: { serviceId: "svc-ascrivia" }, values: [{ ts: 10_800, value: 0.02 }] },
        ],
      }),
    )
  }
  if (call.query.includes("environment(id")) {
    return data(pick("volumes", { environment: { volumeInstances: { edges: [{ node: { serviceId: "svc-db", currentSizeMB: 1200, sizeMB: 5000 } }] } } }))
  }
  if (call.query.includes("projectToken")) return { data: { projectToken: { projectId: "proj-1", environmentId: "env-1" } } }
  return Response.json({ errors: [{ message: `unexpected ${call.query.slice(0, 40)}` }] })
}

/** usage() calls, as [start, end]. */
const usageCalls = (calls: Call[]) => calls.filter((call) => call.query.includes("usage(projectId")).map((call) => [call.body.variables.start, call.body.variables.end])

const OAUTH_CLIENT = { client_id: "cid", client_secret: "csecret", registration_access_token: "rat", registration_client_uri: "https://backboard.railway.com/oauth/register/cid" }

/** Railway's OAuth endpoints and the GraphQL answers above, with token and registration calls recorded by `calls`. */
function railwayWorld(state: { refreshes: number; refuseRefresh?: number; nextAccess?: () => string } = { refreshes: 0 }) {
  return serve((call) => {
    if (call.url.pathname === "/oauth/register" && call.method === "POST") return Response.json(OAUTH_CLIENT, { status: 201 })
    if (call.url.pathname.startsWith("/oauth/register/") && call.method === "DELETE") return new Response(null, { status: 204 })
    if (call.url.pathname === "/oauth/token") {
      if (call.body.grant_type === "refresh_token") {
        state.refreshes += 1
        if (state.refuseRefresh) return Response.json({ error: "invalid_grant" }, { status: state.refuseRefresh })
        return Response.json({ access_token: `access-${state.refreshes + 1}`, refresh_token: `refresh-${state.refreshes + 1}`, expires_in: 3600 })
      }
      return Response.json({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, scope: SCOPE })
    }
    if (call.url.pathname === "/graphql/v2") return railway(call)
    return new Response("unexpected", { status: 500 })
  })
}

async function main() {
  const { readWindows } = await import("../lib/hosting")
  const { readHosting, hostingOverview, forgetHosting, checkHosting, dueWarnings, caretakers, warningNotification, HOSTING_ALERTS_ID, READS_PER_HOUR, CACHE_MS, FRESH_GAP_MS } = await import("../lib/server/hosting")
  const railwayApi = await import("../lib/server/railway")
  const access = await import("../lib/server/railway-access")
  const connect = await import("../lib/server/railway-connect")
  const report = await import("../lib/server/usage-report")
  const format = await import("../components/usage/format")

  const oauth = { method: "oauth" as const, token: "at", expires_at: Date.now() + 3_600_000 }
  const deps = (db: CloudDb, now = Date.now()) => ({ db, keyHex: KEY, env: ENV, now: () => now })

  /* ---------- pricing and the forecast ---------- */

  await test("this month is priced per service, and the rest of it forecast at the last day's rate", async () => {
    const calls = railwayWorld()
    try {
      const o = await readHosting(ENV, oauth, NOW)
      // 0.3 GB for 19.5 days is $1.95; 0.1 GB $0.65, 0.01 processors $0.13 and 1.95 GB sent $0.10.
      // A day costs $0.145, so the 11.5 days left add about $1.67.
      assert.deepEqual(o.project, {
        cost: 2.83,
        perDay: 0.14,
        forecast: 4.5,
        services: [
          { id: "svc-db", name: "db", cost: 1.95 },
          { id: "svc-ascrivia", name: "ascrivia", cost: 0.88 },
        ],
      })
      assert.deepEqual(usageCalls(calls), [
        ["2026-10-01T00:00:00.000Z", NOW.toISOString()],
        ["2026-10-19T12:00:00.000Z", NOW.toISOString()],
      ])
      assert.equal(o.plan, "hobby")
      assert.equal(o.trial, null)
      assert.deepEqual(o.period, { start: "2026-10-01T00:00:00.000Z", end: "2026-11-01T00:00:00.000Z" })
      assert.deepEqual(o.disks, [{ service: "db", usedGb: 1.2, sizeGb: 5 }])
      // Samples a moment apart land in the same three-hour point, summed across services.
      assert.deepEqual(o.week, [
        { at: new Date(10_800_000).toISOString(), memory: 0.19, cpu: 0.02 },
        { at: new Date(21_600_000).toISOString(), memory: 0.2, cpu: 0 },
      ])
      assert.deepEqual(o.missing, [])
      assert.deepEqual(o.warnings, [])
      assert.ok(!calls.some((call) => call.query.includes("workspace")), "nothing about the workspace: a project's sign-in can't see its billing")
    } finally {
      restoreFetch()
    }
  })

  await test("the trial's days and credit are counted from when the project was made", async () => {
    const trial = (createdAt: string) => ({ project: { project: { name: "Tuesday Writers", subscriptionType: "trial", createdAt, services: { edges: [] } } } })
    let calls = serve((call) => railway(call, trial("2026-10-18T00:00:00Z")))
    try {
      // Made 2.5 days ago: $0.36 of credit used.
      const o = await readHosting(ENV, oauth, NOW)
      assert.equal(o.plan, "trial")
      assert.deepEqual(o.trial, { daysLeft: 28, creditLeft: 4.64 })
      assert.equal(usageCalls(calls).length, 2)
      // Made last month: the credit is counted from then, in a usage call of its own.
      calls = serve((call) => railway(call, trial("2026-09-30T12:00:00Z")))
      const late = await readHosting(ENV, oauth, NOW)
      assert.deepEqual(usageCalls(calls)[usageCalls(calls).length - 1], ["2026-09-30T12:00:00.000Z", NOW.toISOString()])
      assert.deepEqual(late.trial, { daysLeft: 10, creditLeft: 2.1 })
    } finally {
      restoreFetch()
    }
  })

  await test("less than an hour of use isn't forecast from", async () => {
    serve((call) => railway(call, { project: { project: { name: "x", subscriptionType: "trial", createdAt: new Date(NOW.getTime() - 20 * 60_000).toISOString(), services: { edges: [] } } } }))
    try {
      const o = await readHosting(ENV, oauth, NOW)
      assert.equal(o.project?.perDay, null)
      assert.equal(o.project?.forecast, null)
    } finally {
      restoreFetch()
    }
  })

  await test("whatever Railway refuses is left out, but not the project itself", async () => {
    serve((call) => railway(call, { metrics: refused(), volumes: refused() }))
    try {
      const o = await readHosting(ENV, oauth, NOW)
      assert.deepEqual(o.missing, ["charts"])
      assert.deepEqual(o.week, [])
      assert.deepEqual(o.disks, [])
      assert.equal(o.project?.cost, 2.83)
      serve((call) => railway(call, { usage: refused() }))
      const noUsage = await readHosting(ENV, oauth, NOW)
      assert.equal(noUsage.project, null)
      assert.deepEqual(noUsage.missing, ["usage"])
      serve((call) => railway(call, { project: refused() }))
      await assert.rejects(readHosting(ENV, oauth, NOW), /Connect Railway again/)
    } finally {
      restoreFetch()
    }
  })

  await test("prices are Railway's: a vCPU-month, a GB-month of memory and of disk, and a GB sent", () => {
    // 43,200 minutes is a 30-day month.
    assert.equal(priced([{ measurement: "CPU_USAGE", value: 43_200 }]), 20)
    assert.equal(priced([{ measurement: "MEMORY_USAGE_GB", value: 43_200 }]), 10)
    assert.equal(Math.round(priced([{ measurement: "DISK_USAGE_GB", value: 43_200 }]) * 100) / 100, 0.15)
    assert.equal(priced([{ measurement: "NETWORK_TX_GB", value: 10 }]), 0.5)
    assert.deepEqual(monthOf(new Date("2026-12-31T23:59:59Z")), { start: "2026-12-01T00:00:00.000Z", end: "2027-01-01T00:00:00.000Z" }, "December ends in January")
  })

  /* ---------- warnings ---------- */

  const calm = (over: Partial<HostingOverview> = {}): Omit<HostingOverview, "warnings"> => ({
    projectName: "Tuesday Writers",
    plan: "hobby",
    period: { start: "2026-10-01T00:00:00.000Z", end: "2026-11-01T00:00:00.000Z" },
    project: { cost: 2, perDay: 0.15, forecast: 4, services: [] },
    trial: null,
    disks: [],
    week: [],
    missing: [],
    checkedAt: NOW.toISOString(),
    ...over,
  })

  await test("warnings say nothing when all is well, and count down the trial at 7, 3 and 1 days", () => {
    assert.deepEqual(hostingWarnings(calm()), [])
    const trial = (daysLeft: number, creditLeft = 4) => hostingWarnings(calm({ plan: "trial", trial: { daysLeft, creditLeft } }))
    assert.deepEqual(trial(9), [])
    const six = trial(6)
    assert.equal(six.length, 1)
    assert.deepEqual([six[0].key, six[0].level, six[0].title, six[0].action], ["trial-7", "warning", "Your Railway trial ends in about 6 days", "upgrade"])
    assert.deepEqual([trial(2)[0].key, trial(2)[0].level], ["trial-3", "urgent"])
    assert.deepEqual([trial(0)[0].key, trial(0)[0].title], ["trial-1", "Your Railway trial ends today"])
    assert.match(trial(0)[0].note, /^says Railway’s trial ends today/)
  })

  await test("the trial's credit warns when it runs out before the days do", () => {
    const trial = (daysLeft: number, creditLeft: number, perDay = 0.15) => hostingWarnings(calm({ plan: "trial", trial: { daysLeft, creditLeft }, project: { cost: 3, perDay, forecast: null, services: [] } }))
    const low = trial(20, 0.9)
    assert.equal(low.length, 1)
    assert.equal(low[0].key, "trial-credit")
    assert.match(low[0].body, /About \$0\.90 of the \$5 is left, about 6 days at this rate/)
    // $1.20 lasts 8 days at $0.15: past the 20 days? No, short of them, but more than 3 days away.
    assert.deepEqual(trial(20, 1.2).map((warning) => warning.key), [])
    assert.deepEqual(trial(20, 1.2, 0.5).map((warning) => warning.key), ["trial-credit"], "2 days left at 50 cents a day")
  })

  await test("the bill going over the plan is said, but not for small change", () => {
    const high = hostingWarnings(calm({ project: { cost: 4, perDay: 0.4, forecast: 8.4, services: [] } }))
    assert.equal(high.length, 1)
    assert.deepEqual([high[0].key, high[0].title], ["over:2026-10", "About $8.40 of Railway usage this month"])
    assert.match(high[0].body, /\$3\.40 more than the \$5\.00 Hobby includes/)
    assert.deepEqual(hostingWarnings(calm({ project: { cost: 3, perDay: 0.2, forecast: 5.3, services: [] } })), [])
    assert.deepEqual(hostingWarnings(calm({ plan: "trial", project: { cost: 3, perDay: 0.2, forecast: 9, services: [] }, trial: { daysLeft: 20, creditLeft: 3 } })), [], "the trial's credit isn't a monthly plan")
  })

  await test("a Free month heading past its $5 and a filling disk are warned about, most urgent first", () => {
    assert.deepEqual(hostingWarnings(calm({ plan: "free" })), [], "a quiet circle fits the Free plan")
    const free = hostingWarnings(calm({ plan: "free", project: { cost: 3, perDay: 0.2, forecast: 5.4, services: [] } }))
    assert.deepEqual(free.map((warning) => [warning.key, warning.level, warning.action]), [[`free-over:${calm().period.start.slice(0, 7)}`, "warning", "upgrade"]])
    assert.match(free[0].body, /more than the \$5\.00 the Free plan includes, so Railway will stop the circle/)
    assert.equal(projectedBill(calm({ plan: "free" })), null, "Railway never bills the Free plan")
    const disks = hostingWarnings(calm({ disks: [{ service: "db", usedGb: 4.3, sizeGb: 5 }, { service: "auth", usedGb: 4.9, sizeGb: 5 }] }))
    assert.deepEqual(disks.map((warning) => [warning.key, warning.level, warning.title]), [
      ["disk:auth:95", "urgent", "Sign-in storage is 98% full"],
      ["disk:db:85", "warning", "Your writing’s storage is 86% full"],
    ])
    assert.equal(disks[0].action, "project")
    assert.deepEqual(hostingWarnings(calm({ disks: [{ service: "db", usedGb: 4.2, sizeGb: 5 }] })), [], "84% is fine")
  })

  /* ---------- splitting, and a guess without Railway ---------- */

  await test("the bill is split between the writers from the plan's price and what goes over it", () => {
    assert.deepEqual(projectedBill(calm()), { amount: 5, plan: "hobby", assumed: false }, "within the included $5, Hobby is its price")
    assert.deepEqual(projectedBill(calm({ project: { cost: 4, perDay: 0.4, forecast: 8.4, services: [] } })), { amount: 8.4, plan: "hobby", assumed: false }, "$5 plus $3.40")
    assert.deepEqual(projectedBill(calm({ plan: "pro", project: { cost: 4, perDay: 0.4, forecast: 12, services: [] } })), { amount: 20, plan: "pro", assumed: false })
    assert.deepEqual(projectedBill(calm({ plan: "trial" })), { amount: 5, plan: "hobby", assumed: true }, "the trial is free, but Hobby is what comes next")
    assert.deepEqual(projectedBill(calm({ project: { cost: 1.5, perDay: null, forecast: null, services: [] } })), { amount: 5, plan: "hobby", assumed: false }, "no forecast: what's been used so far")
    assert.equal(projectedBill(calm({ project: null })), null)
  })

  await test("without Railway the cost is a labelled guess from the app's memory and the database's size", () => {
    const small = roughMonthlyEstimate({ appMemoryBytes: 200 * 1024 ** 2, databaseBytes: 40 * 1024 ** 2 })
    // About 0.2 + 0.15 + 0.03 GB held ($3.80), a hundredth of a processor ($0.20), and a little disk.
    assert.ok(small.monthly > 3.5 && small.monthly < 4.6, `about four dollars, got ${small.monthly}`)
    assert.ok(small.low < small.monthly && small.monthly < small.high)
    assert.ok(Number.isInteger(small.low) && Number.isInteger(small.high))
    const big = roughMonthlyEstimate({ appMemoryBytes: 800 * 1024 ** 2, databaseBytes: 3 * 1024 ** 3 })
    assert.ok(big.monthly > small.monthly)
    assert.deepEqual(estimatedBillRange({ low: 3, high: 6 }), { low: 5, high: 6 }, "Hobby is $5 even when usage is less")
    assert.deepEqual(estimatedBillRange({ low: 4, high: 5 }), { low: 5, high: 5 })
  })

  /* ---------- Login with Railway: state, PKCE, the cookie ---------- */

  await test("the registration asks for the project only, in this circle's name, and the consent page asks with PKCE", async () => {
    const calls = serve((call) => (call.url.pathname === "/oauth/register" ? Response.json(OAUTH_CLIENT, { status: 201 }) : {}))
    try {
      const client = await railwayApi.registerClient("https://tuesday.up.railway.app/api/railway/callback", `Ascrivia for ${"T".repeat(100)}`)
      const sent = calls[0].body
      assert.equal(calls[0].url.href, "https://backboard.railway.com/oauth/register")
      assert.equal(sent.scope, "openid project:member offline_access", "never the workspace's billing, which Railway shows in red")
      assert.deepEqual(sent.redirect_uris, ["https://tuesday.up.railway.app/api/railway/callback"])
      assert.equal(sent.client_name.length, 80)
      assert.equal(sent.token_endpoint_auth_method, "client_secret_basic")
      assert.deepEqual(sent.grant_types, ["authorization_code", "refresh_token"])
      assert.equal(client.client_id, "cid")

      const { verifier, challenge } = await railwayApi.pkce()
      assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"), "the challenge is the verifier's SHA-256, base64url")
      assert.ok(verifier.length >= 43 && /^[A-Za-z0-9_-]+$/.test(verifier))
      assert.notEqual((await railwayApi.pkce()).verifier, verifier)
      const url = new URL(railwayApi.authorizationUrl(client, "the-state", challenge))
      assert.equal(url.origin + url.pathname, "https://backboard.railway.com/oauth/auth")
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        response_type: "code",
        client_id: "cid",
        redirect_uri: "https://tuesday.up.railway.app/api/railway/callback",
        scope: "openid project:member offline_access",
        state: "the-state",
        code_challenge: challenge,
        code_challenge_method: "S256",
        prompt: "consent",
      })

      // Registration refused: words that point at the project token, not Railway's error.
      serve(() => Response.json({ error: "invalid_client_metadata", error_description: "too many" }, { status: 429 }))
      await assert.rejects(railwayApi.registerClient("https://x/cb", "x"), (error: Error) => /Use a project token instead/.test(error.message))
    } finally {
      restoreFetch()
    }
  })

  await test("the state is signed for this purpose, lapses after ten minutes, and the cookie must match it", async () => {
    const secret = deriveSecret("ascrivia-server-signing-v1", SECRET)
    const now = Date.UTC(2026, 9, 22, 12, 0, 0)
    const { state, nonce } = await connect.makeState(secret, "usr_owner", now)
    assert.deepEqual(await connect.readState(secret, state, now + 1000), { user: "usr_owner", nonce, exp: Math.floor(now / 1000) + 600 })
    assert.equal(await connect.readState(secret, state, now + 601_000), null, "ten minutes, no longer")
    assert.equal(await connect.readState("another-secret", state, now), null)
    assert.equal(await connect.readState(secret, `${state}x`, now), null)
    assert.equal(await connect.readState(secret, "nonsense", now), null)
    assert.equal(await connect.readState(secret, undefined, now), null)
    assert.equal(await connect.readState("", state, now), null, "no secret, no state")
    // A value signed for another purpose (the scheduler's, say) is not a state.
    const { signValue } = await import("../lib/signing")
    assert.equal(await connect.readState(secret, await signValue(secret, SIGNING_LABELS.cron, JSON.stringify({ user: "u", nonce: "n", exp: 4_000_000_000 })), now), null)
    assert.equal(await readSigned(secret, SIGNING_LABELS.cron, state), null, "and a state isn't a scheduler call")

    const parsed = (await connect.readState(secret, state, now))!
    const cookie = `other=1; ${connect.RAILWAY_COOKIE}=${nonce}.the-verifier; more=2`
    assert.equal(connect.verifierFor(cookie, parsed), "the-verifier")
    assert.equal(connect.verifierFor(`${connect.RAILWAY_COOKIE}=another.the-verifier`, parsed), null, "a cookie from another attempt")
    assert.equal(connect.verifierFor("other=1", parsed), null)
    assert.equal(connect.verifierFor(null, parsed), null)

    const set = connect.connectCookie(nonce, "v", true)
    assert.match(set, /^ascrivia_railway=.+\.v; HttpOnly; SameSite=Lax; Path=\/api\/railway; Max-Age=600; Secure$/)
    assert.ok(!connect.connectCookie(nonce, "v", false).includes("Secure"))
    assert.match(connect.clearConnectCookie(true), /Max-Age=0/)
    assert.equal(connect.callbackUrl("https://tuesday.up.railway.app/"), "https://tuesday.up.railway.app/api/railway/callback")
    assert.equal(connect.returnUrl("https://tuesday.up.railway.app", "connected"), "https://tuesday.up.railway.app/settings?tab=usage&railway=connected")
  })

  /* ---------- the connection kept sealed, refreshed one at a time ---------- */

  await test("a connection is kept sealed: nothing secret is readable in the database or in what the screen is told", async () => {
    const db = createMemoryDb()
    const calls = railwayWorld()
    try {
      const d = deps(db)
      assert.equal((await access.railwayConnection(d)).state, "not-connected")
      const client = await access.railwayClient(d, "https://tuesday.up.railway.app/api/railway/callback", "Ascrivia for Tuesday Writers")
      const token = await railwayApi.exchangeCode(client, "the-code", "the-verifier")
      const exchange = calls.find((call) => call.url.pathname === "/oauth/token")!
      assert.equal(exchange.headers.get("authorization"), `Basic ${Buffer.from("cid:csecret").toString("base64")}`, "the client authenticates with Basic")
      assert.deepEqual([exchange.body.grant_type, exchange.body.code, exchange.body.code_verifier], ["authorization_code", "the-code", "the-verifier"])
      await access.saveRailwayAccess(d, "usr_owner", token)

      const stored = JSON.stringify(await db.get("accountSecrets", access.RAILWAY_RECORD_ID))
      for (const secret of ["access-1", "refresh-1", "csecret", "rat"]) assert.ok(!stored.includes(secret), `${secret} is not readable in the database`)
      const connection = await access.railwayConnection(d)
      assert.deepEqual(connection, { state: "connected", method: "oauth", projectName: "Tuesday Writers", error: null, oauthRefused: false })
      assert.ok(!JSON.stringify(connection).includes("access-"))
      assert.equal((await access.railwayAccess(d))?.token, "access-1")
      // The project was checked before anything was kept.
      assert.ok(calls.some((call) => call.query.includes("project(id")))
    } finally {
      restoreFetch()
    }
  })

  await test("a refresh happens when under two minutes are left, keeps the rotated token, and two at once spend the token only once", async () => {
    const db = createMemoryDb()
    const world = { refreshes: 0 }
    const calls = railwayWorld(world)
    try {
      // Railway dates the tokens it gives by the real clock, so time moves on by an offset from it.
      let offset = 0
      const d = { ...deps(db), now: () => Date.now() + offset }
      const client = await access.railwayClient(d, "https://x/api/railway/callback", "Ascrivia for X")
      await access.saveRailwayAccess(d, "usr_owner", { ...(await railwayApi.exchangeCode(client, "c", "v")), expires_at: Date.now() + 90_000 })
      assert.equal(world.refreshes, 0)

      // 90 seconds left is under two minutes: three callers at once, one refresh.
      const both = await Promise.all([access.railwayAccess(d), access.railwayAccess(d), access.railwayAccess(d)])
      assert.equal(world.refreshes, 1, "three callers, one refresh: a rotated refresh token used again would end the authorization")
      assert.ok(both.every((one) => one?.token === "access-2"))
      assert.equal(calls.filter((call) => call.body?.grant_type === "refresh_token")[0].body.refresh_token, "refresh-1")
      assert.equal((await access.railwayAccess(d))?.token, "access-2")
      assert.equal(world.refreshes, 1, "and nearly an hour left is plenty")

      offset = 3_540_000
      assert.equal((await access.railwayAccess(d))?.token, "access-3")
      assert.equal(world.refreshes, 2)
      assert.equal(calls.filter((call) => call.body?.grant_type === "refresh_token")[1].body.refresh_token, "refresh-2", "the rotated token was kept and is the one used next")
    } finally {
      restoreFetch()
    }
  })

  await test("when Railway stops accepting the sign-in the circle says to connect again, without Railway's words", async () => {
    const db = createMemoryDb()
    const world = { refreshes: 0, refuseRefresh: 400 }
    railwayWorld(world)
    const warn = console.warn
    console.warn = () => {}
    try {
      let now = Date.now()
      const d = { ...deps(db), now: () => now }
      const client = await access.railwayClient(d, "https://x/api/railway/callback", "Ascrivia for X")
      await access.saveRailwayAccess(d, "usr_owner", { ...(await railwayApi.exchangeCode(client, "c", "v")), expires_at: now + 3_600_000 })
      now += 4_000_000
      assert.equal(await access.railwayAccess(d), null)
      const lost = await access.railwayConnection(d)
      assert.equal(lost.state, "lost")
      assert.match(lost.error ?? "", /Connect Railway again\.$/)
      assert.ok(!/invalid_grant|400/.test(lost.error ?? ""), "never Railway's raw error")
      assert.equal(await access.railwayAccess(d), null, "and it doesn't keep asking")
      const result = await hostingOverview(d)
      assert.equal(result.kind, "lost")

      // A busy Railway (429) or a broken one (500) is worth trying again: the connection stays.
      for (const status of [429, 500]) {
        const again = createMemoryDb()
        const waiting = { refreshes: 0, refuseRefresh: status }
        railwayWorld(waiting)
        const e = { ...deps(again), now: () => now }
        const c = await access.railwayClient(e, "https://x/api/railway/callback", "Ascrivia for X")
        await access.saveRailwayAccess(e, "usr_owner", { ...(await railwayApi.exchangeCode(c, "c", "v")), expires_at: now + 3_600_000 })
        now += 4_000_000
        await assert.rejects(access.railwayAccess(e), railwayApi.RailwayError)
        assert.equal((await access.railwayConnection(e)).state, "connected", `${status} doesn't lose it`)
      }
    } finally {
      console.warn = warn
      restoreFetch()
    }
  })

  await test("a replaced JWT_SECRET leaves a connection that can't be opened, and says so", async () => {
    const db = createMemoryDb()
    railwayWorld()
    try {
      const d = deps(db)
      const client = await access.railwayClient(d, "https://x/api/railway/callback", "Ascrivia for X")
      await access.saveRailwayAccess(d, "usr_owner", await railwayApi.exchangeCode(client, "c", "v"))
      const replaced = { ...d, keyHex: deriveSecret("railway-access", "a-replaced-jwt-secret-a-replaced-jwt-secret") }
      const connection = await access.railwayConnection(replaced)
      assert.equal(connection.state, "lost")
      assert.match(connection.error ?? "", /JWT_SECRET/)
      assert.equal(await access.railwayAccess(replaced), null)
    } finally {
      restoreFetch()
    }
  })

  await test("a client is kept for the address it signs in from and made again for another, or after a loss, and Railway can refuse", async () => {
    const db = createMemoryDb()
    let registered = 0
    const calls = serve((call) => {
      if (call.url.pathname === "/oauth/register" && call.method === "POST") {
        registered += 1
        return Response.json({ ...OAUTH_CLIENT, client_id: `cid-${registered}`, registration_client_uri: `https://backboard.railway.com/oauth/register/cid-${registered}` }, { status: 201 })
      }
      return new Response(null, { status: 204 })
    })
    try {
      const d = deps(db)
      const a = await access.railwayClient(d, "https://one.example/api/railway/callback", "Ascrivia for X")
      assert.equal((await access.railwayClient(d, "https://one.example/api/railway/callback", "Ascrivia for X")).client_id, a.client_id, "the same address keeps its client")
      assert.equal(registered, 1)
      const b = await access.railwayClient(d, "https://two.example/api/railway/callback", "Ascrivia for X")
      assert.notEqual(b.client_id, a.client_id)
      assert.ok(calls.some((call) => call.method === "DELETE" && call.url.pathname === "/oauth/register/cid-1"), "the old client is taken back from Railway")
      const c = await access.railwayClient(d, "https://two.example/api/railway/callback", "Ascrivia for X", { renew: true })
      assert.equal(registered, 3)
      assert.notEqual(c.client_id, b.client_id)

        // Railway turns the registration down: the screen offers a project token from then on.
      serve(() => Response.json({ error: "invalid_client_metadata" }, { status: 400 }))
      const fresh = createMemoryDb()
      await assert.rejects(access.railwayClient(deps(fresh), "https://x/cb", "x"), railwayApi.RailwayError)
      assert.equal((await access.railwayConnection(deps(fresh))).oauthRefused, true)
    } finally {
      restoreFetch()
    }
  })

  await test("a project token is sent as Railway's project header, checked against this project, and kept sealed", async () => {
    const db = createMemoryDb()
    const calls = serve((call) => {
      if (call.url.pathname === "/graphql/v2" && call.query.includes("projectToken")) {
        return call.headers.get("project-access-token") === "wrong-project" ? { data: { projectToken: { projectId: "other", environmentId: "env-1" } } } : { data: { projectToken: { projectId: "proj-1", environmentId: "env-1" } } }
      }
      return railway(call)
    })
    try {
      const d = deps(db)
      await assert.rejects(access.saveRailwayAccess(d, "usr_owner", { method: "token", token: "wrong-project" }), /different Railway project or environment/)
      assert.equal((await access.railwayConnection(d)).state, "not-connected", "a token for another project isn't kept")
      await access.saveRailwayAccess(d, "usr_owner", { method: "token", token: "my-project-token-123" })
      assert.equal(calls[calls.length - 1].headers.get("project-access-token"), "my-project-token-123")
      assert.equal(calls[calls.length - 1].headers.get("authorization"), null)
      assert.deepEqual(await access.railwayConnection(d), { state: "connected", method: "token", projectName: "Tuesday Writers", error: null, oauthRefused: false })
      assert.ok(!JSON.stringify(await db.get("accountSecrets", access.RAILWAY_RECORD_ID)).includes("my-project-token"))
      assert.deepEqual(await access.railwayAccess(d), { method: "token", token: "my-project-token-123" })
    } finally {
      restoreFetch()
    }
  })

  await test("removing access forgets it here and takes the circle's client back from Railway", async () => {
    const db = createMemoryDb()
    const calls = railwayWorld()
    try {
      const d = deps(db)
      const client = await access.railwayClient(d, "https://x/api/railway/callback", "Ascrivia for X")
      await access.saveRailwayAccess(d, "usr_owner", await railwayApi.exchangeCode(client, "c", "v"))
      await access.forgetRailway(d)
      assert.equal(await db.get("accountSecrets", access.RAILWAY_RECORD_ID), null)
      const gone = calls.find((call) => call.method === "DELETE")!
      assert.equal(gone.url.pathname, "/oauth/register/cid")
      assert.equal(gone.headers.get("authorization"), "Bearer rat")
      assert.equal((await access.railwayConnection(d)).state, "not-connected")
    } finally {
      restoreFetch()
    }
  })

  await test("the daily keep-alive refreshes a sign-in unused for a month, and no sooner", async () => {
    const db = createMemoryDb()
    const world = { refreshes: 0 }
    railwayWorld(world)
    try {
      let now = Date.now()
      const d = { ...deps(db), now: () => now }
      const client = await access.railwayClient(d, "https://x/api/railway/callback", "Ascrivia for X")
      await access.saveRailwayAccess(d, "usr_owner", await railwayApi.exchangeCode(client, "c", "v"))
      now += 20 * 24 * 3_600_000
      assert.deepEqual(await access.keepRailwayAlive(d), { refreshed: 0, lapsed: 0 })
      assert.equal(world.refreshes, 0)
      now += 11 * 24 * 3_600_000
      assert.deepEqual(await access.keepRailwayAlive(d), { refreshed: 1, lapsed: 0 })
      assert.equal(world.refreshes, 1)
      // It just rotated, so tomorrow's run leaves it alone.
      now += 24 * 3_600_000
      assert.deepEqual(await access.keepRailwayAlive(d), { refreshed: 0, lapsed: 0 })
      assert.deepEqual(await access.keepRailwayAlive(deps(createMemoryDb())), { refreshed: 0, lapsed: 0 }, "nothing connected")
    } finally {
      restoreFetch()
    }
  })

  /* ---------- reading Railway through the connection: the cache, the budget ---------- */

  await test("a read is shared for five minutes, 'Check again' asks sooner but not within a minute, and the hour has a budget", async () => {
    const db = createMemoryDb()
    const calls = railwayWorld()
    try {
      forgetHosting()
      const token = { method: "token" as const, token: "tok-123456789" }
      const d0 = deps(db, NOW.getTime())
      await access.saveRailwayAccess(d0, "usr_owner", token)
      const graph = () => calls.filter((call) => call.url.pathname === "/graphql/v2" && call.query.includes("project(id")).length
      const before = graph()

      assert.equal((await hostingOverview(d0, { now: NOW })).kind, "ok")
      assert.equal(graph() - before, 1, "a read asks for the project once")
      await hostingOverview(d0, { now: new Date(NOW.getTime() + 4 * 60_000) })
      assert.equal(graph() - before, 1, "four minutes later it is the same read")
      await hostingOverview(d0, { now: new Date(NOW.getTime() + 5 * 60_000 + 1) })
      assert.equal(graph() - before, 2, "after five it asks again")

      const t = NOW.getTime() + 5 * 60_000
      await hostingOverview(d0, { now: new Date(t + 30_000), fresh: true })
      assert.equal(graph() - before, 2, "Check again within a minute of the last read is the last read")
      await hostingOverview(d0, { now: new Date(t + 61_000), fresh: true })
      assert.equal(graph() - before, 3, "after a minute it asks now")

      // The budget: only so many reads an hour, then the last one stands, however it's asked for.
      forgetHosting()
      let at = NOW.getTime()
      const asked = graph()
      for (let index = 0; index < READS_PER_HOUR + 4; index += 1) {
        at += FRESH_GAP_MS + 1
        await hostingOverview(d0, { now: new Date(at), fresh: true })
      }
      assert.equal(graph() - asked, READS_PER_HOUR, "no more than the budget in the hour")
      // The scheduled check ignores the budget and the minute.
      await hostingOverview(d0, { now: new Date(at + 1), force: true })
      assert.equal(graph() - asked, READS_PER_HOUR + 1)
      assert.ok(CACHE_MS === 300_000 && FRESH_GAP_MS === 60_000)

      // Three writers opening Usage together make one read.
      forgetHosting()
      const together = graph()
      const three = await Promise.all([hostingOverview(d0, { now: NOW }), hostingOverview(d0, { now: NOW }), hostingOverview(d0, { now: NOW, fresh: true })])
      assert.equal(graph() - together, 1, "one read of Railway for all three")
      assert.ok(three.every((one) => one.kind === "ok"))
    } finally {
      restoreFetch()
      forgetHosting()
    }
  })

  await test("a read that fails keeps showing the last one, a refused project means connect again, and 'not connected' is just that", async () => {
    const db = createMemoryDb()
    const warn = console.warn
    console.warn = () => {}
    try {
      forgetHosting()
      assert.deepEqual(await hostingOverview(deps(db), { now: NOW }), { kind: "not-connected" })
      let broken: "ok" | "down" | "refused" = "ok"
      serve((call) => {
        if (call.query.includes("projectToken")) return { data: { projectToken: { projectId: "proj-1", environmentId: "env-1" } } }
        if (broken === "down") return new Response("bad gateway", { status: 502 })
        if (broken === "refused") return refused()
        return railway(call)
      })
      const d = deps(db, NOW.getTime())
      await access.saveRailwayAccess(d, "usr_owner", { method: "token", token: "tok-123456789" })
      forgetHosting()
      const first = await hostingOverview(d, { now: NOW })
      assert.equal(first.kind, "ok")
      broken = "down"
      const later = await hostingOverview(d, { now: new Date(NOW.getTime() + 10 * 60_000) })
      assert.equal(later.kind, "ok", "Railway down: the last read stands")
      assert.deepEqual(later.kind === "ok" && later.overview, first.kind === "ok" && first.overview)
      forgetHosting()
      const cold = await hostingOverview(d, { now: new Date(NOW.getTime() + 20 * 60_000) })
      assert.equal(cold.kind, "problem", "with no earlier read there is only the problem")
      broken = "refused"
      const lost = await hostingOverview(d, { now: new Date(NOW.getTime() + 30 * 60_000), force: true })
      assert.equal(lost.kind, "lost")
      assert.equal((await access.railwayConnection(d)).state, "lost")
      assert.match(lost.kind === "lost" ? lost.message : "", /Connect Railway again/)
    } finally {
      console.warn = warn
      restoreFetch()
      forgetHosting()
    }
  })

  /* ---------- the twice-a-day check: each warning once, to the owner and co-owners ---------- */

  const seedCircle = async (db: CloudDb) => {
    const user = (id: string, name: string): Record<string, unknown> => ({ id, handle: name.toLowerCase(), displayName: name, createdAt: "2026-01-01T00:00:00.000Z" })
    await db.put("users", user("usr_owner", "Mara") as never)
    await db.put("users", user("usr_co", "Ines") as never)
    await db.put("users", user("usr_server", "Sol") as never)
    await db.put("users", user("usr_member", "Bo") as never)
    await db.put("users", { ...user(HOUSE_USER_ID, "Tuesday Writers"), house: true } as never)
    await db.put("siteRoles", { id: "usr_owner", userId: "usr_owner", role: "owner", grantedBy: null, grantedAt: "2026-01-01T00:00:00.000Z" } as never)
    await db.put("siteRoles", { id: "usr_co", userId: "usr_co", role: "admin", grantedBy: "usr_owner", grantedAt: "2026-01-01T00:00:00.000Z" } as never)
  }
  const trialAt = (daysAgo: number) => ({
    project: { project: { name: "Tuesday Writers", subscriptionType: "trial", createdAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(), services: { edges: [] } } },
  })

  await test("each new warning is brought once, to the owner, co-owners and the server's owners, from the circle's own account", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    let created = 25
    serve((call) => (call.query.includes("projectToken") ? { data: { projectToken: { projectId: "proj-1", environmentId: "env-1" } } } : railway(call, trialAt(created))))
    try {
      forgetHosting()
      const d = { ...deps(db, NOW.getTime()), adminIds: ["usr_server", "usr_ghost"] }
      await access.saveRailwayAccess(d, "usr_owner", { method: "token", token: "tok-123456789" })
      // Made 25 days ago: 5 days left, so "ends in about 5 days" (the 7-day step).
      const first = await checkHosting(d)
      assert.deepEqual(first, { connection: "connected", warnings: 1, brought: 3 })
      const notes = (await db.getAll<Notification>("notifications")).sort((left, right) => left.userId.localeCompare(right.userId))
      assert.deepEqual(notes.map((note) => note.userId), ["usr_co", "usr_owner", "usr_server"], "not the member, and not an id with no account")
      for (const note of notes) {
        assert.equal(note.kind, "hosting")
        assert.equal(note.actorId, HOUSE_USER_ID)
        assert.equal(note.link, "/settings?tab=usage")
        assert.equal(note.read, false)
        assert.equal(note.label, "says Railway’s trial ends in about 5 days. Choose a plan to keep the circle running.")
      }
      // Twelve hours later the same warning is not brought again.
      const later = { ...d, now: () => NOW.getTime() + 12 * 3_600_000 }
      forgetHosting()
      assert.deepEqual(await checkHosting(later), { connection: "connected", warnings: 1, brought: 0 })
      assert.equal(await db.count("notifications"), 3)

      // A later step of the same problem (down to 1 day, with the credit nearly gone) are new warnings.
      created = 28
      forgetHosting()
      const third = await checkHosting({ ...d, now: () => NOW.getTime() + 24 * 3_600_000 })
      assert.deepEqual(third, { connection: "connected", warnings: 2, brought: 6 })
      const labels = (await db.getAll<Notification>("notifications")).map((note) => note.label)
      assert.ok(labels.some((label) => /trial ends in about 1 day\./.test(label)))
      assert.ok(labels.some((label) => /trial credit is almost used up/.test(label)))
    } finally {
      restoreFetch()
      forgetHosting()
    }
  })

  await test("the same warning is remembered for 90 days and then brought again, and a lost connection warns once until it's connected again", () => {
    const warning = { key: "free", level: "warning" as const, title: "t", body: "b", note: "n", action: null }
    const start = new Date("2026-10-20T12:00:00Z")
    const first = dueWarnings([warning], {}, start, { connected: true })
    assert.deepEqual(first.due.map((one) => one.key), ["free"])
    assert.deepEqual(first.sent, { free: start.toISOString() })
    const day = (n: number) => new Date(start.getTime() + n * 86_400_000)
    assert.deepEqual(dueWarnings([warning], first.sent, day(89), { connected: true }).due, [])
    assert.deepEqual(dueWarnings([warning], first.sent, day(91), { connected: true }).due.map((one) => one.key), ["free"], "after 90 days")
    // Gone from the warnings for a while, it is still remembered; much later it is forgotten.
    assert.deepEqual(dueWarnings([], first.sent, day(30), { connected: true }).sent, first.sent)
    assert.deepEqual(dueWarnings([], first.sent, day(120), { connected: true }).sent, {})
    // The lost-connection warning is forgotten once Railway is connected, so losing it again warns again.
    const lost = dueWarnings([LAPSED_WARNING], {}, start, { connected: false })
    assert.deepEqual(lost.due.map((one) => one.key), ["lapsed"])
    assert.deepEqual(dueWarnings([LAPSED_WARNING], lost.sent, day(10), { connected: false }).due, [], "still lost: once is enough")
    assert.deepEqual(dueWarnings([], lost.sent, day(10), { connected: true }).sent, {}, "connected again: forgotten")
    const notification = warningNotification(warning, "usr_owner", start)
    assert.equal(notification.id, "ntf_hosting_free_2026-10-20_usr_owner")
  })

  await test("a connection Railway stopped accepting warns the owner, a circle that never connected doesn't, and off Railway nothing runs", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const warn = console.warn
    console.warn = () => {}
    try {
      forgetHosting()
      const d = deps(db, NOW.getTime())
      const calls = serve(() => ({}))
      assert.deepEqual(await checkHosting(d), { connection: "none", sent: 0 }, "never connected: Usage works without Railway, so no nagging")
      assert.equal(await db.count("notifications"), 0)
      assert.equal(calls.length, 0, "and Railway wasn't asked anything")

      railwayWorld({ refreshes: 0, refuseRefresh: 400 })
      const client = await access.railwayClient(d, "https://x/api/railway/callback", "Ascrivia for X")
      await access.saveRailwayAccess(d, "usr_owner", { ...(await railwayApi.exchangeCode(client, "c", "v")), expires_at: NOW.getTime() + 60_000 })
      const lost = await checkHosting(d)
      assert.deepEqual(lost, { connection: "lost", warnings: 1, brought: 2 })
      const note = (await db.getAll<Notification>("notifications"))[0]
      assert.equal(note.label, LAPSED_WARNING.note)
      assert.equal((await checkHosting(d)).brought, 0, "once")

      const off = await checkHosting({ ...d, env: { ...ENV, RAILWAY_PROJECT_ID: undefined, RAILWAY_PUBLIC_DOMAIN: undefined } })
      assert.deepEqual(off, { skipped: "not on Railway" })
      assert.deepEqual(await caretakers(db, ["usr_server"]), ["usr_co", "usr_owner", "usr_server"])
      assert.deepEqual(Object.keys((await db.get<{ id: string; sent: Record<string, string> }>("accountSecrets", HOSTING_ALERTS_ID))?.sent ?? {}), ["lapsed"], "what has been brought is remembered")
    } finally {
      console.warn = warn
      restoreFetch()
      forgetHosting()
    }
  })

  await test("Lucy brings a hosting note to the owner, and the bell still has the ones she doesn't", async () => {
    // lib/lucy/courier.ts runs in a browser; give it the little it needs.
    const stored = new Map<string, string>()
    const timers: (() => void)[] = []
    ;(globalThis as unknown as { window: unknown }).window = {
      localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) },
      setTimeout: (run: () => void) => void timers.push(run),
    }
    const { deliverNotifications, registerLucyCourier } = await import("../lib/lucy/courier")
    const brought: string[] = []
    const stop = registerLucyCourier((delivery, done) => {
      brought.push(delivery.kind === "notification" ? `${delivery.view.notification.kind} -> ${delivery.href}` : delivery.kind)
      done()
    })
    const view = (id: string, kind: string) =>
      ({
        notification: { id, userId: "usr_owner", kind, actorId: HOUSE_USER_ID, targetId: null, label: "says hi", read: false, createdAt: new Date().toISOString() },
        actor: { id: HOUSE_USER_ID, displayName: "Tuesday Writers", handle: "ascrivia" },
      }) as never
    try {
      deliverNotifications([view("ntf_a", "hosting"), view("ntf_b", "cheer")], () => "/settings?tab=usage")
      assert.deepEqual(brought, ["hosting -> /settings?tab=usage"], "Lucy brings the hosting note; a cheer waits in the bell")

      // Two update notes (0.1.6, then 0.1.7 a moment later): she brings the newest, and taking it reads both.
      const taken: string[][] = []
      stop()
      const again = registerLucyCourier((delivery, done) => {
        if (delivery.kind === "notification") taken.push([delivery.view.notification.id, ...delivery.readIds])
        done()
      })
      const at = (id: string, createdAt: string) => ({ ...(view(id, "updated") as { notification: object; actor: object }), notification: { ...(view(id, "updated") as { notification: object }).notification, createdAt } }) as never
      const older = new Date(Date.now() - 60_000).toISOString()
      const newer = new Date().toISOString()
      deliverNotifications([at("ntf_updated_0.1.6", older), at("ntf_updated_0.1.7", newer)], () => "/settings?tab=about")
      assert.deepEqual(taken, [["ntf_updated_0.1.7", "ntf_updated_0.1.7", "ntf_updated_0.1.6"]])
      // Neither comes again on this device.
      deliverNotifications([at("ntf_updated_0.1.6", older), at("ntf_updated_0.1.7", newer)], () => "/settings?tab=about")
      assert.equal(taken.length, 1)
      again()
    } finally {
      stop()
      delete (globalThis as unknown as { window?: unknown }).window
    }
  })

  /* ---------- what the app measures itself, and each writer's share ---------- */

  const project = (id: string, ownerId: string, documents: Record<string, number>, over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({
    id,
    ownerId,
    deletedAt: null,
    revision: 1,
    project: {
      metadata: { name: id },
      documents: Object.fromEntries(Object.entries(documents).map(([key, wordCount]) => [key, { wordCount }])),
      treeStructure: [],
      settings,
    },
    ...over,
  })

  const measured: Measured = {
    storage: {
      databaseBytes: 40_000_000,
      recordsBytes: 30_000_000,
      images: { images: 3, bytes: 3_800, tableBytes: 16_384 },
      books: { books: 1, bytes: 2_000_000 },
      // The book's file is in the circle's bucket; its text and the images are in the database.
      bucketBytes: 1_500_000,
      roomBytes: 2_000_000,
      collections: [],
    },
    writing: [
      { ownerId: "usr_owner", projects: 3, bytes: 9_000_000, parts: { projects: 1, pages: 8_000_000, snapshots: 1_000_000, books: 0, series: 0 } },
      { ownerId: "usr_member", projects: 1, bytes: 1_000_000, parts: { projects: 1, pages: 1_000_000, snapshots: 0, books: 0, series: 0 } },
    ],
    images: [
      { ownerId: "usr_owner", images: 2, bytes: 3_500 },
      { ownerId: "usr_member", images: 1, bytes: 300 },
    ],
    books: [{ ownerId: "usr_owner", books: 1, bytes: 2_000_000 }],
  }

  const seedWork = async (db: CloudDb) => {
    await db.put("projects", project("pr_1", "usr_owner", { d1: 1_000, d2: 500 }) as never)
    await db.put("projects", project("pr_2", "usr_owner", { d1: 200 }, { deletedAt: "2026-10-01T00:00:00.000Z" }) as never)
    // A page in the binder's Trash doesn't count, as it doesn't in the project list.
    const trashed = { binderTrash: [{ node: { id: "d2", type: "document", title: "x" }, trashedAt: "2026-10-01T00:00:00.000Z", parentId: null, index: 0 }] }
    await db.put("projects", project("pr_3", "usr_owner", { d1: 100, d2: 900 }, {}, trashed) as never)
    await db.put("projects", project("pr_4", "usr_member", { d1: 40 }) as never)
  }

  await test("the storage report breaks the database into parts that add up to it", () => {
    const parts = report.storageReport(measured)
    const inDatabase = 3_800 + 2_000_000 - 1_500_000
    assert.deepEqual(parts, {
      databaseBytes: 40_000_000,
      writingBytes: 10_000_000,
      imageBytes: 3_800,
      images: 3,
      bookBytes: 2_000_000,
      books: 1,
      bucketBytes: 1_500_000,
      files: null,
      roomBytes: 2_000_000,
      otherBytes: 40_000_000 - 10_000_000 - inDatabase - 2_000_000,
    })
    assert.equal(parts.writingBytes + parts.imageBytes + parts.bookBytes - parts.bucketBytes + (parts.roomBytes ?? 0) + parts.otherBytes, parts.databaseBytes, "what's in the bucket isn't in the database")
    // Where nothing keeps rooms, there are none; a sum that would go below zero stops at zero.
    assert.equal(report.storageReport({ ...measured, storage: { ...measured.storage, roomBytes: null } }).roomBytes, null)
    assert.equal(report.storageReport({ ...measured, storage: { ...measured.storage, databaseBytes: 100 } }).otherBytes, 0)
  })

  await test("a writer's share counts their projects and words (not the trash) and what the database keeps for them", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    await seedWork(db)
    assert.deepEqual(await report.projectTotals(db, "usr_owner"), { projects: 2, words: 1_500 + 100 }, "the project in the trash and the page in the binder's trash aren't counted")
    assert.deepEqual(await report.projectTotals(db, "usr_nobody"), { projects: 0, words: 0 })
    const share = await report.memberShare(db, { id: "usr_owner", displayName: "Mara", handle: "mara" }, measured)
    assert.deepEqual(share, {
      userId: "usr_owner",
      displayName: "Mara",
      handle: "mara",
      projects: 2,
      words: 1_600,
      images: 2,
      imageBytes: 3_500,
      books: 1,
      bookBytes: 2_000_000,
      writingBytes: 9_000_000,
      totalBytes: 11_003_500,
    })
    const nothing = await report.memberShare(db, { id: "usr_co", displayName: "Ines", handle: "ines" }, measured)
    assert.deepEqual([nothing.projects, nothing.words, nothing.images, nothing.totalBytes], [0, 0, 0, 0])
    assert.equal((await report.memberShare(db, { id: "usr_owner", displayName: "Mara", handle: "mara" }, null)).totalBytes, 0, "a database that can't be measured gives sizes of nothing, not an error")
  })

  await test("the app's memory is the container's on Railway and the process's anywhere else", () => {
    assert.equal(report.containerMemory((path) => (path === "/sys/fs/cgroup/memory.current" ? "123456789\n" : "")), 123456789)
    assert.equal(report.containerMemory((path) => (path.endsWith("memory.usage_in_bytes") ? "55\n" : (() => { throw new Error("no such file") })())), 55)
    assert.equal(report.containerMemory(() => { throw new Error("no such file") }), null)
    assert.equal(report.containerMemory(() => "max"), null)
    const rss = process.memoryUsage().rss
    assert.ok(report.appMemoryBytes("server", () => 1) >= rss * 0.5 && report.appMemoryBytes("server", () => 1) < rss * 2, "off Railway it is the process")
    assert.equal(report.appMemoryBytes("railway", () => 9_999_999_999_999), 9_999_999_999_999)
    assert.ok(report.appMemoryBytes("railway", () => null) > 0, "no control group: the process")
  })

  await test("the usage report: everyone sees the cost and their own share; the owner and co-owners see everyone's; none of it holds a secret", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    await seedWork(db)
    await db.put("siteSettings", { id: "site", announcement: null, circleName: "Tuesday Writers", chipIn: "Venmo Mara a few dollars when you can.", updatedAt: "2026-01-01T00:00:00.000Z", updatedBy: null, revision: 1 } as never)
    railwayWorld()
    try {
      forgetHosting()
      const d = { ...deps(db, NOW.getTime()), measure: async () => measured, adminIds: new Set(["usr_server"]), memory: () => 200 * 1024 ** 2 }
      // On Railway but not connected: the app's own numbers, and a guess.
      const unconnected = await report.buildUsageReport(d, { userId: "usr_member", role: null }, { now: NOW })
      assert.equal(unconnected.platform, "railway")
      assert.equal(unconnected.railway?.state, "not-connected")
      assert.equal(unconnected.hosting, null)
      assert.ok(unconnected.estimate && unconnected.estimate.low >= 1)
      assert.deepEqual(unconnected.circle, { name: "Tuesday Writers", chipIn: "Venmo Mara a few dollars when you can.", writers: 4, owner: "Mara" })
      assert.equal(unconnected.members, null, "a member doesn't see everyone's share")
      assert.equal(unconnected.you.userId, "usr_member")
      assert.equal(unconnected.you.writingBytes, 1_000_000)
      assert.equal(unconnected.storage?.databaseBytes, 40_000_000)
      assert.equal(unconnected.app.memoryBytes, 200 * 1024 ** 2)
      assert.ok(unconnected.pages?.upgrade.startsWith("https://railway.com/"))
      assert.equal(unconnected.pages?.tokens, "https://railway.com/project/proj-1/settings/tokens?environmentId=env-1")

      // Connected: Railway's numbers replace the guess.
      await access.saveRailwayAccess(d, "usr_owner", { method: "token", token: "tok-123456789" })
      const owner = await report.buildUsageReport(d, { userId: "usr_owner", role: "owner" }, { now: NOW })
      assert.equal(owner.railway?.state, "connected")
      assert.equal(owner.hosting?.project?.forecast, 4.5)
      assert.equal(owner.estimate, null)
      assert.equal(owner.role, "owner")
      assert.deepEqual(owner.members?.map((member) => member.displayName), ["Mara", "Bo", "Ines", "Sol"], "most stored first, then by name")
      assert.equal(owner.members?.find((member) => member.userId === "usr_owner")?.words, 1_600)
      const coOwner = await report.buildUsageReport(d, { userId: "usr_co", role: "admin" }, { now: NOW })
      assert.equal(coOwner.members?.length, 4)
      const text = JSON.stringify(owner)
      for (const secret of ["tok-123456789", "csecret", "access-"]) assert.ok(!text.includes(secret), `${secret} never reaches a browser`)

      // Off Railway: no Railway section and no guess, but the same measurements.
      const elsewhere = await report.buildUsageReport({ ...d, env: {} }, { userId: "usr_member", role: null }, { now: NOW })
      assert.deepEqual([elsewhere.platform, elsewhere.railway, elsewhere.hosting, elsewhere.estimate, elsewhere.pages], ["server", null, null, null, null])
      assert.equal(elsewhere.storage?.databaseBytes, 40_000_000)
      const compose = await report.buildUsageReport({ ...d, env: { ASCRIVIA_PLATFORM: "compose" } }, { userId: "usr_member", role: null }, { now: NOW })
      assert.equal(compose.platform, "compose")

      // A database that can't be measured leaves the storage out, not the page.
      const noDb = await report.buildUsageReport({ ...d, measure: async () => { throw new Error("connection refused") } }, { userId: "usr_member", role: null }, { now: NOW })
      assert.equal(noDb.storage, null)
      assert.equal(noDb.you.userId, "usr_member")
      const none = await report.buildUsageReport({ ...d, measure: null }, { userId: "usr_member", role: null }, { now: NOW })
      assert.equal(none.storage, null)
    } finally {
      restoreFetch()
      forgetHosting()
    }
  })

  await test("the numbers are written the way the screen reads them", () => {
    assert.equal(format.usd(2.8), "$2.80")
    assert.equal(format.usd(1234.5), "$1,234.50")
    assert.equal(format.usdWhole(4.4), "$4")
    assert.deepEqual([0, 512, 2048, 38_000_000, 5 * 1024 ** 3, 1.5 * 1024 ** 4].map(format.formatBytes), ["0 bytes", "512 bytes", "2 KB", "36 MB", "5 GB", "1.5 TB"])
    assert.equal(format.formatBytes(1536), "1.5 KB")
    assert.equal(format.gigabytes(0.2), "0.2 GB")
    assert.equal(format.gigabytes(12.34), "12.3 GB")
    assert.equal(format.plural(1, "writer"), "1 writer")
    assert.equal(format.plural(1_200, "word"), "1,200 words")
    assert.equal(format.monthDay("2026-11-01T00:00:00.000Z"), "Nov 1")
    const o = assembleOverview({
      now: NOW,
      project: { name: "x", plan: "hobby", createdAt: "2026-09-01T00:00:00Z", services: [] },
      windows: readWindows({ plan: "hobby", createdAt: "2026-09-01T00:00:00Z" }, NOW),
      usage: [{ measurement: "MEMORY_USAGE_GB", serviceId: "s", value: 0.4 * 28_080 }],
      recent: [{ measurement: "MEMORY_USAGE_GB", serviceId: "s", value: 0.4 * 1440 }],
      sinceMade: null,
      metrics: null,
      volumes: null,
    })
    const sentence = format.meterSentence(o)
    assert.match(sentence, /^So far this month the circle has used \$\d+\.\d\d of Railway usage\. At the last day’s pace it will come to about \$\d+\.\d\d by Nov 1\. That is (within|more than) the \$5\.00 the Hobby plan includes\.$/)
    assert.match(format.sparkSentence("Memory", [0.1, 0.3, 0.2], format.gigabytes), /^Memory over the last seven days: now 0\.2 GB, between 0\.1 GB and 0\.3 GB, averaging 0\.2 GB\.$/)
    assert.equal(money(0.5), "$0.50")
  })

  /* ---------- the scheduler's calls ---------- */

  await test("the checks are scheduled twice a day and once a day, and call the app signed for exactly that task", async () => {
    const { cronMatches } = await import("../server/cron")
    const { hostingTask, railwayTask, maintenanceTask } = await import("../server/scheduler")
    const { serverSecret } = await import("../lib/signing")
    const secret = serverSecret({ JWT_SECRET: SECRET }, deriveSecret)
    assert.ok(secret)
    const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 9, 22, hour, minute))
    const hosting = hostingTask(0, secret)
    assert.deepEqual([hosting.name, hosting.cron], [HOSTING_TASK, "45 2,14 * * *"])
    assert.ok(cronMatches(hosting.cron, at(2, 45)) && cronMatches(hosting.cron, at(14, 45)))
    assert.ok(!cronMatches(hosting.cron, at(3, 45)) && !cronMatches(hosting.cron, at(2, 46)))
    const keepAlive = railwayTask(0, secret)
    assert.deepEqual([keepAlive.name, keepAlive.cron], [RAILWAY_TASK, "40 5 * * *"])
    assert.ok(cronMatches(keepAlive.cron, at(5, 40)) && !cronMatches(keepAlive.cron, at(17, 40)))
    assert.equal(maintenanceTask(0, secret).cron, "*/5 * * * *")

    const seen: { method: string; url: string; value: string | null }[] = []
    const server = createServer((request, response) => {
      void readSigned(secret, SIGNING_LABELS.cron, request.headers[CRON_HEADER] as string).then((value) => {
        seen.push({ method: request.method ?? "", url: request.url ?? "", value })
        response.setHeader("content-type", "application/json")
        response.end(JSON.stringify({ brought: 0 }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const port = (server.address() as AddressInfo).port
    try {
      await hostingTask(port, secret).run()
      await railwayTask(port, secret).run()
      await maintenanceTask(port, secret).run()
      assert.deepEqual(seen, [
        { method: "POST", url: "/api/usage/tick", value: HOSTING_TASK },
        { method: "POST", url: "/api/usage/tick", value: RAILWAY_TASK },
        { method: "POST", url: "/api/maintenance/tick", value: "maintenance" },
      ])
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  /* ---------- against a real Postgres, when there is one ---------- */

  if (process.env.USAGE_TEST_DB === "postgres") {
    await test("the measurements and shares run against a real Postgres and agree with what was stored", async () => {
      const { openTestDatabase, testPrefix } = await import("./test-database")
      const { createPostgresDb } = await import("../lib/cloud/postgres-db")
      const { bookUsageByOwner, imageUsageByOwner, storageUsage, writingUsageByOwner } = await import("../lib/server/usage-queries")
      const sql = openTestDatabase()
      const prefix = testPrefix()
      const db = createPostgresDb(sql, { collectionPrefix: prefix })
      const options = { collectionPrefix: prefix }
      try {
        await seedCircle(db)
        await seedWork(db)
        await db.putMany("projectDocs", [
          { id: "pr_1:d1", projectId: "pr_1", content: "<p>one two three</p>", wordCount: 3 },
          { id: "pr_4:d1", projectId: "pr_4", content: "<p>four</p>", wordCount: 1 },
        ] as never)
        await db.putMany("media", [
          { id: "img_1", ownerId: "usr_owner", blob: new Blob([new Uint8Array(1_000)], { type: "image/png" }), mime: "image/png", width: 1, height: 1, createdAt: "2026-10-01T00:00:00.000Z" },
          { id: "img_2", ownerId: "usr_member", blob: new Blob([new Uint8Array(300)], { type: "image/png" }), mime: "image/png", width: 1, height: 1, createdAt: "2026-10-01T00:00:00.000Z" },
        ] as never)
        const live = await report.buildUsageReport(
          {
            db,
            keyHex: KEY,
            env: { ASCRIVIA_PLATFORM: "compose" },
            adminIds: new Set(),
            measure: async () => ({
              storage: await storageUsage(sql, options),
              writing: await writingUsageByOwner(sql, options),
              images: await imageUsageByOwner(sql, options),
              books: await bookUsageByOwner(sql, options),
            }),
          },
          { userId: "usr_owner", role: "owner" },
          { now: NOW },
        )
        assert.ok(live.storage && live.storage.databaseBytes > 0 && live.storage.writingBytes > 0)
        assert.equal(live.storage.images, 2)
        assert.equal(live.storage.imageBytes, 1_300)
        assert.equal(live.storage.writingBytes + live.storage.imageBytes + (live.storage.roomBytes ?? 0) + live.storage.otherBytes, live.storage.databaseBytes)
        assert.equal(live.you.projects, 2)
        assert.equal(live.you.words, 1_600)
        assert.equal(live.you.images, 1)
        assert.equal(live.you.imageBytes, 1_000)
        assert.ok(live.you.writingBytes > 0)
        assert.equal(live.members?.find((member) => member.userId === "usr_member")?.imageBytes, 300)
        // The notifications and sealed records the Railway parts keep work in Postgres too.
        railwayWorld()
        try {
          const d = deps(db)
          await access.saveRailwayAccess(d, "usr_owner", { method: "token", token: "tok-123456789" })
          assert.equal((await access.railwayConnection(d)).state, "connected")
          assert.deepEqual(await access.railwayAccess(d), { method: "token", token: "tok-123456789" })
          await access.forgetRailway(d)
        } finally {
          restoreFetch()
        }
      } finally {
        await db.clearAll().catch(() => {})
        await sql.end()
      }
    })
  }

  const failed = results.filter((result) => result.error)
  for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
