// What GET and PUT /api/guide do, without the web server so the tests can run it: the first-run guide on
// the desk (lib/getting-started.ts). Each writer has one small record of their own, `gettingStarted`,
// keyed by their account: whether they hid the guide, and the steps they did that the circle has no other
// way to see (read the explainer, looked at Appearance). Hiding it is kept here rather than in the browser,
// so it stays hidden on every device they sign in on.
//
// The rest of what the guide shows is read from the circle as it is: whether Railway is connected, whether
// an invite link exists or a friend has joined, which apps are on, whether this writer has posted. Nothing
// here reads anyone's writing, and nothing secret goes back.
//
// No "server-only" here, so the tests can reach it.

import type { CloudRecord } from "../cloud/local-db"
import type { SiteRole, SiteRoleRecord, User } from "../community/types"
import { isGuideMark, type GuideMark, type GuideReply } from "../getting-started"
import { appsOn, type AppsDeps, type PreferenceRecord } from "./apps"
import { railwayConnection } from "./railway-access"
import { platformOf } from "./stack"

export interface GuideRecord extends CloudRecord {
  /** The writer's account id. */
  id: string
  hidden: boolean
  marks: GuideMark[]
  updatedAt: string
}

export interface GuideDeps extends AppsDeps {
  /** The key the circle's Railway access is sealed with (deriveSecret("railway-access")). */
  railwayKeyHex: string
}

export type GuideResult<T> = ({ ok: true } & T) | { ok: false; status: number; message: string }

const nowOf = (deps: GuideDeps) => new Date((deps.now ?? Date.now)())

/** The owner's name, for "Mara runs the circle and pays for it". Null when no owner account can be found. */
async function ownerName(deps: GuideDeps): Promise<string | null> {
  const roles = await deps.db.find<SiteRoleRecord>("siteRoles", { role: "owner" })
  for (const id of [...roles.map((role) => role.userId), ...(deps.adminIds ?? [])]) {
    const user = await deps.db.get<User>("users", id)
    if (user && !user.house && user.displayName) return user.displayName
  }
  return null
}

/** What the guide shows this writer: what they hid or did, and what's true of the circle. */
export async function readGuide(deps: GuideDeps, viewer: { userId: string; role: SiteRole | null }): Promise<GuideReply> {
  const platform = platformOf(deps.env)
  const owner = viewer.role === "owner"
  const [record, on, mine, name, invites, members, threads, replies, railway] = await Promise.all([
    deps.db.get<GuideRecord>("gettingStarted", viewer.userId),
    appsOn(deps),
    deps.db.find<PreferenceRecord>("appPreferences", { userId: viewer.userId, enabled: true }),
    ownerName(deps),
    // The owner is the one who makes the invite link and sees whether a friend came.
    owner ? deps.db.count("groupInvites") : Promise.resolve(0),
    owner ? deps.db.count("users", { house: null }) : Promise.resolve(0),
    deps.db.count("threads", { authorId: viewer.userId }),
    deps.db.count("threadComments", { authorId: viewer.userId }),
    owner && platform === "railway" ? railwayConnection({ db: deps.db, keyHex: deps.railwayKeyHex, env: deps.env }) : Promise.resolve(null),
  ])
  return {
    hidden: record?.hidden === true,
    marks: (record?.marks ?? []).filter(isGuideMark),
    platform,
    role: viewer.role,
    owner: name,
    facts: {
      railwayConnected: railway?.state === "connected",
      invited: invites > 0 || members > 1,
      appsOn: [...on],
      mineOn: mine.map((preference) => preference.appId).filter((id) => on.has(id)),
      posted: threads + replies > 0,
    },
  }
}

/**
 * Saves what a writer did to their guide: `hidden` hides or shows it, `mark` (one mark or several) records
 * a step done. Only these, and only the marks the guide knows, so the record can't be made into anything else.
 */
export async function saveGuide(deps: GuideDeps, userId: string, body: Record<string, unknown>): Promise<GuideResult<{ hidden: boolean; marks: GuideMark[] }>> {
  const hidden = body.hidden
  if (hidden !== undefined && typeof hidden !== "boolean") return { ok: false, status: 400, message: "Ascrivia’s server didn’t understand that." }
  const asked = body.mark === undefined ? [] : Array.isArray(body.mark) ? body.mark : [body.mark]
  if (asked.length > 12 || !asked.every(isGuideMark)) return { ok: false, status: 400, message: "Ascrivia’s server didn’t understand that." }

  const current = await deps.db.get<GuideRecord>("gettingStarted", userId)
  const marks = [...new Set([...(current?.marks ?? []).filter(isGuideMark), ...asked])]
  const next: GuideRecord = { id: userId, hidden: hidden ?? current?.hidden ?? false, marks, updatedAt: nowOf(deps).toISOString() }
  // Nothing to keep: no record is written for a writer who never hid or did anything.
  const changed = !current ? next.hidden || marks.length > 0 : next.hidden !== current.hidden || marks.length !== current.marks.length
  if (changed) await deps.db.put("gettingStarted", next)
  return { ok: true, hidden: next.hidden, marks: next.marks }
}
