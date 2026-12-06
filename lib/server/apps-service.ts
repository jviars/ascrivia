// What the apps routes (app/api/apps) do, without the web server so the tests can run it: listing the
// apps, the owner's changes (on and off, settings), the Test button, each writer's own switch and settings,
// and the short list of what's on for /about. The routes check who is asking before they get here.
//
// The rules every app shares live here, so an app's own code (lib/server/apps/<id>.ts) never repeats
// them: only the owner changes anything; an app can't be turned on without what it needs, or before its
// required settings are filled in, or while its code isn't in this version; a secret is sealed and never
// sent back; a personal app is never on for a writer who didn't turn it on.
//
// No "server-only" here, so the tests can reach it.

import { checkFields, missingFields, viewFields, type FieldValues } from "../apps/fields"
import { appDef, APPS, hasPersonalSwitch, type AppId } from "../apps/registry"
import type { AppInUse, AppState, AppsReply, MyAppState } from "../apps/views"
import type { SiteRole } from "../community/types"
import { OutboundError } from "./outbound"
import { startOutbox, stopOutbox } from "./app-outbox"
import {
  AppProblem,
  appsOn,
  getApp,
  isAppOn,
  loadAppConfig,
  markApp,
  personalPrefs,
  savePersonalPrefs,
  setApp,
  type AppRecord,
  type AppsDeps,
  type PreferenceRecord,
} from "./apps"
import { checkEmailInput, clearEmailConfig, environmentConfig, loadEmailConfig, saveEmailConfig } from "./email-settings"
import type { AppContext, ServerApp } from "./apps/types"

export interface AppsServiceDeps extends AppsDeps {
  // An app's own code.
  hook: (id: AppId) => ServerApp
}

export type Result<T> = ({ ok: true } & T) | { ok: false; status: number; message: string }

const refuse = (status: number, message: string) => ({ ok: false as const, status, message })

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)

const nowOf = (deps: AppsDeps) => new Date((deps.now ?? Date.now)())

/** An error an app's code threw, in words for the owner: its own message when it's written for them, else a plain one. */
export function words(error: unknown, fallback: string): string {
  if (error instanceof AppProblem || error instanceof OutboundError) return error.message
  console.error(fallback, error)
  return fallback
}

/* ---------- the list ------------------------------------------------------------------------------- */

/** Every app, as the person asking is allowed to see it: the owner also gets the settings (secrets as "saved"), status and last problem. */
export async function listApps(deps: AppsServiceDeps, viewer: { userId: string; role: SiteRole | null }): Promise<AppsReply> {
  const owner = viewer.role === "owner"
  const [records, on, mine] = await Promise.all([
    deps.db.getAll<AppRecord>("apps").then((all) => new Map(all.map((record) => [record.id, record]))),
    appsOn(deps),
    deps.db.find<PreferenceRecord>("appPreferences", { userId: viewer.userId }),
  ])
  const emailOn = on.has("email")
  const turnedOn = (id: AppId) => (id === "email" ? emailOn : (records.get(id)?.enabled ?? false))
  const switched = new Set(mine.filter((record) => record.enabled).map((record) => record.appId))
  const apps: AppState[] = []
  for (const def of APPS) {
    const hook = deps.hook(def.id)
    const record = records.get(def.id)
    const enabled = turnedOn(def.id)
    const missing = (def.needs ?? []).filter((need) => !turnedOn(need))
    const stored = owner ? await loadAppConfig(deps, def.id) : ({ kind: "none" } as const)
    const config = stored.kind === "saved" ? stored.config : null
    const context: AppContext = { ...deps, appId: def.id, config: config ?? {} }
    const stale = enabled && missing.length > 0
    apps.push({
      id: def.id,
      on: on.has(def.id),
      status: !enabled ? "off" : stale || record?.status === "error" ? "error" : "ok",
      available: hook.ready,
      source: owner && def.id === "email" && emailOn ? (environmentConfigOnly(deps, stored) ? "environment" : "app") : null,
      missing,
      unreadable: owner && stored.kind === "unreadable",
      mine: hasPersonalSwitch(def) ? { on: on.has(def.id) && switched.has(def.id) } : null,
      lastError: owner ? (stale ? `${appDef(missing[0]).name} isn’t on, so ${def.name} can’t work.` : enabled ? (record?.lastError ?? null) : null) : null,
      lastRunAt: owner ? (record?.lastRunAt ?? null) : null,
      updatedAt: owner ? (record?.updatedAt || null) : null,
      config: owner ? viewFields(def.configFields, config) : null,
      extra: owner && hook.describe ? await hook.describe(context) : null,
    })
  }
  return { role: viewer.role, apps }
}

// Whether the email in use is the server's own (set with RESEND_API_KEY and EMAIL_FROM) rather than saved in the app.
function environmentConfigOnly(deps: AppsDeps, stored: { kind: string; config?: FieldValues }): boolean {
  const server = environmentConfig(deps.env)
  return Boolean(server && stored.kind === "saved" && stored.config?.apiKey === server.apiKey && stored.config?.from === server.from)
}

