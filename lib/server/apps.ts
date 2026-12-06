// What the circle keeps about its apps (lib/apps/registry.ts): which are on, their settings, whether they
// are working, and each writer's own switch and settings for the personal ones.
//
//   apps             one record per app the owner has touched: `enabled`, the owner's settings `sealed`
//                    (AES-256-GCM under a key from JWT_SECRET, tied to the app, so a copy of the database
//                    can't read them and one app's record can't be opened as another's), and its `status`:
//                    "ok", "error" (with `lastError` in plain words) or "off".
//   appPreferences   one record per writer and personal app, keyed <appId>:<userId>: their `enabled`, their
//                    plain settings in `values` and the private ones (a Kindle address) sealed.
//
// Settings are never returned to a browser; routes show a secret as "key ending 1a2b" (lib/apps/fields.ts).
// The email app is the one exception to where settings live: its key and address are the circle's email
// settings (lib/server/email-settings.ts), which can also come from the server's own RESEND_API_KEY, so
// for it "on" means the circle can send email, from either place.
//
// An app is "on" only when the owner turned it on and every app it needs is on too. A personal app that's
// on is available: it still sends nothing for a writer who hasn't turned it on.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { appDef, hasPersonalSwitch, type AppId } from "../apps/registry"
import type { FieldValues } from "../apps/fields"
import type { AppStatus } from "../apps/views"
import { HOUSE_USER_ID } from "../community/groups"
import type { Notification, SiteRoleRecord, User } from "../community/types"
import { openJson, sealJson } from "./crypto"
import { loadEmailConfig, resolveMailer } from "./email-settings"

export interface AppsDeps {
  db: CloudDb
  // The key settings are sealed with (deriveSecret("apps")); empty without JWT_SECRET.
  keyHex: string
  // The key the circle's email settings are sealed with (deriveSecret("email-config")).
  emailKeyHex: string
  env: Record<string, string | undefined>
  // Accounts that are always owners (ASCRIVIA_ADMIN_IDS), who are told when an app stops working.
  adminIds?: Iterable<string>
  // Sends the owner a test email needs their address: the sign-in service knows it.
  emailOf?: (userId: string) => Promise<string | null>
  // The circle's name, for a test message.
  circleName?: () => Promise<string>
  now?: () => number
}

const nowOf = (deps: { now?: () => number }) => new Date((deps.now ?? Date.now)())

// The circle's email: saved in the app (sealed under its own key) or set on the server.
const mailerOf = (deps: AppsDeps) => resolveMailer({ db: deps.db, keyHex: deps.emailKeyHex, env: deps.env })

/** Something wrong with an app that its owner can act on, in plain words: routes and the background work show the message as it is. */
export class AppProblem extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
    this.name = "AppProblem"
  }
}

export interface AppRecord extends CloudRecord {
  id: AppId
  enabled: boolean
  // The owner's settings, sealed; null when there are none.
  sealed: string | null
  status: AppStatus
  // What went wrong last, in words the owner can act on.
  lastError: string | null
  // The last time the app did its work.
  lastRunAt: string | null
  updatedAt: string
  updatedBy: string | null
}

export interface PreferenceRecord extends CloudRecord {
  // <appId>:<userId>
  id: string
  appId: AppId
  userId: string
  enabled: boolean
  // The writer's settings that aren't private.
  values: FieldValues
  // Their private ones (a Kindle address), sealed.
  sealed: string | null
  updatedAt: string
}

// Tied into the seal, so a settings record can only be opened as that app's.
const configContext = (id: AppId) => `ascrivia:app:${id}:v1`
const preferenceContext = (id: AppId, userId: string) => `ascrivia:app-preference:${id}:${userId}:v1`

const blankApp = (id: AppId): AppRecord => ({ id, enabled: false, sealed: null, status: "off", lastError: null, lastRunAt: null, updatedAt: "", updatedBy: null })

/* ---------- the apps ------------------------------------------------------------------------------- */

/** The app's record, as saved. The email app's `enabled` is whether the circle can send email, from the app's settings or the server's. */
export async function getApp(deps: AppsDeps, id: AppId): Promise<AppRecord> {
  const stored = (await deps.db.get<AppRecord>("apps", id)) ?? blankApp(id)
  if (id !== "email") return stored
  const enabled = Boolean(await mailerOf(deps))
  return { ...stored, enabled, status: enabled ? (stored.status === "error" ? "error" : "ok") : "off", lastError: enabled ? stored.lastError : null }
}

export type StoredConfig = { kind: "none" } | { kind: "unreadable" } | { kind: "saved"; config: FieldValues }

