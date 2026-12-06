// The circle's access to its own Railway project. The owner connects it in Settings → Usage (Login with
// Railway: still signed in to Railway, they press Authorize) or pastes a project token. It's optional:
// without it Usage still shows what the app can measure itself. The access is kept in the database,
// sealed (AES-256-GCM under a key from JWT_SECRET, like the email key) and never sent to a browser,
// until the owner removes it.
//
// OAuth access tokens last an hour and refresh themselves when used. The refresh token lasts a year from
// when it was issued and ROTATES on every refresh, and Railway ends the whole authorization if a rotated
// one is used again, so refreshing is done one at a time (two callers asking at once share one refresh)
// and the new refresh token is kept at once. A daily task refreshes any that haven't been used in a month
// (keepRailwayAlive), so a quiet circle's doesn't run out.
//
// When Railway stops accepting the sign-in (removed on Railway, expired, or invalidated: Railway ended
// OAuth sessions during its incident on 2026-10-21), the circle says "Connect Railway again", never a raw
// error. From Crewtavo's services/railway.ts.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import type { RailwayConnection } from "../usage"
import { openJson, sealJson } from "./crypto"
import { deleteClient, projectAccess, RailwayError, refreshAccess, registerClient, SCOPE, type RailwayAccess, type RailwayClient } from "./railway"

export const RAILWAY_RECORD_ID = "railway"

// Tied into the seal, so what's saved can only be opened as the Railway access.
const SEAL_CONTEXT = "ascrivia:railway-access:v1"

/** Refresh tokens that haven't rotated in this long get refreshed by the daily task. */
export const KEEP_ALIVE_MS = 30 * 24 * 60 * 60_000

/** An access token with less than this left is refreshed before it's used. */
const REFRESH_BEFORE_MS = 120_000

type Env = Record<string, string | undefined>

export interface RailwayDeps {
  db: CloudDb
  // The key for the sealed access (deriveSecret("railway-access")); empty without JWT_SECRET.
  keyHex: string
  env: Env
  now?: () => number
}

const clock = (deps: RailwayDeps) => (deps.now ?? Date.now)()

interface SealedAccess {
  // This circle's own OAuth client at Railway, with what's needed to take it back.
  client?: RailwayClient
  // The OAuth tokens, or the pasted project token (token only).
  access?: { token: string; refresh_token?: string; expires_at?: number; granted?: string }
  // When the refresh token last rotated (ms since the epoch).
  refreshedAt?: number
}

interface RailwayRecord extends CloudRecord {
  status: "disconnected" | "connected" | "error"
  method: "oauth" | "token" | null
  // Why it isn't working, in words for the owner. Never taken from an address.
  lastError: string | null
  // Railway turned the registration down, so only a project token is offered.
  oauthRefused: boolean
  projectName: string | null
  connectedBy: string | null
  connectedAt: string | null
  // SealedAccess, sealed (lib/server/crypto.ts).
  sealed: string | null
  updatedAt: string
}

interface Loaded {
  record: RailwayRecord | null
  sealed: SealedAccess | null
  // Something is saved, but this server can't open it any more: JWT_SECRET was replaced.
  unreadable: boolean
}

async function load(deps: RailwayDeps): Promise<Loaded> {
  const record = await deps.db.get<RailwayRecord>("accountSecrets", RAILWAY_RECORD_ID)
  if (!record) return { record: null, sealed: null, unreadable: false }
  if (!record.sealed) return { record, sealed: null, unreadable: false }
  try {
    return { record, sealed: openJson<SealedAccess>(deps.keyHex, record.sealed, SEAL_CONTEXT), unreadable: false }
  } catch {
    return { record, sealed: null, unreadable: true }
  }
}

const blankRecord = (at: string): RailwayRecord => ({
  id: RAILWAY_RECORD_ID,
  status: "disconnected",
  method: null,
  lastError: null,
  oauthRefused: false,
  projectName: null,
  connectedBy: null,
  connectedAt: null,
  sealed: null,
  updatedAt: at,
})