async function ownerView(deps: AppsServiceDeps, userId: string, id: AppId): Promise<AppState> {
  return (await listApps(deps, { userId, role: "owner" })).apps.find((app) => app.id === id)!
}

/* ---------- the owner's changes -------------------------------------------------------------------- */

/** The email app's changes are the circle's email settings: the same checks as Settings → Email always made. */
async function saveEmail(deps: AppsServiceDeps, userId: string, enabled: boolean | undefined, config: FieldValues | undefined): Promise<Result<object>> {
  const def = appDef("email")
  const connected = (await getApp(deps, "email")).enabled
  if (config) {
    const checked = checkEmailInput({ apiKey: config.apiKey, from: config.from })
    if (!checked.ok) return refuse(400, checked.message)
    if (!deps.emailKeyHex) return refuse(503, "The circle's secret (JWT_SECRET) is missing, so the key can't be kept safely.")
    await saveEmailConfig(deps.db, deps.emailKeyHex, checked.config, userId)
    // A new key starts clean: whatever the page said was wrong was about the old one.
    await markApp(deps.db, "email", "ok", null, nowOf(deps))
  } else if (enabled === true && !connected) {
    return refuse(400, `Paste your ${def.configFields[0].label} and address first.`)
  }
  if (enabled === false) {
    const saved = deps.emailKeyHex ? await loadEmailConfig(deps.db, deps.emailKeyHex).catch(() => ({ kind: "none" as const })) : { kind: "none" as const }
    if (saved.kind === "none" && environmentConfig(deps.env)) {
      return refuse(409, "This circle’s email is set on the server (RESEND_API_KEY and EMAIL_FROM), so it can’t be turned off here. Take those settings off the server to turn it off.")
    }
    await clearEmailConfig(deps.db)
  }
  return { ok: true }
}

/**
 * The owner's change to an app: `enabled` turns it on or off, `config` saves its settings (checked against the
 * registry, then the app's own `prepare`). Turning it on is refused, in plain words, while the app's code isn't in
 * this version, what it needs is off, or a required setting is empty. Settings can be saved while it is off.
 */
export async function saveApp(deps: AppsServiceDeps, userId: string, id: AppId, body: Record<string, unknown>): Promise<Result<{ app: AppState }>> {
  const def = appDef(id)
  const hook = deps.hook(id)
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") return refuse(400, "Say whether to turn it on or off.")
  if (body.config !== undefined && !isObject(body.config)) return refuse(400, "The settings should be a set of fields.")
  const enabled = body.enabled as boolean | undefined
  const raw = body.config as Record<string, unknown> | undefined
  if (enabled === undefined && raw === undefined) return refuse(400, "There’s nothing to change.")
  if (!hook.ready) return refuse(409, `${def.name} isn’t ready in this version of Ascrivia yet, so it can’t be turned on.`)

  try {
    const stored = await loadAppConfig(deps, id)
    const existing = stored.kind === "saved" ? stored.config : null
    let config: FieldValues | undefined
    if (raw !== undefined) {
      const checked = checkFields(def.configFields, raw, existing ?? {}, { partial: enabled !== true })
      if (!checked.ok) return refuse(400, checked.message)
      config = hook.prepare ? await hook.prepare({ values: checked.values, raw, existing, deps }) : checked.values
    }

    if (enabled === true) {
      for (const need of def.needs ?? []) {
        if (!(await getApp(deps, need)).enabled) return refuse(409, `Turn on ${appDef(need).name} first. ${def.name} works through it.`)
      }
      const left = id === "email" ? [] : missingFields(def.configFields, config ?? existing)
      if (left.length > 0) return refuse(400, `Fill in ${left.join(", ")} before turning it on.`)
      await hook.beforeOn?.({ ...deps, appId: id, config: config ?? existing ?? {} })
    }

    if (id === "email") {
      const done = await saveEmail(deps, userId, enabled, config)
      if (!done.ok) return done
    } else {
      const was = (await getApp(deps, id)).enabled
      const record = await setApp(deps, id, { enabled, config, userId })
      // From the moment it's turned on, never the past; and a turned-off app keeps no place.
      if (record.enabled && !was && hook.deliver) await startOutbox(deps.db, id, nowOf(deps))
      if (!record.enabled && was) await stopOutbox(deps.db, id)
      // Every time it's asked to be off, not only the first, so a turn-off that failed partway is finished by the next.
      if (enabled === false) await hook.afterOff?.({ ...deps, appId: id, config: config ?? existing ?? {} })
    }
    return { ok: true, app: await ownerView(deps, userId, id) }
  } catch (error) {
    if (error instanceof AppProblem) return refuse(error.status, error.message)
    if (error instanceof OutboundError) return refuse(400, error.message)
    throw error
  }
}