/** The owner's settings for an app. "unreadable" when something is saved but this server can't open it (JWT_SECRET was replaced). */
export async function loadAppConfig(deps: AppsDeps, id: AppId): Promise<StoredConfig> {
  if (id === "email") {
    const setup = await mailerOf(deps)
    if (setup) return { kind: "saved", config: { apiKey: setup.config.apiKey, from: setup.config.from } }
    const stored = deps.emailKeyHex ? await loadEmailConfig(deps.db, deps.emailKeyHex).catch(() => ({ kind: "none" as const })) : { kind: "none" as const }
    return stored.kind === "unreadable" ? { kind: "unreadable" } : { kind: "none" }
  }
  const record = await deps.db.get<AppRecord>("apps", id)
  if (!record?.sealed) return { kind: "none" }
  try {
    const opened = openJson<unknown>(deps.keyHex, record.sealed, configContext(id))
    return opened && typeof opened === "object" && !Array.isArray(opened) ? { kind: "saved", config: opened as FieldValues } : { kind: "unreadable" }
  } catch {
    return { kind: "unreadable" }
  }
}

/** The owner's settings for an app, or null when there are none (or this server can't open them). */
export async function appConfig(deps: AppsDeps, id: AppId): Promise<FieldValues | null> {
  const stored = await loadAppConfig(deps, id)
  return stored.kind === "saved" ? stored.config : null
}

/** Which of the apps are turned on, each with what it needs also on. One read of the records, for lists. */
export async function appsOn(deps: AppsDeps): Promise<Set<AppId>> {
  const records = new Map((await deps.db.getAll<AppRecord>("apps")).map((record) => [record.id, record]))
  const turnedOn = new Set<AppId>()
  if (await mailerOf(deps)) turnedOn.add("email")
  for (const [id, record] of records) if (id !== "email" && record.enabled) turnedOn.add(id)
  const on = new Set<AppId>()
  for (const id of turnedOn) if ((appDef(id).needs ?? []).every((need) => turnedOn.has(need))) on.add(id)
  return on
}

/** Whether the app is on: the owner turned it on and everything it needs is on. */
export async function isAppOn(deps: AppsDeps, id: AppId): Promise<boolean> {
  const needs = appDef(id).needs ?? []
  if (!(await getApp(deps, id)).enabled) return false
  for (const need of needs) if (!(await getApp(deps, need)).enabled) return false
  return true
}

export interface AppChange {
  enabled?: boolean
  // The owner's settings, whole: null forgets them, and leaving it out keeps what's saved.
  config?: FieldValues | null
  userId: string | null
}

/** Saves the owner's change to an app. Not for the email app, whose settings are the circle's email settings. */
export async function setApp(deps: AppsDeps, id: AppId, change: AppChange): Promise<AppRecord> {
  if (id === "email") throw new Error("The email app's settings are saved with saveEmailConfig.")
  if (change.config && !deps.keyHex) throw new Error("The circle has no secret to encrypt with: JWT_SECRET is missing.")
  const current = await deps.db.get<AppRecord>("apps", id)
  const enabled = change.enabled ?? current?.enabled ?? false
  const fresh = enabled && !current?.enabled
  const record: AppRecord = {
    id,
    enabled,
    sealed: change.config === undefined ? (current?.sealed ?? null) : change.config === null ? null : sealJson(deps.keyHex, change.config, configContext(id)),
    // Turning it on starts it clean; turning it off ends whatever was wrong.
    status: !enabled ? "off" : fresh ? "ok" : (current?.status ?? "ok"),
    lastError: !enabled || fresh ? null : (current?.lastError ?? null),
    lastRunAt: current?.lastRunAt ?? null,
    updatedAt: nowOf(deps).toISOString(),
    updatedBy: change.userId,
  }
  await deps.db.put("apps", record)
  return record
}

/** Writes a few fields of an app's record, making the record if there is none yet (so a failure is kept even for the email app). */
async function patchApp(db: CloudDb, id: AppId, patch: Partial<AppRecord>): Promise<void> {
  if (await db.commit({ collection: "apps", id, patch })) return
  if (await db.commit({ collection: "apps", id, create: { ...blankApp(id), ...patch } as AppRecord })) return
  await db.commit({ collection: "apps", id, patch })
}

/** Records how the app is doing: "ok" when it did its work, "error" with what went wrong in plain words. */
export async function markApp(db: CloudDb, id: AppId, status: "ok" | "error", error: string | null = null, at: Date = new Date()): Promise<void> {
  await patchApp(db, id, status === "ok" ? { status: "ok", lastError: null, lastRunAt: at.toISOString() } : { status: "error", lastError: error ?? "It stopped working." })
}

/* ---------- telling the owner ---------------------------------------------------------------------- */

export const APP_ALERTS_ID = "app-alerts"
// The same app doesn't bring the owner a note more than once in this long.
export const ALERT_GAP_MS = 24 * 60 * 60_000

// When each app last told the owner. Only the server reads it.
interface AlertsRecord extends CloudRecord {
  sent: Partial<Record<AppId, string>>
}

/** The owner, and any account in ASCRIVIA_ADMIN_IDS that has an account in the circle: the only ones who can do something about an app. */
export async function ownersOf(deps: Pick<AppsDeps, "db" | "adminIds">): Promise<string[]> {
  const ids = new Set<string>((await deps.db.getAll<SiteRoleRecord>("siteRoles")).filter((role) => role.role === "owner").map((role) => role.userId))
  for (const id of deps.adminIds ?? []) ids.add(id)
  const found: string[] = []
  for (const id of ids) {
    const user = await deps.db.get<User>("users", id)
    if (user && !user.house && !user.deletionScheduledFor) found.push(id)
  }
  return found.sort()
}