async function save(deps: RailwayDeps, previous: RailwayRecord | null, change: Partial<RailwayRecord>, sealed?: SealedAccess | null): Promise<RailwayRecord> {
  const at = new Date(clock(deps)).toISOString()
  const next: RailwayRecord = {
    ...(previous ?? blankRecord(at)),
    ...change,
    sealed: sealed === undefined ? (previous?.sealed ?? null) : sealed === null ? null : sealJson(deps.keyHex, sealed, SEAL_CONTEXT),
    updatedAt: at,
  }
  await deps.db.put("accountSecrets", next)
  return next
}

export const UNREADABLE =
  "Ascrivia can’t read the saved Railway sign-in any more, because the circle’s secret (JWT_SECRET) changed. Connect Railway again."

export const LOST = "Railway stopped accepting Ascrivia’s sign-in. That happens when the access is removed on Railway, or when Railway ends its sign-ins. Connect Railway again."

/** What Settings → Usage shows about the connection. Nothing in it is secret. */
export async function railwayConnection(deps: RailwayDeps): Promise<RailwayConnection> {
  const { record, unreadable } = await load(deps)
  const base = { method: record?.method ?? null, projectName: record?.projectName ?? null, oauthRefused: record?.oauthRefused === true }
  if (!record) return { state: "not-connected", ...base, error: null }
  if (unreadable) return { state: "lost", ...base, error: UNREADABLE }
  if (record.status === "connected") return { state: "connected", ...base, error: null }
  if (record.status === "error") return { state: "lost", ...base, error: record.lastError }
  return { state: "not-connected", ...base, error: record.lastError }
}

/** Keeps why a Railway sign-in failed, for the screen to show (never taken from the address bar). */
export async function noteRailwayError(deps: RailwayDeps, message: string): Promise<void> {
  const { record } = await load(deps)
  await save(deps, record, { lastError: message })
}

/** Railway stopped taking the sign-in (removed there, or it ran out): Usage offers to connect again. */
async function lapse(deps: RailwayDeps, error: unknown) {
  const { record } = await load(deps)
  // The log keeps Railway's reason; the screen only says what to do.
  console.warn(`Railway stopped accepting the circle's sign-in: ${error instanceof Error ? error.message : String(error)}`)
  await save(deps, record, { status: "error", lastError: LOST })
}

/** Marks the connection lost, for a call Railway refused with a good access token (it no longer reaches the project). */
export const railwayLapsed = (deps: RailwayDeps, error: unknown) => lapse(deps, error)

// One refresh at a time in this process: a second caller waits for the first one's result instead of
// spending the same refresh token again, which Railway answers by ending the whole authorization.
const LOCK = Symbol.for("ascrivia.railway-refresh")
type WithLock = typeof globalThis & { [LOCK]?: Promise<unknown> }

async function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const holder = globalThis as WithLock
  const previous = holder[LOCK] ?? Promise.resolve()
  const mine = previous.then(work, work)
  holder[LOCK] = mine.catch(() => undefined)
  return mine
}

async function refreshAndSave(deps: RailwayDeps): Promise<RailwayAccess | null> {
  return oneAtATime(async () => {
    // Read again inside the lock: a refresh that finished while this one waited already has the new token.
    const { record, sealed } = await load(deps)
    if (!record || record.status !== "connected" || !sealed?.access || !sealed.client) return null
    const access: RailwayAccess = { method: "oauth", token: sealed.access.token, refresh_token: sealed.access.refresh_token, expires_at: sealed.access.expires_at }
    if (access.expires_at && access.expires_at - clock(deps) > REFRESH_BEFORE_MS) return access
    try {
      const fresh = await refreshAccess(sealed.client, access)
      await save(deps, record, { lastError: null }, {
        ...sealed,
        access: { token: fresh.token, refresh_token: fresh.refresh_token, expires_at: fresh.expires_at, granted: fresh.granted ?? sealed.access.granted },
        refreshedAt: clock(deps),
      })
      return fresh
    } catch (error) {
      // A refused refresh token won't work later either (and neither will asking for a lot of them); anything else
      // (Railway unreachable, asking us to slow down) might.
      if (error instanceof RailwayError && error.status >= 400 && error.status < 500 && error.status !== 429) {
        await lapse(deps, error)
        return null
      }
      throw error
    }
  })
}