/** The Test button: runs the app's check against the settings it has saved, and says how it went. A failure also marks an app that's on. */
export async function testApp(deps: AppsServiceDeps, userId: string, id: AppId): Promise<Result<{ message: string }>> {
  const def = appDef(id)
  const hook = deps.hook(id)
  if (!def.test) return refuse(404, `${def.name} has nothing to test.`)
  if (!hook.ready) return refuse(409, `${def.name} isn’t ready in this version of Ascrivia yet.`)
  if (!hook.test) return refuse(404, `${def.name} has nothing to test.`)
  const stored = await loadAppConfig(deps, id)
  const config = stored.kind === "saved" ? stored.config : null
  if (stored.kind === "unreadable") return refuse(409, "The settings saved here can’t be read any more, because the circle’s secret (JWT_SECRET) changed. Enter them again.")
  if (missingFields(def.configFields, config).length > 0) return refuse(409, "Save its settings first, then test them.")
  const enabled = (await getApp(deps, id)).enabled
  try {
    const message = await hook.test({ ...deps, appId: id, config: config ?? {}, userId })
    if (enabled) await markApp(deps.db, id, "ok", null, nowOf(deps))
    return { ok: true, message }
  } catch (error) {
    const message = words(error, `The test didn’t go through. ${def.name} may need another look.`)
    if (enabled) await markApp(deps.db, id, "error", message, nowOf(deps))
    return refuse(error instanceof AppProblem ? error.status : 400, message)
  }
}

/* ---------- each writer's own switch --------------------------------------------------------------- */

const noSwitch = (id: AppId) => refuse(404, `${appDef(id).name} doesn’t have a switch of your own.`)

/** A writer's own switch and settings for a personal app. */
export async function readMine(deps: AppsServiceDeps, userId: string, id: AppId): Promise<Result<{ me: MyAppState }>> {
  const def = appDef(id)
  if (!hasPersonalSwitch(def)) return noSwitch(id)
  const available = await isAppOn(deps, id)
  const prefs = await personalPrefs(deps, id, userId)
  const values = prefs?.values ?? {}
  const shown = viewFields(def.personalFields, values)
  const context: AppContext = { ...deps, appId: id, config: {} }
  const extra = available && prefs?.enabled && deps.hook(id).describePersonal ? await deps.hook(id).describePersonal!({ ...context, userId, values }) : null
  return {
    ok: true,
    me: {
      on: available && Boolean(prefs?.enabled),
      available,
      values: Object.fromEntries(Object.entries(shown).filter(([, value]) => value !== null && !(typeof value === "object" && !Array.isArray(value)))) as FieldValues,
      extra,
    },
  }
}

/**
 * A writer's change to their own switch and settings. Refused unless the owner turned the app on, except turning
 * their own switch off: a writer can always do that, and while the owner has the app off it is all they can do.
 * Turning it on needs its required fields (a Kindle address) filled in. Nothing is ever turned on for them by anyone else.
 */
export async function saveMine(deps: AppsServiceDeps, userId: string, id: AppId, body: Record<string, unknown>): Promise<Result<{ me: MyAppState }>> {
  const def = appDef(id)
  const hook = deps.hook(id)
  if (!hasPersonalSwitch(def)) return noSwitch(id)
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") return refuse(400, "Say whether to turn it on or off.")
  if (body.values !== undefined && !isObject(body.values)) return refuse(400, "The settings should be a set of fields.")
  const enabled = body.enabled as boolean | undefined
  const raw = body.values as Record<string, unknown> | undefined
  if (enabled === undefined && raw === undefined) return refuse(400, "There’s nothing to change.")
  const available = hook.ready && (await isAppOn(deps, id))
  if (!available && enabled !== false) return refuse(409, `The circle’s owner hasn’t turned on ${def.name}.`)

  try {
    if (available) {
      const before = await personalPrefs(deps, id, userId)
      const checked = checkFields(def.personalFields, raw ?? {}, before?.values ?? {}, { partial: enabled !== true })
      if (!checked.ok) return refuse(400, checked.message)
      const values = hook.preparePersonal ? await hook.preparePersonal({ values: checked.values, raw: raw ?? {}, deps, userId }) : checked.values
      await savePersonalPrefs(deps, id, userId, { enabled, values })
    } else {
      // The owner has it off: their switch goes off and nothing else they sent is kept.
      await savePersonalPrefs(deps, id, userId, { enabled: false })
    }
    // Every time they ask for it off, so a turn-off that failed partway is finished by the next.
    if (enabled === false) await hook.afterOffPersonal?.({ ...deps, appId: id, config: {}, userId })
    return readMine(deps, userId, id)
  } catch (error) {
    if (error instanceof AppProblem) return refuse(error.status, error.message)
    if (error instanceof OutboundError) return refuse(400, error.message)
    throw error
  }
}

/* ---------- what's on, for everyone --------------------------------------------------------------- */

/** The apps that are on and what each sends, for /about and Settings → About: everyone can see where the circle's writing goes. */
export async function appsInUse(deps: AppsDeps): Promise<AppInUse[]> {
  const on = await appsOn(deps)
  return APPS.filter((app) => on.has(app.id)).map((app) => ({ id: app.id, name: app.name, sends: app.sends, personal: hasPersonalSwitch(app) }))
}
