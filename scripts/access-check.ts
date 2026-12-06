// Checks getting into a circle without email: setting it up (the first owner, a second refused, two at
// once, and the setup code that stops a stranger getting there first), joining from an invite link (valid, expired, used up, taken back, already signed in), which
// accounts may get a profile, the owner's spare keys (format, one use each, compared in constant time),
// the server's recovery code (once, within an hour), reset links (and that asking for one says nothing
// about who has an account), who may make a reset link for whom, and changing an email address. Runs
// against the in-memory store with a stand-in for the sign-in service's admin calls, so it needs no
// Docker. Run with `npm run test:access`.

import assert from "node:assert/strict"
import crypto, { createHmac } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import { join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { CommunityError } from "../lib/community/api"
import { inviteProblem } from "../lib/community/forum-setup"
import { INVITE_CODE_LENGTH } from "../lib/community/groups"
import { createLocalCommunityApi } from "../lib/community/local-api"
import { canMakeResetLink, SITE_ROLES } from "../lib/community/site"
import type { Group, GroupInvite, SiteRoleRecord, SiteSettings, User } from "../lib/community/types"
import { changeEmail, isOwner, makeSpareKeys, siteRoleOf } from "../lib/server/account-changes"
import { normalizeEmail, recoveryLink, type AuthAdmin } from "../lib/server/auth-users"
import { createOwner, isMemberMark, joinCircle, MEMBER_MARK, SETUP_CODE_MISSING, SETUP_CODE_WRONG, type SetupDeps } from "../lib/server/circle-access"
import { createAccountService, dispatchCloudCall, NOT_IN_CIRCLE } from "../lib/server/cloud-dispatch"
import { MIN_RECOVERY_CODE, RECOVERY_FAILED, RECOVERY_WINDOW_MS, recoverAccount, recoverySetting, safeEqual } from "../lib/server/recovery"
import { requestResetLink } from "../lib/server/reset-links"
import { announceSetup, derivedSetupCode, formatSetupCode, normalizeSetupCode, SETUP_CODE_ALPHABET, setupCode, setupCodeMatches, setupCodeSource, setupLink } from "../lib/server/setup-code"
import { newSpareKeys, normalizeSpareKey, replaceSpareKeys, SPARE_KEY_COUNT, spareKeyHash, spareKeysLeft, spendSpareKey, type SpareKeysRecord } from "../lib/server/spare-keys"
import { deriveSecret, verifyAccessToken } from "../lib/server/stack"
import { TERMS_VERSION } from "../lib/terms"
import { codeFromHash, codeHelpFor } from "../components/setup/setup-code"
import { derivedSetupCode as scriptDerivedCode, setupCodeFor } from "./setup-code.mjs"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const SECRET = deriveSecret("spare-keys", "super-secret-jwt-token-with-at-least-32-characters-long")
const BASE = "https://our-circle.up.railway.app"

/* ---------- a stand-in for the sign-in service's admin calls ------------------------------ */

interface FakeUser {
  id: string
  email: string
  password: string
  created_at: string
  user_metadata: Record<string, unknown>
  app_metadata: Record<string, unknown>
}

const serviceError = (message: string, code: string, status = 422) => Object.assign(new Error(message), { code, status, name: "AuthApiError" })

function fakeAuth() {
  const users: FakeUser[] = []
  const links: { email: string; hash: string }[] = []
  let clock = Date.UTC(2026, 9, 22, 12, 0, 0)
  let counter = 0
  const admin = {
    async createUser(attrs: { email: string; password: string; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> }) {
      if (users.some((user) => user.email === attrs.email)) {
        return { data: { user: null }, error: serviceError("A user with this email address has already been registered", "email_exists") }
      }
      counter += 1
      const user: FakeUser = {
        id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
        email: attrs.email,
        password: attrs.password,
        created_at: new Date((clock += 1000)).toISOString(),
        user_metadata: attrs.user_metadata ?? {},
        app_metadata: attrs.app_metadata ?? {},
      }
      users.push(user)
      return { data: { user }, error: null }
    },
    async listUsers(params?: { page?: number; perPage?: number }) {
      const perPage = params?.perPage ?? 50
      const page = params?.page ?? 1
      return { data: { users: users.slice((page - 1) * perPage, page * perPage), aud: "authenticated" }, error: null }
    },
    async deleteUser(id: string) {
      const index = users.findIndex((user) => user.id === id)
      if (index === -1) return { data: { user: null }, error: serviceError("User not found", "user_not_found", 404) }
      users.splice(index, 1)
      return { data: { user: null }, error: null }
    },
    async getUserById(id: string) {
      const user = users.find((entry) => entry.id === id)
      return user ? { data: { user }, error: null } : { data: { user: null }, error: serviceError("User not found", "user_not_found", 404) }
    },
    async updateUserById(id: string, attrs: { email?: string }) {
      const user = users.find((entry) => entry.id === id)
      if (!user) return { data: { user: null }, error: serviceError("User not found", "user_not_found", 404) }
      if (attrs.email && users.some((other) => other.id !== id && other.email === attrs.email)) {
        return { data: { user: null }, error: serviceError("A user with this email address has already been registered", "email_exists") }
      }
      if (attrs.email) user.email = attrs.email
      return { data: { user }, error: null }
    },
    async generateLink(attrs: { type: string; email: string }) {
      const user = users.find((entry) => entry.email === attrs.email)
      if (!user) return { data: { properties: null, user: null }, error: serviceError("User not found", "user_not_found", 404) }
      counter += 1
      const hash = `hashed-token-${counter}`
      links.push({ email: attrs.email, hash })
      return { data: { properties: { hashed_token: hash, action_link: "", email_otp: "", redirect_to: "", verification_type: attrs.type }, user }, error: null }
    },
  }
  return { admin: admin as unknown as AuthAdmin, users, links }
}

const world = () => {
  const db = createMemoryDb()
  const auth = fakeAuth()
  const deps: SetupDeps = { db, admin: auth.admin, secret: SECRET, setupCode: SETUP_CODE }
  return { db, auth, deps }
}

// The circle's setup code in these checks, with a 0 and a 1 in it to read back as O, I and L.
const SETUP_CODE = "7K0M-PQ1X-9DRF"

const SETUP = {
  setupCode: SETUP_CODE,
  circleName: "The Tuesday Writers",
  displayName: "Mara Vale",
  handle: "mara_vale",
  email: "Mara@Example.com",
  password: "a long enough password",
  termsVersion: TERMS_VERSION,
}

const expectRefused = (outcome: { ok: boolean; status?: number; message?: string }, status: number, pattern?: RegExp) => {
  assert.equal(outcome.ok, false, "should have been refused")
  assert.equal(outcome.status, status, `${outcome.status}: ${outcome.message}`)
  if (pattern) assert.match(outcome.message ?? "", pattern)
}

// Sets a circle up and gives it an invite, the way an owner does.
async function circleWithInvite(options: { days?: number; maxUses?: number } = {}) {
  const made = world()
  const setup = await createOwner(made.deps, SETUP)
  assert.ok(setup.ok)
  const owner = setup.ok ? setup.userId : ""
  const community = createLocalCommunityApi(made.db, () => owner)
  const invite = await community.createInvite({ days: options.days ?? 7, maxUses: options.maxUses ?? 5 })
  return { ...made, owner, community, code: invite.invite.id }
}

const JOIN = { displayName: "Nell Ward", handle: "nell_writes", email: "nell@example.com", password: "another long password" }

async function main() {
  // The server logs what it does (a key used, an account taken back); the checks don't need to hear it.
  const spoken = { log: console.log, warn: console.warn, error: console.error }
  console.log = console.warn = console.error = () => {}

  /* ---------- setting up: the first owner ------------------------------------------------- */

  await test("the first person sets the circle up: an owner's account and profile, the circle's name, and eight spare keys", async () => {
    const { db, auth, deps } = world()
    const made = await createOwner(deps, SETUP)
    assert.ok(made.ok)
    if (!made.ok) return
    // The sign-in: confirmed, marked as made here, with the terms they agreed to.
    assert.equal(auth.users.length, 1)
    const [account] = auth.users
    assert.equal(account.id, made.userId)
    assert.equal(account.email, "mara@example.com")
    assert.deepEqual(account.app_metadata, { ...MEMBER_MARK })
    assert.equal(account.user_metadata.display_name, "Mara Vale")
    assert.equal(account.user_metadata.handle, "mara_vale")
    assert.equal(account.user_metadata.terms_version, TERMS_VERSION)
    assert.ok(!Number.isNaN(Date.parse(String(account.user_metadata.terms_accepted_at))))
    // The profile, the owner's role and the circle's name, all at once.
    const profile = await db.get<User>("users", made.userId)
    assert.equal(profile?.handle, "mara_vale")
    assert.equal(profile?.displayName, "Mara Vale")
    const role = await db.get<SiteRoleRecord>("siteRoles", made.userId)
    assert.equal(role?.role, "owner")
    assert.equal(role?.grantedBy, null)
    const settings = await db.get<SiteSettings>("siteSettings", "site")
    assert.equal(settings?.circleName, "The Tuesday Writers")
    assert.equal((await db.get<Group>("groups", "grp_circle"))?.name, "The Tuesday Writers")
    assert.equal((await db.get<User>("users", "usr_ascrivia"))?.displayName, "The Tuesday Writers")
    assert.equal(await db.count("activity", { kind: "joined" }), 1)
    // Eight spare keys, shown once; only hashes are kept.
    assert.equal(made.spareKeys.length, SPARE_KEY_COUNT)
    const kept = await db.get<SpareKeysRecord>("accountSecrets", `spare-keys:${made.userId}`)
    assert.equal(kept?.keys.length, SPARE_KEY_COUNT)
    const stored = JSON.stringify(kept)
    for (const key of made.spareKeys) assert.ok(!stored.includes(key) && !stored.includes(normalizeSpareKey(key)), "a key is kept as typed")
    assert.equal(await spareKeysLeft(db, made.userId), SPARE_KEY_COUNT)
  })

  await test("a second person can't set up a circle that has an owner", async () => {
    const { auth, deps } = world()
    assert.ok((await createOwner(deps, SETUP)).ok)
    expectRefused(await createOwner(deps, { ...SETUP, email: "someone@example.com", handle: "someone_else" }), 409, /already set up.*Sign in/)
    assert.equal(auth.users.length, 1)
  })

  await test("two people setting up at once: the first account wins, the other is taken back with a plain message", async () => {
    const { db, auth, deps } = world()
    const [first, second] = await Promise.all([
      createOwner(deps, SETUP),
      createOwner(deps, { ...SETUP, email: "rival@example.com", displayName: "Rival", handle: "rival_one", circleName: "Rival Circle" }),
    ])
    const outcomes = [first, second]
    assert.equal(outcomes.filter((outcome) => outcome.ok).length, 1)
    const lost = outcomes.find((outcome) => !outcome.ok)
    expectRefused(lost ?? { ok: true }, 409, /Someone else just set up this circle\. Sign in instead\./)
    assert.equal(auth.users.length, 1, "the later account is deleted")
    assert.equal(await db.count("siteRoles", { role: "owner" }), 1)
    assert.equal(await db.count("users", { house: null }), 1)
  })

  await test("setting up checks everything first: the name, handle, email, password and the terms", async () => {
    const { auth, deps } = world()
    expectRefused(await createOwner(deps, { ...SETUP, circleName: "A" }), 400, /name/)
    expectRefused(await createOwner(deps, { ...SETUP, displayName: "   " }), 400, /name/)
    expectRefused(await createOwner(deps, { ...SETUP, handle: "ab" }), 400, /at least 3/)
    expectRefused(await createOwner(deps, { ...SETUP, handle: "ascrivia_boss" }), 400, /reserved/)
    expectRefused(await createOwner(deps, { ...SETUP, email: "not an email" }), 400, /email/)
    expectRefused(await createOwner(deps, { ...SETUP, password: "short" }), 400, /at least 8/)
    expectRefused(await createOwner(deps, { ...SETUP, termsVersion: undefined }), 400, /Terms/)
    expectRefused(await createOwner(deps, { ...SETUP, termsVersion: "2020-01-01" }), 409, /changed/)
    assert.equal(auth.users.length, 0, "nothing was made")
  })

  /* ---------- the setup code: only the person who put the circle online can set it up ----- */

  await test("setting up without the setup code, or with a wrong one, is refused with a plain 403 and makes nothing", async () => {
    const { db, auth, deps } = world()
    expectRefused(await createOwner(deps, { ...SETUP, setupCode: undefined }), 403, /Enter the setup code/)
    expectRefused(await createOwner(deps, null), 403, /Enter the setup code/)
    expectRefused(await createOwner(deps, { ...SETUP, setupCode: "" }), 403, /Enter the setup code/)
    expectRefused(await createOwner(deps, { ...SETUP, setupCode: "  - - " }), 403, /Enter the setup code/)
    for (const wrong of ["7K0M-PQ1X-9DRG", "7K0M-PQ1X-9DR", "7K0M-PQ1X-9DRF-0", "AAAA-AAAA-AAAA", "0000", SETUP_CODE.slice(0, 9)]) {
      expectRefused(await createOwner(deps, { ...SETUP, setupCode: wrong }), 403, /That setup code isn’t right\. Check it and try again\./)
    }
    // Not a string at all.
    for (const odd of [123456789012, [SETUP_CODE], { code: SETUP_CODE }, true]) expectRefused(await createOwner(deps, { ...SETUP, setupCode: odd }), 403)
    assert.equal(auth.users.length, 0, "no account")
    assert.equal(await db.count("siteRoles", { role: "owner" }), 0, "no owner")
    // The words don't give the code away, and the code gets in before anything else is looked at.
    for (const message of [SETUP_CODE_MISSING, SETUP_CODE_WRONG]) assert.ok(!message.includes(SETUP_CODE) && !message.includes("7K0M"))
    expectRefused(await createOwner(deps, { ...SETUP, setupCode: "wrong", circleName: "A", handle: "ab", email: "nope" }), 403, /setup code/)
    // A wrong code says the same about a circle that already has an owner, so it tells a stranger nothing.
    assert.ok((await createOwner(deps, SETUP)).ok)
    expectRefused(await createOwner(deps, { ...SETUP, setupCode: "wrong", email: "someone@example.com", handle: "someone_else" }), 403, /That setup code isn’t right/)
    expectRefused(await createOwner(deps, { ...SETUP, email: "someone@example.com", handle: "someone_else" }), 409, /already set up/)
  })

  await test("the right setup code works however it's typed: with dashes, in lowercase, with spaces, or with O for 0 and I or L for 1", async () => {
    for (const typed of [SETUP_CODE, "7k0m-pq1x-9drf", "7K0MPQ1X9DRF", " 7k0m pq1x 9drf ", "7K-0M-PQ-1X-9D-RF", "7KOM-PQIX-9DRF", "7kom-pqlx-9drf", "7K0M–PQ1X–9DRF"]) {
      const { auth, deps } = world()
      const made = await createOwner(deps, { ...SETUP, setupCode: typed })
      assert.ok(made.ok, `"${typed}": ${made.ok ? "" : made.message}`)
      assert.equal(auth.users.length, 1)
    }
  })

  await test("a circle with no setup code can't be set up by anyone, even with an empty one", async () => {
    const { auth, deps } = world()
    for (const typed of ["", " ", SETUP_CODE]) expectRefused(await createOwner({ ...deps, setupCode: "" }, { ...SETUP, setupCode: typed }), 403)
    assert.equal(auth.users.length, 0)
  })

  await test("a setup code is twelve characters of Crockford's base32 shown as XXXX-XXXX-XXXX, the same every time for the same JWT_SECRET", () => {
    const secret = "super-secret-jwt-token-with-at-least-32-characters-long"
    const code = derivedSetupCode(secret)
    assert.match(code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/)
    assert.equal(derivedSetupCode(secret), code)
    assert.notEqual(derivedSetupCode(`${secret}!`), code)
    assert.equal(derivedSetupCode(""), "", "no JWT_SECRET, no code")
    // Its own label: nothing else derived from JWT_SECRET is, or contains, the code.
    for (const label of ["spare-keys", "signing", "collab"]) assert.ok(!deriveSecret(label, secret).toUpperCase().includes(normalizeSetupCode(code)))
    // Spread over the whole alphabet, not leaning on any of it: 400 secrets give 4,800 characters.
    const seen = new Set<string>()
    for (let n = 0; n < 400; n += 1) for (const char of normalizeSetupCode(derivedSetupCode(`secret-${n}`))) seen.add(char)
    assert.equal(seen.size, SETUP_CODE_ALPHABET.length)
    assert.equal(formatSetupCode("7k0mpq1x9drf"), "7K0M-PQ1X-9DRF")
    assert.equal(formatSetupCode("7KOM PQIX 9DRF"), "7K0M-PQ1X-9DRF")
    assert.equal(normalizeSetupCode(" 7kom-pqlx-9drf "), "7K0MPQ1X9DRF")
  })

  await test("the code comes from ASCRIVIA_SETUP_CODE when it's set, otherwise from JWT_SECRET, and the variable wins", () => {
    const JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"
    assert.deepEqual(setupCode({ JWT_SECRET }), { code: derivedSetupCode(JWT_SECRET), source: "derived" })
    assert.deepEqual(setupCode({ JWT_SECRET, ASCRIVIA_SETUP_CODE: "" }), { code: derivedSetupCode(JWT_SECRET), source: "derived" })
    // What Railway's template makes: twelve characters from the alphabet. It is used as it is, in groups of four.
    assert.deepEqual(setupCode({ JWT_SECRET, ASCRIVIA_SETUP_CODE: "7K0MPQ1X9DRF" }), { code: "7K0M-PQ1X-9DRF", source: "variable" })
    assert.deepEqual(setupCode({ ASCRIVIA_SETUP_CODE: " 7k0m-pq1x-9drf " }), { code: "7K0M-PQ1X-9DRF", source: "variable" }, "a variable needs no JWT_SECRET")
    assert.equal(setupCodeSource({ JWT_SECRET, ASCRIVIA_SETUP_CODE: "7K0MPQ1X9DRF" }), "variable")
    assert.equal(setupCodeSource({ JWT_SECRET }), "derived")
    assert.equal(setupCodeSource({}), null)
    // Too short to be worth having: the derived one is used, so a stray value never leaves a circle open.
    assert.equal(setupCode({ JWT_SECRET, ASCRIVIA_SETUP_CODE: "1234" })?.source, "derived")
    assert.equal(setupCode({ ASCRIVIA_SETUP_CODE: "1234" }), null)
    // The variable's code works at the door and the derived one doesn't.
    const env = { JWT_SECRET, ASCRIVIA_SETUP_CODE: "7K0MPQ1X9DRF" }
    assert.ok(setupCodeMatches("7k0m pq1x 9drf", setupCode(env)!.code))
    assert.ok(!setupCodeMatches(derivedSetupCode(JWT_SECRET), setupCode(env)!.code))
  })

  await test("the setup code is compared in constant time, and nothing matches an empty one", () => {
    const real = crypto.timingSafeEqual
    let calls = 0
    crypto.timingSafeEqual = ((a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
      calls += 1
      return real(a, b)
    }) as typeof crypto.timingSafeEqual
    syncBuiltinESMExports()
    try {
      for (const typed of [SETUP_CODE, "7K0M-PQ1X-9DRG", "x", "", "a much longer thing than a code could ever be"]) {
        calls = 0
        setupCodeMatches(typed, SETUP_CODE)
        assert.equal(calls, 1, `"${typed}" is compared by the same call`)
      }
    } finally {
      crypto.timingSafeEqual = real
      syncBuiltinESMExports()
    }
    assert.ok(setupCodeMatches(SETUP_CODE, SETUP_CODE) && !setupCodeMatches(SETUP_CODE, ""), "an empty code opens nothing")
    assert.ok(!setupCodeMatches("", "") && !setupCodeMatches(undefined, SETUP_CODE) && !setupCodeMatches(null, SETUP_CODE))
  })

  await test("npm run instance works out the same setup code as the server, from the same JWT_SECRET or variable", () => {
    for (const secret of ["super-secret-jwt-token-with-at-least-32-characters-long", crypto.randomBytes(32).toString("hex"), crypto.randomBytes(32).toString("hex"), "short"]) {
      assert.equal(scriptDerivedCode(secret), derivedSetupCode(secret))
      assert.equal(setupCodeFor({ JWT_SECRET: secret }), setupCode({ JWT_SECRET: secret })?.code)
      assert.equal(setupCodeFor({ JWT_SECRET: secret, ASCRIVIA_SETUP_CODE: "7k0m-pq1x-9drf" }), setupCode({ JWT_SECRET: secret, ASCRIVIA_SETUP_CODE: "7k0m-pq1x-9drf" })?.code)
      assert.equal(setupCodeFor({ JWT_SECRET: secret, ASCRIVIA_SETUP_CODE: "12" }), setupCode({ JWT_SECRET: secret, ASCRIVIA_SETUP_CODE: "12" })?.code)
    }
    assert.equal(setupCodeFor({}), "", "the script has no code to print without a JWT_SECRET")
    assert.equal(scriptDerivedCode(""), "")
  })

  await test("a circle with no owner prints one line at startup with the setup link, and never once it has an account", async () => {
    const JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"
    const code = derivedSetupCode(JWT_SECRET)
    const run = async (hasAccount: () => Promise<boolean>, env: Record<string, string | undefined> = { JWT_SECRET }, base = "https://our-circle.up.railway.app/") => {
      const lines: string[] = []
      await announceSetup({ hasAccount, base, env, log: (line) => lines.push(line), tries: 3, waitMs: 1 })
      return lines
    }
    assert.deepEqual(await run(async () => false), [`This circle has no owner yet. Set it up at https://our-circle.up.railway.app/setup#code=${code}`])
    assert.deepEqual(await run(async () => false, { JWT_SECRET, ASCRIVIA_SETUP_CODE: "7K0MPQ1X9DRF" }), ["This circle has no owner yet. Set it up at https://our-circle.up.railway.app/setup#code=7K0M-PQ1X-9DRF"])
    assert.deepEqual(await run(async () => true), [], "an owner exists, so nothing is said")
    assert.deepEqual(await run(async () => false, {}), [], "no code, nothing to show")
    // The sign-in service still settling: asked again, then the line (or nothing, if there's an account by then).
    let asks = 0
    const settling = await run(async () => {
      asks += 1
      if (asks < 3) throw new Error("not yet")
      return false
    })
    assert.equal(asks, 3)
    assert.equal(settling.length, 1)
    assert.match(settling[0], /^This circle has no owner yet\. Set it up at /)
    asks = 0
    assert.deepEqual(await run(async () => { asks += 1; if (asks < 2) throw new Error("not yet"); return true }), [])
    // Never answering: no link, and no code in what's said.
    const silent = await run(async () => { throw new Error("down") })
    assert.equal(silent.length, 1)
    assert.ok(!silent[0].includes(code) && !/code=/.test(silent[0]))
    // A variable that's too short is said so, and the derived code is what the link carries.
    const short = await run(async () => false, { JWT_SECRET, ASCRIVIA_SETUP_CODE: "1234" })
    assert.equal(short.length, 2)
    assert.match(short[0], /ASCRIVIA_SETUP_CODE needs at least 8/)
    assert.ok(short[1].endsWith(`#code=${code}`))
    assert.equal(setupLink("https://x.example///", "AAAA"), "https://x.example/setup#code=AAAA")
  })

  await test("the setup page takes the code out of a link's # part, and shows help that fits where the circle runs", () => {
    assert.equal(codeFromHash("#code=7K0M-PQ1X-9DRF"), "7K0M-PQ1X-9DRF")
    assert.equal(codeFromHash("code=7K0M-PQ1X-9DRF"), "7K0M-PQ1X-9DRF")
    assert.equal(codeFromHash("#utm=a&code=ABCD"), "ABCD")
    assert.equal(codeFromHash("#code=%207k0m%20"), "7k0m")
    for (const none of ["", "#", "#code=", "#code=%20", "#other=1", `#code=${"A".repeat(65)}`]) assert.equal(codeFromHash(none), null, none)
    assert.equal(codeHelpFor({ platform: "railway", codeSource: "variable" }), "railway-variable")
    assert.equal(codeHelpFor({ platform: "railway", codeSource: "derived" }), "railway-derived", "an older template has no variable")
    assert.equal(codeHelpFor({ platform: "railway", codeSource: null }), "railway-derived")
    assert.equal(codeHelpFor({ platform: "compose", codeSource: "derived" }), "compose")
    assert.equal(codeHelpFor({ platform: "compose", codeSource: "variable" }), "compose")
    assert.equal(codeHelpFor({ platform: "server", codeSource: "derived" }), "other")
  })

  await test("no route gives the setup code out: only the two setup routes touch it, and they use it only to check or to say where it comes from", () => {
    const root = fileURLToPath(new URL("..", import.meta.url))
    const routes: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/^route\.tsx?$/.test(entry.name)) routes.push(path)
      }
    }
    walk(join(root, "app"))
    assert.ok(routes.length > 20)
    const touching = routes.filter((path) => /setup-code|setupCode|ASCRIVIA_SETUP_CODE/.test(readFileSync(path, "utf8"))).map((path) => relative(root, path).split(sep).join("/"))
    assert.deepEqual(touching.sort(), ["app/api/setup/owner/route.ts", "app/api/setup/route.ts"])
    const status = readFileSync(join(root, "app/api/setup/route.ts"), "utf8")
    assert.match(status, /import \{ setupCodeSource \} from "@\/lib\/server\/setup-code"/, "it can only say where the code comes from")
    assert.ok(!/setupCode\(/.test(status))
    const owner = readFileSync(join(root, "app/api/setup/owner/route.ts"), "utf8")
    assert.equal(owner.match(/setupCode\(\)/g)?.length, 1, "the owner route reads the code once, to hand it to the check")
    assert.ok(!/reply\([^)]*setupCode/.test(owner))
    // Nothing else shown to the browser mentions it: the page's strings only ever say where to look.
    for (const path of ["lib/server/circle-access.ts", "lib/server/setup-code.ts"]) {
      const source = readFileSync(join(root, path), "utf8")
      assert.ok(!/(Error|refuse)\([^)]*\$\{[^}]*(setupCode|expected|wanted)/.test(source), `${path} puts the code in no message`)
    }
  })

  await test("if the rest of setup fails, the account is taken back and setup can be tried again", async () => {
    const { db, auth, deps } = world()
    const broken: CloudDb = { ...db, commit: async () => { throw new Error("database went away") } }
    const failed = await createOwner({ ...deps, db: broken }, SETUP)
    expectRefused(failed, 500, /try again/i)
    assert.equal(auth.users.length, 0)
    assert.ok((await createOwner(deps, SETUP)).ok)
  })

  /* ---------- joining from an invite link ----------------------------------------------- */

  await test("a valid invite link makes an account that's marked, has its profile at once, and counts one use", async () => {
    const { db, auth, deps, code, owner } = await circleWithInvite({ maxUses: 5 })
    const joined = await joinCircle(deps, { ...JOIN, code })
    assert.ok(joined.ok)
    if (!joined.ok) return
    const account = auth.users.find((user) => user.id === joined.userId)
    assert.deepEqual(account?.app_metadata, { ...MEMBER_MARK })
    assert.equal(account?.email, "nell@example.com")
    assert.equal((await db.get<User>("users", joined.userId))?.handle, "nell_writes")
    assert.equal(await db.count("activity", { actorId: joined.userId, kind: "joined" }), 1)
    assert.equal((await db.get<GroupInvite>("groupInvites", code))?.uses, 1)
    // They aren't an owner, and they're in the circle with everyone.
    assert.equal(await db.get("siteRoles", joined.userId), null)
    const nell = createLocalCommunityApi(db, () => joined.userId)
    assert.equal((await nell.getCircle()).memberCount, 2)
    assert.ok((await nell.listCircleMembers()).some((member) => member.user.id === owner))
  })

  await test("an invite link that's wrong, expired, used up or taken back makes no account and says why", async () => {
    const { db, auth, deps, code, community } = await circleWithInvite({ maxUses: 1 })
    const before = auth.users.length
    expectRefused(await joinCircle(deps, { ...JOIN, code: "no-such-invite" }), 404, /isn't here/)
    expectRefused(await joinCircle(deps, { ...JOIN, code: "" }), 404)
    expectRefused(await joinCircle(deps, JOIN), 404)

    const expired = (await community.createInvite({ days: 1, maxUses: 5 })).invite
    await db.put("groupInvites", { ...expired, expiresAt: new Date(Date.now() - 60_000).toISOString(), revision: expired.revision + 1 })
    expectRefused(await joinCircle(deps, { ...JOIN, code: expired.id }), 410, /run out/)

    const taken = (await community.createInvite({ days: 7, maxUses: 5 })).invite
    await community.revokeInvite(taken.id)
    expectRefused(await joinCircle(deps, { ...JOIN, code: taken.id }), 410, /taken back/)

    assert.ok((await joinCircle(deps, { ...JOIN, code })).ok)
    expectRefused(await joinCircle(deps, { ...JOIN, email: "other@example.com", handle: "other_one", code }), 410, /as many times/)
    assert.equal(auth.users.length, before + 1, "only the one that worked made an account")
    assert.equal((await db.get<GroupInvite>("groupInvites", code))?.uses, 1)
  })

  await test("joining checks the name, handle, email and password, and an email or handle already in use doesn't spend the link", async () => {
    const { db, auth, deps, code } = await circleWithInvite({ maxUses: 5 })
    expectRefused(await joinCircle(deps, { ...JOIN, code, displayName: "" }), 400)
    expectRefused(await joinCircle(deps, { ...JOIN, code, handle: "Bad Handle" }), 400)
    expectRefused(await joinCircle(deps, { ...JOIN, code, email: "nope" }), 400)
    expectRefused(await joinCircle(deps, { ...JOIN, code, password: "1234567" }), 400, /at least 8/)
    expectRefused(await joinCircle(deps, { ...JOIN, code, handle: "mara_vale" }), 409, /handle is taken/)
    expectRefused(await joinCircle(deps, { ...JOIN, code, email: "MARA@example.com" }), 409, /already an account with that email/)
    assert.equal(auth.users.length, 1)
    assert.equal((await db.get<GroupInvite>("groupInvites", code))?.uses, 0)
  })

  await test("a link with one use left lets one of two people in at once, and the other's account is taken back", async () => {
    const { db, auth, deps, code } = await circleWithInvite({ maxUses: 1 })
    const [first, second] = await Promise.all([
      joinCircle(deps, { ...JOIN, code }),
      joinCircle(deps, { displayName: "Bo", handle: "bo_reads", email: "bo@example.com", password: "yet another password", code }),
    ])
    assert.equal([first, second].filter((outcome) => outcome.ok).length, 1)
    assert.equal(auth.users.length, 2, "the owner and one of them")
    assert.equal((await db.get<GroupInvite>("groupInvites", code))?.uses, 1)
    assert.equal(await db.count("users", { house: null }), 2)
  })

  await test("if making the profile fails, the account is taken back and the link's use is given back", async () => {
    const { db, auth, deps, code } = await circleWithInvite({ maxUses: 1 })
    const failing: CloudDb = { ...db, commit: async () => { throw new Error("database went away") } }
    expectRefused(await joinCircle({ ...deps, db: failing }, { ...JOIN, code }), 500, /try again/)
    assert.equal(auth.users.length, 1)
    assert.equal((await db.get<GroupInvite>("groupInvites", code))?.uses, 0)
    // The same handle taken by someone else at the same moment (the database's unique index) says so.
    const clash: CloudDb = { ...db, commit: async () => { throw Object.assign(new Error("duplicate key value"), { code: "23505" }) } }
    expectRefused(await joinCircle({ ...deps, db: clash }, { ...JOIN, code }), 409, /handle was just taken/)
    assert.equal((await db.get<GroupInvite>("groupInvites", code))?.uses, 0)
    assert.ok((await joinCircle(deps, { ...JOIN, code })).ok)
  })

  await test("someone holding a link sees whose it is and who runs the circle; someone already in is told they're in", async () => {
    const { db, deps, code, owner, community } = await circleWithInvite({ maxUses: 5 })
    const visitor = await createLocalCommunityApi(db, () => null).getInvite(code)
    assert.equal(visitor?.circle.name, "The Tuesday Writers")
    assert.equal(visitor?.invitedBy.displayName, "Mara Vale")
    assert.equal(visitor?.ownerName, "Mara Vale")
    assert.equal(visitor?.problem, null)
    assert.equal(visitor?.member, false)
    // A co-owner's invite still names the owner.
    const joined = await joinCircle(deps, { ...JOIN, code })
    assert.ok(joined.ok)
    if (!joined.ok) return
    await community.setSiteRole(joined.userId, "admin")
    const fromCoOwner = await createLocalCommunityApi(db, () => joined.userId).createInvite({ days: 7, maxUses: 1 })
    const seen = await createLocalCommunityApi(db, () => null).getInvite(fromCoOwner.invite.id)
    assert.equal(seen?.invitedBy.displayName, "Nell Ward")
    assert.equal(seen?.ownerName, "Mara Vale")
    // Already signed in: the page says they're in.
    assert.equal((await createLocalCommunityApi(db, () => joined.userId).getInvite(code))?.member, true)
    assert.equal((await createLocalCommunityApi(db, () => owner).getInvite(code))?.member, true)
    // A link that can't be used says why, to anyone.
    await community.revokeInvite(code)
    assert.match((await createLocalCommunityApi(db, () => null).getInvite(code))?.problem ?? "", /taken back/)
    assert.equal(await createLocalCommunityApi(db, () => null).getInvite("no-such-invite"), null)
  })

  await test("invite codes are long, and the link opens /join", async () => {
    const { code, community } = await circleWithInvite()
    assert.ok(code.length >= INVITE_CODE_LENGTH && code.length >= 20)
    const [view] = await community.listInvites()
    assert.equal(view.link, `/join/${code}`)
    assert.equal(inviteProblem({ ...view.invite, revokedAt: null, uses: 0 }), null)
  })

  /* ---------- who may get a profile ----------------------------------------------------- */

  await test("only accounts the circle made, or ones in ASCRIVIA_ADMIN_IDS, get a profile on first sign-in", async () => {
    const db = createMemoryDb()
    const stranger = { userId: "usr_stranger", displayName: "Stranger", handle: "stranger_one" }
    const refused = createAccountService(db, stranger).ensureProfile()
    await assert.rejects(refused, (error: unknown) => error instanceof CommunityError && error.code === "forbidden" && error.message === NOT_IN_CIRCLE)
    assert.equal(await db.get("users", "usr_stranger"), null)
    assert.match(NOT_IN_CIRCLE, /invite link/)
    // A marked account whose profile a crash left out gets it.
    const made = await createAccountService(db, { ...stranger, provisioned: true }).ensureProfile()
    assert.equal(made.handle, "stranger_one")
    // An admin id needs no mark.
    const root = await createAccountService(db, { userId: "usr_root", displayName: "Root", handle: "root_one" }, { adminIds: new Set(["usr_root"]) }).ensureProfile()
    assert.equal(root.id, "usr_root")
    // Someone who already has a profile keeps getting it, whatever their token says.
    assert.equal((await createAccountService(db, stranger).ensureProfile()).id, "usr_stranger")
    // A deleted sign-in is still signed out, ahead of everything else.
    await assert.rejects(
      createAccountService(db, { userId: "usr_gone", displayName: "Gone", handle: "gone_one" }, { signInExists: async () => false }).ensureProfile(),
      (error: unknown) => error instanceof CommunityError && error.code === "signed-out",
    )
  })

  await test("the mark comes from the sign-in's app_metadata, which a signed-in person can't set for themselves", () => {
    assert.ok(isMemberMark({ ascrivia: "member", provider: "email" }))
    for (const unmarked of [undefined, null, {}, { ascrivia: "admin" }, { ascrivia: true }, "member", []]) assert.ok(!isMemberMark(unmarked))
    const secret = "super-secret-jwt-token-with-at-least-32-characters-long"
    const token = (claims: object) => {
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
      const head = part({ alg: "HS256", typ: "JWT" })
      const body = part(claims)
      return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`
    }
    const base = { role: "authenticated", sub: "uid-1", exp: Math.floor(Date.now() / 1000) + 3600 }
    // The mark is read from the signed token only; user_metadata (which people can change) isn't it.
    const marked = verifyAccessToken(token({ ...base, app_metadata: { ascrivia: "member" }, user_metadata: {} }), secret)
    assert.ok(isMemberMark(marked?.app_metadata))
    const forged = verifyAccessToken(token({ ...base, app_metadata: {}, user_metadata: { ascrivia: "member" } }), secret)
    assert.ok(!isMemberMark(forged?.app_metadata))
  })

  await test("the server's dispatch makes no profile for an unmarked sign-in, and the marked one works", async () => {
    const db = createMemoryDb()
    const call = { service: "account", method: "ensureProfile", args: [] }
    const refused = await dispatchCloudCall(call, { db, identity: { userId: "usr_x", displayName: "X", handle: "xray_one" } })
    assert.ok(!refused.ok && refused.error.code === "forbidden" && refused.error.message === NOT_IN_CIRCLE)
    const allowed = await dispatchCloudCall(call, { db, identity: { userId: "usr_x", displayName: "X", handle: "xray_one", provisioned: true } })
    assert.ok(allowed.ok)
    const viaAdmin = await dispatchCloudCall(call, { db, identity: { userId: "usr_y", displayName: "Y", handle: "yankee_one" }, adminIds: new Set(["usr_y"]) })
    assert.ok(viaAdmin.ok)
  })

  /* ---------- spare keys ---------------------------------------------------------------- */

  await test("spare keys come in sets of eight easy-to-read, one-of-a-kind codes, read the way people type them", () => {
    const keys = newSpareKeys()
    assert.equal(keys.length, 8)
    assert.equal(new Set(keys).size, 8)
    for (const key of keys) assert.match(key, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/)
    assert.equal(normalizeSpareKey(" 7k4m pq2x-9drf "), "7K4MPQ2X9DRF")
    assert.equal(normalizeSpareKey("O0IL-1111-0000"), "001111110000")
    assert.notDeepEqual(newSpareKeys(), newSpareKeys())
  })

  await test("a spare key opens only the account it was made for, however it's typed", () => {
    assert.equal(spareKeyHash(SECRET, "user-1", "7K4M-PQ2X-9DRF"), spareKeyHash(SECRET, "user-1", "7k4mpq2x9drf"))
    assert.notEqual(spareKeyHash(SECRET, "user-1", "7K4M-PQ2X-9DRF"), spareKeyHash(SECRET, "user-2", "7K4M-PQ2X-9DRF"))
    assert.notEqual(spareKeyHash(SECRET, "user-1", "7K4M-PQ2X-9DRF"), spareKeyHash(deriveSecret("other", "x".repeat(40)), "user-1", "7K4M-PQ2X-9DRF"))
    assert.match(spareKeyHash(SECRET, "user-1", "7K4M-PQ2X-9DRF"), /^[0-9a-f]{64}$/)
  })

  await test("each spare key works once; a wrong or reused key, or another account's, doesn't", async () => {
    const db = createMemoryDb()
    const keys = await replaceSpareKeys(db, SECRET, "owner-1")
    const other = await replaceSpareKeys(db, SECRET, "owner-2")
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", other[0]), false, "another account's key")
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", "AAAA-AAAA-AAAA"), false, "a key that was never made")
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", ""), false)
    assert.equal(await spendSpareKey(db, SECRET, "nobody", keys[0]), false, "an account with no keys")
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", keys[2].toLowerCase().replace(/-/g, " ")), true)
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", keys[2]), false, "used already")
    assert.equal(await spareKeysLeft(db, "owner-1"), 7)
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", keys[0]), true, "the others still work")
    assert.equal(await spareKeysLeft(db, "owner-2"), 8, "another account's keys are untouched")
  })

  await test("two people using the same spare key at once: one gets in", async () => {
    const db = createMemoryDb()
    const keys = await replaceSpareKeys(db, SECRET, "owner-1")
    const tries = await Promise.all([spendSpareKey(db, SECRET, "owner-1", keys[4]), spendSpareKey(db, SECRET, "owner-1", keys[4]), spendSpareKey(db, SECRET, "owner-1", keys[4])])
    assert.equal(tries.filter(Boolean).length, 1)
  })

  await test("a new set of spare keys ends the old set", async () => {
    const db = createMemoryDb()
    const old = await replaceSpareKeys(db, SECRET, "owner-1")
    const fresh = await replaceSpareKeys(db, SECRET, "owner-1")
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", old[0]), false)
    assert.equal(await spendSpareKey(db, SECRET, "owner-1", fresh[0]), true)
  })

  await test("spare keys are compared in constant time: every stored key, by the same call, whichever matches", async () => {
    const db = createMemoryDb()
    const keys = await replaceSpareKeys(db, SECRET, "owner-1")
    const real = crypto.timingSafeEqual
    let calls = 0
    crypto.timingSafeEqual = ((a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
      calls += 1
      return real(a, b)
    }) as typeof crypto.timingSafeEqual
    syncBuiltinESMExports()
    try {
      const counted = async (key: string) => {
        calls = 0
        await spendSpareKey(db, SECRET, "owner-1", key)
        return calls
      }
      assert.equal(await counted("AAAA-AAAA-AAAA"), SPARE_KEY_COUNT, "a key that matches nothing")
      assert.equal(await counted(keys[7]), SPARE_KEY_COUNT, "a key that matches the last")
      assert.equal(await counted(keys[0]), SPARE_KEY_COUNT, "a key that matches the first")
      assert.equal(await counted(keys[0]), SPARE_KEY_COUNT, "a key that was used")
    } finally {
      crypto.timingSafeEqual = real
      syncBuiltinESMExports()
    }
    assert.ok(safeEqual("same", "same") && !safeEqual("same", "samf") && !safeEqual("short", "a much longer secret"))
  })

  /* ---------- the server's recovery code ------------------------------------------------ */

  await test("the recovery code is off unless both settings are there and it's long enough; it works for an hour after the server starts", () => {
    const started = 1_800_000_000_000
    const code = "mowing season starts in april"
    assert.deepEqual(recoverySetting({}, started, started), { on: false, reason: "unset" })
    assert.deepEqual(recoverySetting({ ASCRIVIA_RECOVERY_EMAIL: "mara@example.com" }, started, started), { on: false, reason: "unset" })
    assert.deepEqual(recoverySetting({ ASCRIVIA_RECOVERY_EMAIL: "mara@example.com", ASCRIVIA_RECOVERY_CODE: "x".repeat(MIN_RECOVERY_CODE - 1) }, started, started), { on: false, reason: "short" })
    const env = { ASCRIVIA_RECOVERY_EMAIL: " Mara@Example.com ", ASCRIVIA_RECOVERY_CODE: ` ${code} ` }
    assert.deepEqual(recoverySetting(env, started + 1000, started), { on: true, email: "mara@example.com", code, until: new Date(started + RECOVERY_WINDOW_MS) })
    assert.deepEqual(recoverySetting(env, started + RECOVERY_WINDOW_MS + 1, started), { on: false, reason: "expired" })
    assert.equal(MIN_RECOVERY_CODE, 12)
  })

  await test("the recovery code lets the owner in once, even after a restart; a wrong code or email is just a wrong key", async () => {
    const { db, auth, deps } = world()
    assert.ok((await createOwner(deps, SETUP)).ok)
    const started = Date.now() - 60_000
    const env = { ASCRIVIA_RECOVERY_EMAIL: "mara@example.com", ASCRIVIA_RECOVERY_CODE: "mowing season starts in april" }
    const recover = (email: string, key: string, over: Partial<Parameters<typeof recoverAccount>[0]> = {}) =>
      recoverAccount({ ...deps, env, started, ...over }, { email, key })

    for (const [email, key] of [["mara@example.com", "mowing season starts in may"], ["sam@example.com", "mowing season starts in april"], ["", "mowing season starts in april"], ["mara@example.com", ""]]) {
      expectRefused(await recover(email, key), 400, new RegExp(RECOVERY_FAILED.slice(0, 20)))
    }
    assert.equal(auth.links.length, 0, "no link for any of those")
    assert.equal(await db.count("accountSecrets", { usedAt: { gte: "0" } }), 0, "and the code isn't used up by them")

    const worked = await recover(" MARA@example.com ", " mowing season starts in april ")
    assert.ok(worked.ok)
    if (worked.ok) {
      assert.match(worked.tokenHash, /^hashed-token-/)
      assert.equal(worked.left, null)
    }
    assert.equal(auth.links.length, 1)
    // Used: the same code does nothing again, as if the server had restarted with it.
    expectRefused(await recover("mara@example.com", "mowing season starts in april"), 400)
    expectRefused(await recoverAccount({ ...deps, env, started }, { email: "mara@example.com", key: "mowing season starts in april" }), 400)
    assert.equal(auth.links.length, 1)
    // A different code on the same server is a fresh one.
    const second = await recoverAccount({ ...deps, env: { ...env, ASCRIVIA_RECOVERY_CODE: "a second long recovery code" }, started }, { email: "mara@example.com", key: "a second long recovery code" })
    assert.ok(second.ok)
  })

  await test("the recovery code is refused after its hour, and when the settings aren't there", async () => {
    const { deps, auth } = world()
    assert.ok((await createOwner(deps, SETUP)).ok)
    const env = { ASCRIVIA_RECOVERY_EMAIL: "mara@example.com", ASCRIVIA_RECOVERY_CODE: "mowing season starts in april" }
    const started = Date.now() - RECOVERY_WINDOW_MS - 5_000
    expectRefused(await recoverAccount({ ...deps, env, started }, { email: "mara@example.com", key: "mowing season starts in april" }), 400)
    expectRefused(await recoverAccount({ ...deps, env: {}, started: Date.now() }, { email: "mara@example.com", key: "mowing season starts in april" }), 400)
    assert.equal(auth.links.length, 0)
  })

  await test("a spare key lets the owner in with a one-time token, once, and says how many are left", async () => {
    const { deps, auth } = world()
    const made = await createOwner(deps, SETUP)
    assert.ok(made.ok)
    if (!made.ok) return
    const keys = made.spareKeys
    const worked = await recoverAccount({ ...deps, env: {} }, { email: "Mara@example.com", key: keys[0].toLowerCase() })
    assert.ok(worked.ok)
    if (worked.ok) assert.equal(worked.left, 7)
    assert.equal(auth.links.at(-1)?.email, "mara@example.com")
    // Everything that's wrong gets the one answer.
    const answers = [
      await recoverAccount({ ...deps, env: {} }, { email: "mara@example.com", key: keys[0] }),
      await recoverAccount({ ...deps, env: {} }, { email: "mara@example.com", key: "AAAA-AAAA-AAAA" }),
      await recoverAccount({ ...deps, env: {} }, { email: "nobody@example.com", key: keys[1] }),
      await recoverAccount({ ...deps, env: {} }, { email: 42, key: keys[1] }),
    ]
    for (const answer of answers) expectRefused(answer, 400, /That didn't work/)
    assert.equal(new Set(answers.map((answer) => (answer.ok ? "" : answer.message))).size, 1)
    assert.equal(auth.links.length, 1, "only the one that worked made a token")
    assert.ok((await recoverAccount({ ...deps, env: {} }, { email: "mara@example.com", key: keys[1] })).ok, "the others still work")
  })

  /* ---------- reset links ------------------------------------------------------------------ */

  await test("a reset link goes to our own page with the token, and asking says the same thing for every address", async () => {
    const { db, auth, deps } = world()
    assert.ok((await createOwner(deps, SETUP)).ok)
    const link = await recoveryLink(deps.admin, `${BASE}/`, "Mara@Example.com")
    assert.equal(link, `${BASE}/reset-password?token_hash=${auth.links.at(-1)?.hash}&type=recovery`)
    assert.equal(await recoveryLink(deps.admin, BASE, "nobody@example.com"), null)

    const sent: { to: unknown; subject: string; text: string }[] = []
    const send = async (message: { to: unknown; subject: string; text: string }) => {
      sent.push(message)
      return { sent: true }
    }
    const ask = (email: string, available = true) =>
      requestResetLink({ db, admin: deps.admin, base: BASE, emailAvailable: async () => available, send: send as never }, normalizeEmail(email), true)
    const known = await ask("mara@example.com")
    const unknown = await ask("nobody@example.com")
    assert.deepEqual(known, unknown, "no sign of which has an account")
    assert.deepEqual(known, { sent: true, ownerName: null })
    // Only the real account got an email, with a link that opens our page.
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, "mara@example.com")
    assert.match(sent[0].subject, /Choose a new password for The Tuesday Writers/)
    assert.match(sent[0].text, new RegExp(`${BASE}/reset-password\\?token_hash=hashed-token-\\d+&type=recovery`))
    // Without email it says so, the same way for every address, and names who to ask.
    const offKnown = await ask("mara@example.com", false)
    const offUnknown = await ask("nobody@example.com", false)
    assert.deepEqual(offKnown, offUnknown)
    assert.deepEqual(offKnown, { sent: false, ownerName: "Mara Vale" })
    assert.equal(sent.length, 1, "and sends nothing")
  })

  await test("asking for a reset link answers before the email is sent, so even how long it takes says nothing", async () => {
    const { db, deps } = world()
    assert.ok((await createOwner(deps, SETUP)).ok)
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    let delivered = false
    const send = async () => {
      await slow
      delivered = true
      return { sent: true }
    }
    const answer = await requestResetLink({ db, admin: deps.admin, base: BASE, emailAvailable: async () => true, send: send as never }, "mara@example.com")
    assert.deepEqual(answer, { sent: true, ownerName: null })
    assert.equal(delivered, false)
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(delivered, true)
  })

  await test("a failing email service doesn't break asking for a link", async () => {
    const { db, deps } = world()
    assert.ok((await createOwner(deps, SETUP)).ok)
    const send = async () => ({ sent: false, reason: "Resend didn't accept this API key." })
    const logged: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => void logged.push(args.join(" "))
    try {
      const answer = await requestResetLink({ db, admin: deps.admin, base: BASE, emailAvailable: async () => true, send }, "mara@example.com", true)
      assert.deepEqual(answer, { sent: true, ownerName: null })
    } finally {
      console.error = original
    }
    assert.ok(logged.some((line) => String(line).includes("Resend didn't accept")))
  })

  /* ---------- who may make a reset link for whom ------------------------------------------ */

  await test("a reset link is only for someone below you: owners for co-owners and members, co-owners for members, never for yourself or an owner", async () => {
    const roles = [...SITE_ROLES, null]
    const allowed = Object.fromEntries(roles.map((actor) => [String(actor), roles.filter((target) => canMakeResetLink(actor, target)).map(String)]))
    assert.deepEqual(allowed, { owner: ["admin", "null"], admin: ["null"], null: [] })

    const { db, deps, owner, community } = await circleWithInvite({ maxUses: 5 })
    const join = async (name: string, handle: string, email: string) => {
      const found = await joinCircle(deps, { displayName: name, handle, email, password: "a long enough password", code: (await community.createInvite({ days: 7, maxUses: 1 })).invite.id })
      assert.ok(found.ok)
      return found.ok ? found.userId : ""
    }
    const coOwner = await join("Cy", "cy_writes", "cy@example.com")
    const member = await join("Bo", "bo_reads", "bo@example.com")
    const otherOwner = await join("Di", "di_writes", "di@example.com")
    await community.setSiteRole(coOwner, "admin")
    await community.setSiteRole(otherOwner, "owner")
    const made: string[] = []
    const as = (userId: string) => createLocalCommunityApi(db, () => userId, { makeResetLink: async (target) => (made.push(target), `${BASE}/reset-password?token_hash=${target}&type=recovery`) })

    assert.deepEqual(await as(owner).makeResetLink(member), { link: `${BASE}/reset-password?token_hash=${member}&type=recovery` })
    assert.ok((await as(owner).makeResetLink(coOwner)).link.includes(coOwner))
    assert.ok((await as(coOwner).makeResetLink(member)).link.includes(member))
    assert.deepEqual(made, [member, coOwner, member])

    const expectCode = async (run: () => Promise<unknown>, code: string, pattern?: RegExp) => {
      await assert.rejects(run, (error: unknown) => error instanceof CommunityError && error.code === code && (!pattern || pattern.test(error.message)))
    }
    await expectCode(() => as(owner).makeResetLink(otherOwner), "forbidden", /spare key/)
    await expectCode(() => as(coOwner).makeResetLink(owner), "forbidden", /Only the owner/)
    await expectCode(() => as(coOwner).makeResetLink(otherOwner), "forbidden")
    await expectCode(() => as(coOwner).makeResetLink(coOwner), "invalid", /your own password/)
    await expectCode(() => as(owner).makeResetLink(owner), "invalid", /your own password/)
    await expectCode(() => as(member).makeResetLink(coOwner), "forbidden", /owner and co-owners/)
    await expectCode(() => as(owner).makeResetLink("usr_ascrivia"), "not-found")
    await expectCode(() => as(owner).makeResetLink("no-such-writer"), "not-found")
    await expectCode(() => createLocalCommunityApi(db, () => null).makeResetLink(member), "signed-out")
    // Nothing to make links with: the circle's server hasn't given the means.
    await expectCode(() => createLocalCommunityApi(db, () => owner).makeResetLink(member), "invalid")
    assert.equal(made.length, 3, "none of the refused ones made a link")
    // Admin's list tells the screen who each person is, so the button shows only where it works.
    const writers = await createLocalCommunityApi(db, () => owner).adminListWriters()
    const roleOf = (id: string) => writers.items.find((view) => view.user.id === id)?.role
    assert.equal(roleOf(owner), "owner")
    assert.equal(roleOf(coOwner), "admin")
    assert.equal(roleOf(member), null)
  })

  /* ---------- changing your own account ---------------------------------------------------- */

  await test("an email changes at once for the right password, and not for a wrong one, a taken address or the same one", async () => {
    const { auth, deps, db } = world()
    const made = await createOwner(deps, SETUP)
    assert.ok(made.ok)
    if (!made.ok) return
    await auth.admin.createUser({ email: "taken@example.com", password: "whatever long" })
    const account = { db, admin: deps.admin, secret: SECRET, passwordIsRight: async (email: string, password: string) => email === "mara@example.com" && password === SETUP.password }
    expectRefused(await changeEmail(account, made.userId, { email: "new@example.com", password: "wrong password" }), 400, /password isn't right/)
    expectRefused(await changeEmail(account, made.userId, { email: "new@example.com", password: "" }), 400, /current password/)
    expectRefused(await changeEmail(account, made.userId, { email: "not-an-email", password: SETUP.password }), 400, /new email/)
    expectRefused(await changeEmail(account, made.userId, { email: "Mara@example.com", password: SETUP.password }), 400, /already sign in with/)
    expectRefused(await changeEmail(account, made.userId, { email: "taken@example.com", password: SETUP.password }), 409, /already an account/)
    expectRefused(await changeEmail(account, "no-such-user", { email: "new@example.com", password: SETUP.password }), 404)
    assert.equal(auth.users[0].email, "mara@example.com", "nothing changed yet")
    const changed = await changeEmail(account, made.userId, { email: " New@Example.com ", password: SETUP.password })
    assert.deepEqual(changed, { ok: true, email: "new@example.com" })
    assert.equal(auth.users[0].email, "new@example.com")
  })

  await test("new spare keys are the owner's, with the password, and end the old set", async () => {
    const { auth, deps, db, owner, code } = await circleWithInvite({ maxUses: 5 })
    const account = { db, admin: deps.admin, secret: SECRET, passwordIsRight: async (_email: string, password: string) => password === SETUP.password }
    const before = (await db.get<SpareKeysRecord>("accountSecrets", `spare-keys:${owner}`))?.keys.map((entry) => entry.hash)
    expectRefused(await makeSpareKeys(account, owner, { password: "wrong password" }), 400, /password isn't right/)
    const fresh = await makeSpareKeys(account, owner, { password: SETUP.password })
    assert.ok(fresh.ok)
    if (fresh.ok) {
      assert.equal(fresh.keys.length, 8)
      assert.equal(await spendSpareKey(db, SECRET, owner, fresh.keys[0]), true)
    }
    assert.notDeepEqual((await db.get<SpareKeysRecord>("accountSecrets", `spare-keys:${owner}`))?.keys.map((entry) => entry.hash), before)
    // A member has none to make.
    const joined = await joinCircle(deps, { ...JOIN, code })
    assert.ok(joined.ok)
    if (joined.ok) expectRefused(await makeSpareKeys(account, joined.userId, { password: SETUP.password }), 403, /owner/)
    // ASCRIVIA_ADMIN_IDS counts as owner here too.
    if (joined.ok) assert.ok((await makeSpareKeys({ ...account, adminIds: new Set([joined.userId]) }, joined.userId, { password: SETUP.password })).ok)
    assert.equal(auth.users.length, 2)
  })

  await test("deleting an account takes its spare keys with it", async () => {
    const { db, owner } = await circleWithInvite()
    assert.equal(await spareKeysLeft(db, owner), 8)
    const { deleteAccountData } = await import("../lib/community/removal")
    const { createForumKernel } = await import("../lib/community/forum-kernel")
    const kernel = createForumKernel({ db, getActorId: () => owner, isServerOwner: () => false, notify: async () => {}, addActivity: async () => {} })
    await deleteAccountData(kernel, owner)
    assert.equal(await spareKeysLeft(db, owner), 0)
  })

  await test("the owner is whoever the database or ASCRIVIA_ADMIN_IDS says, and co-owners and members aren't", async () => {
    const db = createMemoryDb()
    await db.put("siteRoles", { id: "usr_owner", userId: "usr_owner", role: "owner", grantedBy: null, grantedAt: "2026-01-01T00:00:00.000Z" } satisfies SiteRoleRecord)
    await db.put("siteRoles", { id: "usr_co", userId: "usr_co", role: "admin", grantedBy: "usr_owner", grantedAt: "2026-01-01T00:00:00.000Z" } satisfies SiteRoleRecord)
    const deps = { db, adminIds: new Set(["usr_server"]) }
    assert.equal(await siteRoleOf(deps, "usr_owner"), "owner")
    assert.equal(await siteRoleOf(deps, "usr_co"), "admin")
    assert.equal(await siteRoleOf(deps, "usr_server"), "owner", "an account set on the server is always an owner")
    assert.equal(await siteRoleOf(deps, "usr_member"), null)
    assert.equal(await isOwner(deps, "usr_co"), false)
    assert.equal(await isOwner(deps, "usr_server"), true)
  })

  await test("Settings lists its sections from one registry, and each is seen only by who it is for", async () => {
    const { DEFAULT_SECTION, SECTIONS, SETTINGS_GROUPS, canSeeSection, findSections, sectionById, visibleSections } = await import("../components/settings/sections")
    const ids = SECTIONS.map((section) => section.id)
    assert.equal(new Set(ids).size, ids.length, "ids are unique: they're the ?tab= values")
    assert.ok(sectionById(DEFAULT_SECTION), "the section Settings opens on exists")
    assert.ok(SECTIONS.every((section) => SETTINGS_GROUPS.some((group) => group.id === section.group)))
    assert.ok(SECTIONS.every((section) => section.label && section.affects && section.description && section.keywords && typeof section.load === "function"), "each says who it affects")
    // Each section's component is a file of its own with a default export (what `load` imports).
    const { existsSync } = await import("node:fs")
    for (const section of SECTIONS) assert.ok(existsSync(new URL(`../components/settings/sections/${section.id}-section.tsx`, import.meta.url)), `${section.id} has components/settings/sections/${section.id}-section.tsx`)

    const labels = (role: Parameters<typeof visibleSections>[0]) => visibleSections(role).map((section) => section.id)
    assert.deepEqual(labels(null), ["account", "appearance", "usage", "apps", "people", "about"], "a member sees their own, what the circle costs, its apps and its people")
    assert.deepEqual(labels("admin"), ["account", "appearance", "usage", "apps", "people", "circle", "inbox", "about"], "a co-owner looks after the circle")
    assert.deepEqual(labels("owner"), ["account", "appearance", "usage", "apps", "people", "circle", "inbox", "address", "about"], "the owner also has the web address; email is an app now")
    assert.equal(canSeeSection(sectionById("usage")!, null), true, "everyone sees what the circle costs")
    assert.equal(sectionById("usage")!.group, "circle")
    assert.equal(canSeeSection(sectionById("address")!, "admin"), false)
    assert.equal(sectionById("email"), null, "Settings → Email became the Email app's page")
    assert.equal(canSeeSection(sectionById("apps")!, null), true, "everyone can see which apps the circle uses; only the owner changes them")
    assert.equal(sectionById("apps")!.group, "circle")
    // The Find box looks in names, descriptions and keywords, only among what's visible.
    assert.deepEqual(findSections("domain", "owner").map((section) => section.id), ["address"])
    assert.deepEqual(findSections("domain", "admin"), [])
    assert.deepEqual(findSections("PASSWORD", null).map((section) => section.id), ["account", "people"])
    assert.deepEqual(findSections("railway cost", null).map((section) => section.id), ["usage"], "the Find box finds Usage by what it's about")
    assert.deepEqual(findSections("chip in", "owner").map((section) => section.id), ["usage", "circle"])
    assert.deepEqual(findSections("resend", null).map((section) => section.id), ["apps"], "the Find box finds the Email app by what it's called")
    assert.deepEqual(findSections("discord", "owner").map((section) => section.id), ["apps"])
    assert.equal(findSections("", null).length, 6)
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