/**
 * Usable Railway access, refreshed when it's about to run out. Null without any: not connected, or
 * Railway just stopped accepting the sign-in (the connection says "lost" from then on). Throws a
 * RailwayError when Railway couldn't be reached to refresh, which is worth trying again later.
 */
export async function railwayAccess(deps: RailwayDeps): Promise<RailwayAccess | null> {
  const { record, sealed } = await load(deps)
  if (!record || record.status !== "connected" || !sealed?.access) return null
  if (record.method === "token") return { method: "token", token: sealed.access.token }
  if (!sealed.access.expires_at || sealed.access.expires_at - clock(deps) > REFRESH_BEFORE_MS) {
    return { method: "oauth", token: sealed.access.token, refresh_token: sealed.access.refresh_token, expires_at: sealed.access.expires_at }
  }
  return refreshAndSave(deps)
}

/**
 * This circle's OAuth client at Railway, registered once per address it signs in from. `renew` registers
 * a new one even if there is one: when the old connection was lost, the client may be what Railway forgot.
 */
export async function railwayClient(deps: RailwayDeps, redirectUri: string, name: string, options: { renew?: boolean } = {}): Promise<RailwayClient> {
  const { record, sealed } = await load(deps)
  const known = sealed?.client ?? null
  // A client from before the scope was recorded asked for SCOPE too; one made for another scope is replaced.
  if (known && !options.renew && known.redirect_uri === redirectUri && (!known.scope || known.scope === SCOPE)) return known
  let client: RailwayClient
  try {
    client = await registerClient(redirectUri, name)
  } catch (error) {
    // Railway turned the registration down: the screen offers a project token instead from now on.
    await save(deps, record, { oauthRefused: true, lastError: error instanceof Error ? error.message : String(error) })
    throw error
  }
  if (known) await deleteClient(known)
  // The old client's access ended with it, so what was connected through it is gone.
  await save(deps, record, { status: "disconnected", method: null, lastError: null, oauthRefused: false, connectedBy: null, connectedAt: null, projectName: null }, { client })
  return client
}

/** Keeps the access, after checking it reaches this circle's project. */
export async function saveRailwayAccess(deps: RailwayDeps, userId: string, access: RailwayAccess): Promise<{ projectName: string }> {
  const { name } = await projectAccess(deps.env, access)
  const { record, sealed } = await load(deps)
  const at = clock(deps)
  const common = { status: "connected" as const, lastError: null, oauthRefused: record?.oauthRefused ?? false, projectName: name, connectedBy: userId, connectedAt: new Date(at).toISOString() }
  if (access.method === "token") {
    // A project token replaces a Login with Railway client; let Railway forget that one.
    if (sealed?.client) await deleteClient(sealed.client)
    await save(deps, record, { ...common, method: "token" }, { access: { token: access.token }, refreshedAt: at })
  } else {
    await save(deps, record, { ...common, method: "oauth" }, {
      ...sealed,
      access: { token: access.token, refresh_token: access.refresh_token, expires_at: access.expires_at, granted: access.granted },
      refreshedAt: at,
    })
  }
  return { projectName: name }
}

/** Forgets Railway access and removes this circle's OAuth client there. */
export async function forgetRailway(deps: RailwayDeps): Promise<void> {
  const { sealed } = await load(deps)
  if (sealed?.client) await deleteClient(sealed.client)
  await deps.db.delete("accountSecrets", RAILWAY_RECORD_ID)
}

/** The daily task: refreshes a sign-in that hasn't rotated in a month, so it doesn't run out. */
export async function keepRailwayAlive(deps: RailwayDeps): Promise<{ refreshed: number; lapsed: number }> {
  const { record, sealed } = await load(deps)
  if (!record || record.status !== "connected" || record.method !== "oauth" || !sealed?.access?.refresh_token) return { refreshed: 0, lapsed: 0 }
  if (clock(deps) - (sealed.refreshedAt ?? 0) < KEEP_ALIVE_MS) return { refreshed: 0, lapsed: 0 }
  try {
    // Its access token ran out weeks ago, so this refreshes it.
    const access = await refreshAndSave(deps)
    return access ? { refreshed: 1, lapsed: 0 } : { refreshed: 0, lapsed: 1 }
  } catch {
    return { refreshed: 0, lapsed: 1 }
  }
}
