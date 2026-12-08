// Who may write in a project: its owner, and friends it's shared with as co-writers or editors, as
// long as neither has blocked the other. Editors write in the room like co-writers, but every change
// they make to the text is a suggestion (lib/suggestion-tracking.ts) the owner accepts or rejects. The project store, the community services and the room service all
// ask here, so they always agree. Runs wherever those services run: the server, and the tests.

import { QUERY_LIMIT, type CloudDb } from "../cloud/local-db"
import type { ProjectRecord } from "../cloud/projects"
import type { Block, Share, ShareRole } from "../community/types"

export type WriteAccess = "owner" | "co-writer" | "editor"

// The share roles that open the project in its writing room.
export const writesIn = (role: ShareRole | "owner" | null | undefined): role is "co-writer" | "editor" => role === "co-writer" || role === "editor"

// Block records are stored under "<blocker>:<blocked>".
const blockedEitherWay = async (db: CloudDb, left: string, right: string) => {
  const [one, other] = await Promise.all([db.get<Block>("blocks", `${left}:${right}`), db.get<Block>("blocks", `${right}:${left}`)])
  return Boolean(one || other)
}

// A project without its writing: enough to say who may write in it, and to count their words. The id
// comes from the browser, so only a string is looked up: an object would be read as a range.
export const loadProjectListing = async (db: CloudDb, projectId: string): Promise<ProjectRecord | null> =>
  typeof projectId === "string" ? ((await db.query<ProjectRecord>("projects", { where: { id: projectId }, limit: 1, listing: true }))[0] ?? null) : null

const shareFor = async (db: CloudDb, record: ProjectRecord) =>
  (await db.find<Share>("shares", { projectId: record.id })).find((share) => share.ownerId === record.ownerId) ?? null

export async function writeAccess(db: CloudDb, record: ProjectRecord, actorId: string): Promise<WriteAccess | null> {
  if (record.ownerId === actorId) return "owner"
  if (record.deletedAt) return null
  const share = await shareFor(db, record)
  const role = share?.grants.find((grant) => grant.userId === actorId)?.role
  if (!writesIn(role)) return null
  return (await blockedEitherWay(db, record.ownerId, actorId)) ? null : role
}

// Everyone who may be in the project's writing room right now: coWriters includes its editors.
export async function roomMembers(db: CloudDb, projectId: string): Promise<{ ownerId: string; coWriters: string[] } | null> {
  const record = await loadProjectListing(db, projectId)
  if (!record) return null
  if (record.deletedAt) return { ownerId: record.ownerId, coWriters: [] }
  const share = await shareFor(db, record)
  const coWriters: string[] = []
  for (const grant of share?.grants ?? []) {
    if (!writesIn(grant.role)) continue
    if (!(await blockedEitherWay(db, record.ownerId, grant.userId))) coWriters.push(grant.userId)
  }
  return { ownerId: record.ownerId, coWriters }
}

// Shares that let someone in: { has: { userId } } finds them without reading every share.
export const sharesGrantedTo = (db: CloudDb, userId: string) => db.query<Share>("shares", { where: { grants: { has: { userId } } }, limit: QUERY_LIMIT })

// Projects someone writes in with others but doesn't own, as listings, for counting their words.
export async function coWrittenProjects(db: CloudDb, userId: string): Promise<ProjectRecord[]> {
  const records: ProjectRecord[] = []
  for (const share of await sharesGrantedTo(db, userId)) {
    if (!share.grants.some((grant) => grant.userId === userId && writesIn(grant.role))) continue
    const record = await loadProjectListing(db, share.projectId)
    const access = record && record.ownerId === share.ownerId ? await writeAccess(db, record, userId) : null
    if (record && access && access !== "owner") records.push(record)
  }
  return records
}
