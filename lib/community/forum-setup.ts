// Gets the database ready for the circle, once: the circle's own account, the circle itself with a
// first page on how its members give each other notes, and its name kept in step wherever it shows
// (renameCircle). Safe to run twice at once: every record it writes has a fixed id, so a second run
// writes the same thing again.
//
// Also the plain functions the server's own routes need around the circle: whether an invite can still
// be used, and using one up (redeemInvite), for making an account from an invite link.

import type { CloudDb } from "../cloud/local-db"
import { circleRecord } from "./forum-kernel"
import { CIRCLE_ID, HOUSE_USER_ID } from "./groups"
import { buildNewUser } from "./profile"
import { normalizeSiteSettings, SITE_SETTINGS_ID } from "./site"
import type { Group, GroupInvite, GroupPage, SiteRoleRecord, SiteSettings, User } from "./types"

const META_ID = "circle"
const CIRCLE_VERSION = 1

// The circle's own account, named after the circle. It brings sprint reminders and news, and nobody
// signs in as it.
export const houseUser = (at: string, name: string): User => ({
  ...buildNewUser({ id: HOUSE_USER_ID, handle: "ascrivia", displayName: name, createdAt: at, avatarColor: "#7a3b2e" }),
  bio: `${name}'s own account. It brings reminders and news from the circle.`,
  house: true,
})

export const circleGroup = (at: string, name: string): Group =>
  circleRecord({
    name,
    description: "Say hello, share a win, ask a question, or put up pages you'd like eyes on.",
    coverColor: "#7a3b2e",
    ownerId: HOUSE_USER_ID,
    createdAt: at,
    updatedAt: at,
    revision: 1,
  })

// The first of the circle's pages, which anyone in it can change.
const NOTES_PAGE_SLUG = "how-we-give-notes"
const notesPage = (at: string): GroupPage => ({
  id: NOTES_PAGE_SLUG,
  slug: NOTES_PAGE_SLUG,
  title: "How we give notes",
  body: [
    "**Critique the page, never the person.** Be specific and kind about the writing. Nobody here is their first draft.",
    "",
    "**Say what you loved, too.** Lead with what works, so the writer knows what to keep.",
    "",
    "**Drafts shared here stay here.** Don't copy or repost anyone else's words without asking them.",
  ].join("\n"),
  order: 0,
  createdAt: at,
  updatedAt: at,
  updatedBy: HOUSE_USER_ID,
  revision: 1,
  history: [],
})

export async function ensureForum(db: CloudDb): Promise<void> {
  const meta = await db.get<{ id: string; version: number }>("meta", META_ID)
  if (meta && meta.version >= CIRCLE_VERSION) return
  const at = new Date().toISOString()
  const settings = normalizeSiteSettings(await db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID))
  if (!(await db.get<User>("users", HOUSE_USER_ID))) await db.put("users", houseUser(at, settings.circleName))
  if (!(await db.get<Group>("groups", CIRCLE_ID))) {
    await db.put("groups", circleGroup(at, settings.circleName))
    if (!(await db.get<GroupPage>("groupPages", NOTES_PAGE_SLUG))) await db.put("groupPages", notesPage(at))
  }
  await db.put("meta", { id: META_ID, version: CIRCLE_VERSION, at })
}

// Changes a record only if nobody changed it in between, trying again a few times when someone did.
async function update<T extends { id: string; revision?: number }>(db: CloudDb, collection: "siteSettings" | "groups" | "users", id: string, fallback: T, change: (current: T) => T) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const stored = await db.get<T>(collection, id)
    const current = stored ?? fallback
    const next = change(current)
    if (!stored || typeof stored.revision !== "number") {
      await db.put(collection, { ...next, revision: (stored?.revision ?? 0) + 1 })
      return
    }
    if (await db.putIfRevision(collection, { ...next, revision: stored.revision + 1 }, stored.revision)) return
  }
  throw new Error(`Couldn't rename the circle's ${collection}: it kept changing.`)
}

// Names the circle everywhere at once: its settings, its board, and its own account. The name must
// already be clean (cleanCircleName in lib/community/site.ts). Used by the circle's setup and by
// CommunityApi.setCircleName.
export async function renameCircle(db: CloudDb, name: string, by: string | null): Promise<void> {
  const at = new Date().toISOString()
  await ensureForum(db)
  await update<SiteSettings>(db, "siteSettings", SITE_SETTINGS_ID, normalizeSiteSettings(null), (current) => ({
    ...normalizeSiteSettings(current),
    circleName: name,
    updatedAt: at,
    updatedBy: by,
  }))
  await update<Group>(db, "groups", CIRCLE_ID, circleGroup(at, name), (current) => ({ ...circleRecord(current), name, updatedAt: at }))
  await update<User & { revision?: number }>(db, "users", HOUSE_USER_ID, houseUser(at, name), (current) => ({
    ...current,
    displayName: name,
    bio: houseUser(at, name).bio,
  }))
}

// Why an invite can't be used, or null when it can.
export const inviteProblem = (invite: GroupInvite, at = new Date().toISOString()): string | null => {
  if (invite.revokedAt) return "This invite was taken back. Ask whoever sent it for a new one."
  if (invite.expiresAt && invite.expiresAt <= at) return "This invite has run out. Ask whoever sent it for a new one."
  if (invite.maxUses !== null && invite.uses >= invite.maxUses) return "This invite has been used as many times as it allows. Ask whoever sent it for a new one."
  return null
}

// Uses an invite once, for an account about to be made from it: checked and counted in one step, so a
// link with one use left can't let two people in at once. Answers why it can't be used, or null once
// it's counted.
export async function redeemInvite(db: CloudDb, code: string): Promise<{ invite: GroupInvite | null; problem: string | null }> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const invite = typeof code === "string" && code ? await db.get<GroupInvite>("groupInvites", code) : null
    if (!invite) return { invite: null, problem: "That invite isn't here. Check the link, or ask for a new one." }
    const problem = inviteProblem(invite)
    if (problem) return { invite, problem }
    const used = { ...invite, uses: invite.uses + 1, revision: invite.revision + 1 }
    if (await db.putIfRevision("groupInvites", used, invite.revision)) return { invite: used, problem: null }
  }
  return { invite: null, problem: "Lots of people are using that invite at once. Try again in a moment." }
}

// The pen name of whoever set the circle up (its first owner), for lines like "run by Ada on their own
// Railway account". Null when no owner is kept in the database (an account set as owner on the server
// has no record) or they're leaving.
export async function circleOwnerName(db: CloudDb): Promise<string | null> {
  const [record] = await db.query<SiteRoleRecord>("siteRoles", { where: { role: "owner" }, orderBy: { field: "grantedAt" }, limit: 1 })
  const owner = record ? await db.get<User>("users", record.userId) : null
  return owner && !owner.deletionScheduledFor ? owner.displayName : null
}