/** The note an owner gets when an app stops working: from the circle's own account, linking to the app's page. */
export function appProblemNotification(id: AppId, userId: string, at: Date): Notification {
  return {
    // One per app, owner and day, so two failures at once bring one.
    id: `ntf_apps_${id}_${at.toISOString().slice(0, 10)}_${userId}`,
    userId,
    kind: "apps",
    actorId: HOUSE_USER_ID,
    targetId: id,
    label: `says ${appDef(id).name} stopped working. Open it to see what went wrong.`,
    link: `/settings?tab=apps&app=${id}`,
    read: false,
    createdAt: at.toISOString(),
  }
}

/**
 * An app that does its work in the background couldn't: marks it as needing attention with `message` (plain
 * words for the owner) and, at most once a day for each app, brings the owner a note through Lucy and the bell.
 * Returns whether a note was brought.
 */
export async function appFailed(deps: AppsDeps, id: AppId, message: string): Promise<boolean> {
  const now = nowOf(deps)
  await markApp(deps.db, id, "error", message, now)
  const record = await deps.db.get<AlertsRecord>("accountSecrets", APP_ALERTS_ID)
  const sent = { ...record?.sent }
  const last = Date.parse(sent[id] ?? "")
  if (Number.isFinite(last) && now.getTime() - last < ALERT_GAP_MS) return false
  const owners = await ownersOf(deps)
  for (const userId of owners) await deps.db.put("notifications", appProblemNotification(id, userId, now))
  sent[id] = now.toISOString()
  await deps.db.put("accountSecrets", { id: APP_ALERTS_ID, sent } satisfies AlertsRecord)
  return owners.length > 0
}

/** An app did its work: it's working, as far as anyone can tell. */
export const appWorked = (deps: AppsDeps, id: AppId): Promise<void> => markApp(deps.db, id, "ok", null, nowOf(deps))

/* ---------- each writer's own switches ------------------------------------------------------------- */

export interface PersonalPrefs {
  appId: AppId
  userId: string
  enabled: boolean
  // Their settings, the private ones included.
  values: FieldValues
  // Their timezone, for the apps that send in their morning.
  timezone: string | null
  updatedAt: string
}

const prefId = (id: AppId, userId: string) => `${id}:${userId}`

/** A writer's switch and settings for a personal app, or null when they've never touched it. */
export async function personalPrefs(deps: AppsDeps, id: AppId, userId: string): Promise<PersonalPrefs | null> {
  const record = await deps.db.get<PreferenceRecord>("appPreferences", prefId(id, userId))
  if (!record) return null
  let sealed: FieldValues = {}
  if (record.sealed) {
    try {
      sealed = openJson<FieldValues>(deps.keyHex, record.sealed, preferenceContext(id, userId))
    } catch {
      // A private setting this server can't open any more is as if it had never been saved.
    }
  }
  const values = { ...record.values, ...sealed }
  return { appId: id, userId, enabled: record.enabled, values, timezone: typeof values.timezone === "string" ? values.timezone : null, updatedAt: record.updatedAt }
}

export interface PersonalChange {
  enabled?: boolean
  // The writer's settings, whole; leaving it out keeps what's saved.
  values?: FieldValues
}

/** Saves a writer's switch and settings for a personal app. The private fields (as the registry names them) are sealed. */
export async function savePersonalPrefs(deps: AppsDeps, id: AppId, userId: string, change: PersonalChange): Promise<PersonalPrefs> {
  const def = appDef(id)
  if (!hasPersonalSwitch(def)) throw new Error(`${def.name} has no switch for each writer.`)
  const current = await deps.db.get<PreferenceRecord>("appPreferences", prefId(id, userId))
  const before = await personalPrefs(deps, id, userId)
  const values = change.values ?? before?.values ?? {}
  const privateKeys = new Set(def.personalFields.filter((field) => field.private).map((field) => field.key))
  const plain: FieldValues = {}
  const secret: FieldValues = {}
  for (const [key, value] of Object.entries(values)) (privateKeys.has(key) ? secret : plain)[key] = value
  if (Object.keys(secret).length > 0 && !deps.keyHex) throw new Error("The circle has no secret to encrypt with: JWT_SECRET is missing.")
  const record: PreferenceRecord = {
    id: prefId(id, userId),
    appId: id,
    userId,
    enabled: change.enabled ?? current?.enabled ?? false,
    values: plain,
    sealed: Object.keys(secret).length > 0 ? sealJson(deps.keyHex, secret, preferenceContext(id, userId)) : null,
    updatedAt: nowOf(deps).toISOString(),
  }
  await deps.db.put("appPreferences", record)
  return (await personalPrefs(deps, id, userId))!
}

/** The writers who turned a personal app on for themselves, when the app is on for the circle; nobody otherwise. */
export async function usersWithAppOn(deps: AppsDeps, id: AppId): Promise<string[]> {
  if (!(await isAppOn(deps, id))) return []
  const found = await deps.db.find<PreferenceRecord>("appPreferences", { appId: id, enabled: true })
  return found.map((record) => record.userId).sort()
}
