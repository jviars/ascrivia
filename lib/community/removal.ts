// Removing things for good: a project emptied out of the trash, or a writer's whole account.
//
// An account goes with everything that is only theirs: projects and their pages, snapshots and shares,
// published books, images, notes, comments, keepsakes and notifications. Threads and replies they wrote
// on the circle's board stay up under "[deleted]", without their name, so the conversations and notes
// other writers were given still read; the pages of their manuscript a thread carried go. If they asked,
// their threads and replies are emptied instead, the way deleting one does.

import { QUERY_LIMIT, type CloudCollection, type CloudDb, type CloudMatch, type CloudRecord, type CloudWrite } from "../cloud/local-db"
import { purgeProject, removeRecords, type ProjectRecord } from "../cloud/project-storage"
import { sharesGrantedTo } from "../collab/access"
import { UNPUBLISHED_KEEP_DAYS } from "../grace-periods"
import { createForumKernel, DAY, type ForumKernel } from "./forum-kernel"
import type { GroupEvent, PublishedWork, Share, Thread, ThreadComment, UnpublishedWork, User } from "./types"

const deletesOf = (collection: CloudCollection, records: CloudRecord[]): CloudWrite[] => records.map((record) => ({ collection, delete: record.id }))

// A project and everything shared from it: who it was shared with, their comments, reactions and how
// far they read, then the project itself with its pages and snapshots. Callers check who may.
export async function purgeProjectAndShares(db: CloudDb, projectId: string): Promise<void> {
  const [shares, comments, reactions, progress] = await Promise.all([
    db.find<Share>("shares", { projectId }),
    db.find<CloudRecord>("readerComments", { projectId }),
    db.find<CloudRecord>("readerReactions", { projectId }),
    db.find<CloudRecord>("readingProgress", { projectId }),
  ])
  await removeRecords(db, { collection: "projects", id: projectId }, [
    ...deletesOf("shares", shares),
    ...deletesOf("readerComments", comments),
    ...deletesOf("readerReactions", reactions),
    ...deletesOf("readingProgress", progress),
  ])
  await purgeProject(db, projectId)
}

export interface AccountRemoval {
  // The projects that were removed, whose writing rooms should forget them too (server/rooms).
  projectIds: string[]
}

// Everything of one writer's, as described at the top. Safe to run again if it stops partway: what's
// already gone is skipped, and the account's own record goes last.
export async function deleteAccountData(kernel: ForumKernel, userId: string, options: { erasePosts?: boolean } = {}): Promise<AccountRemoval> {
  const { db } = kernel
  const removals: CloudWrite[] = []
  const take = async (collection: CloudCollection, match: CloudMatch) => {
    removals.push(...deletesOf(collection, await db.find<CloudRecord>(collection, match)))
  }

  // Their projects, with everything shared from them.
  const projects = await db.query<ProjectRecord>("projects", { where: { ownerId: userId }, limit: QUERY_LIMIT, listing: true })
  for (const record of projects) await purgeProjectAndShares(db, record.id)

  // Manuscripts others shared with them: they come off each share.
  for (const share of await sharesGrantedTo(db, userId)) {
    const grants = share.grants.filter((grant) => grant.userId !== userId)
    if (grants.length === 0) removals.push({ collection: "shares", delete: share.id })
    else await db.put("shares", { ...share, grants, updatedAt: new Date().toISOString() } satisfies Share)
  }

  // Their books, in the Library or taken out of it, the notes readers left on them, who followed them
  // and how far readers got.
  const works = await db.query<PublishedWork>("published", { where: { ownerId: userId }, limit: QUERY_LIMIT, listing: true })
  const unpublished = await db.query<UnpublishedWork>("unpublished", { where: { ownerId: userId }, limit: QUERY_LIMIT })
  for (const work of [...works, ...unpublished]) {
    await take("workNotes", { workId: work.id })
    await take("follows", { kind: "work", targetId: work.id })
    await take("bookReads", { workId: work.id })
    await take("libraryEntries", { book: `work:${work.id}` })
    for (const club of await db.find<CloudRecord>("bookClubs", { workId: work.id })) {
      await take("bookClubPosts", { clubId: club.id })
      await take("bookClubMembers", { clubId: club.id })
    }
    await take("bookClubs", { workId: work.id })
  }
  removals.push(...deletesOf("published", works), ...deletesOf("unpublished", unpublished))

  // Sprints they planned, and who was going.
  const events = await db.find<GroupEvent>("groupEvents", { hostId: userId })
  for (const event of events) await take("eventRsvps", { eventId: event.id })
  removals.push(...deletesOf("groupEvents", events))

  // Their challenges, and who took part.
  const challenges = await db.find<CloudRecord>("challenges", { ownerId: userId })
  for (const challenge of challenges) await take("challengeEntries", { challengeId: challenge.id })
  removals.push(...deletesOf("challenges", challenges))

  const theirs: [CloudCollection, CloudMatch][] = [
    ["workNotes", { authorId: userId }],
    ["readerComments", { authorId: userId }],
    ["readerReactions", { authorId: userId }],
    ["readingProgress", { readerId: userId }],
    ["blocks", { blockerId: userId }],
    ["blocks", { blockedId: userId }],
    ["threadMarks", { userId }],
    ["groupInvites", { createdBy: userId }],
    ["eventRsvps", { userId }],
    ["badgeAwards", { userId }],
    ["activity", { actorId: userId }],
    ["notifications", { userId }],
    ["notifications", { actorId: userId }],
    ["sprints", { userId }],
    ["challengeEntries", { userId }],
    // Their queries and submissions, and the series their books were gathered into.
    ["submissions", { userId }],
    ["series", { ownerId: userId }],
    // Who they followed, who followed them, and how far they read in others' books.
    ["follows", { userId }],
    ["follows", { kind: "writer", targetId: userId }],
    ["bookReads", { userId }],
    // What they kept about the Library's books, and their shelves.
    ["libraryEntries", { userId }],
    ["shelves", { ownerId: userId }],
    // What they said in book clubs, and the clubs they were in. Clubs they started go on without them.
    ["bookClubPosts", { authorId: userId }],
    ["bookClubMembers", { userId }],
    // Their critique swaps and offers, and swaps they were partnered in.
    ["critiqueSwaps", { ownerId: userId }],
    ["critiqueSwaps", { partnerId: userId }],
    ["critiqueOffers", { fromId: userId }],
    // Their passages in round-robin stories. Stories they started go on without them.
    ["roundRobinPassages", { authorId: userId }],
    ["siteRoles", { userId }],
    ["feedback", { userId }],
    // The owner's spare keys, if they had them.
    ["accountSecrets", { userId }],
    // Their switches and settings for the personal apps, a Kindle address among them.
    ["appPreferences", { userId }],
    // Whether they hid the first-run guide, and the steps they did.
    ["gettingStarted", { id: userId }],
  ]
  // Offers others made on their swaps.
  for (const swap of await db.find<CloudRecord>("critiqueSwaps", { ownerId: userId })) await take("critiqueOffers", { swapId: swap.id })
  for (const [collection, match] of theirs) await take(collection, match)
  await removeRecords(db, { collection: "users", id: userId }, removals)

  // Their threads stay up without their name (the user record goes below), but the pages of their
  // manuscript go, with the lines other writers quoted from them. Asked to, their threads and replies
  // are emptied instead. Each thread's count of replies is kept right.
  const erase = options.erasePosts === true
  const touched = new Set<string>()
  for (const thread of await db.find<Thread>("threads", { authorId: userId })) {
    if (thread.state === "deleted" || (!erase && !thread.excerpt)) continue
    await kernel.patchThread(thread.id, (current) => ({
      ...current,
      ...(erase ? { state: "deleted" as const, body: "", pinned: false } : {}),
      excerpt: null,
    }))
    if (!thread.excerpt) continue
    for (const comment of await db.find<ThreadComment>("threadComments", { threadId: thread.id })) {
      if (comment.quote) await kernel.patchComment(comment.id, (current) => ({ ...current, quote: null }))
    }
  }
  for (const comment of erase ? await db.find<ThreadComment>("threadComments", { authorId: userId }) : []) {
    if (comment.state === "deleted") continue
    await kernel.patchComment(comment.id, (current) => ({ ...current, state: "deleted", body: "", quote: null }))
    touched.add(comment.threadId)
  }
  for (const threadId of touched) {
    if (!(await db.get<Thread>("threads", threadId))) continue
    await kernel.patchThread(threadId, async (thread) => ({ ...thread, commentCount: await db.count("threadComments", { threadId, state: "visible" }) }))
  }

  // Their images and the books they uploaded to read, bytes and all.
  for (const media of await db.find<CloudRecord>("media", { ownerId: userId })) await db.delete("media", media.id)
  for (const book of await db.find<CloudRecord>("ownBooks", { ownerId: userId })) {
    // Off the shelves of anyone they shared it with.
    for (const entry of await db.find<CloudRecord>("libraryEntries", { book: `own:${book.id}` })) await db.delete("libraryEntries", entry.id)
    await db.delete("ownBooks", book.id)
  }

  await db.delete("users", userId)
  return { projectIds: projects.map((record) => record.id) }
}

// A book that's gone for good: its notes, who followed it, how far readers got, and the copy kept after
// unpublishing.
export async function forgetBook(db: CloudDb, workId: string): Promise<void> {
  for (const [collection, where] of [
    ["workNotes", { workId }],
    ["follows", { kind: "work", targetId: workId }],
    ["bookReads", { workId }],
    ["libraryEntries", { book: `work:${workId}` }],
  ] as const) {
    for (;;) {
      const page = await db.query<CloudRecord>(collection, { where, limit: 500 })
      for (const record of page) await db.delete(collection, record.id)
      if (page.length < 500) break
    }
  }
  // Its book clubs, with their threads and who was in them.
  for (const club of await db.find<CloudRecord>("bookClubs", { workId })) {
    for (const collection of ["bookClubPosts", "bookClubMembers"] as const) {
      for (const record of await db.find<CloudRecord>(collection, { clubId: club.id })) await db.delete(collection, record.id)
    }
    await db.delete("bookClubs", club.id)
  }
  await db.delete("unpublished", workId)
}

// Books unpublished more than UNPUBLISHED_KEEP_DAYS ago, gone for good, for the scheduled run. Books
// taken out for an account's deletion wait for the account. Answers how many went.
export async function purgeUnpublished(db: CloudDb, at = Date.now(), limit = 50): Promise<number> {
  const cutoff = new Date(at - UNPUBLISHED_KEEP_DAYS * DAY).toISOString()
  const due = await db.query<UnpublishedWork>("unpublished", { where: { unpublishedAt: { lt: cutoff } }, orderBy: { field: "unpublishedAt" }, limit })
  let gone = 0
  for (const work of due) {
    if (work.forAccountDeletion) continue
    await forgetBook(db, work.id)
    gone += 1
  }
  return gone
}

export interface ScheduledDeletionOptions {
  // Closes the sign-in once the account is gone (Supabase Auth).
  deleteSignIn?: (userId: string) => Promise<void>
  forgetRooms?: (projectIds: string[]) => void
  // Tells the rooms of projects the account wrote in, not its own, who may still be in them.
  syncRooms?: (projectIds: string[]) => void
  at?: number
  limit?: number
}

// Accounts whose writers deleted them ACCOUNT_DELETION_DAYS ago and didn't keep them, gone for good, for
// the scheduled run.
export async function deleteScheduledAccounts(db: CloudDb, options: ScheduledDeletionOptions = {}): Promise<number> {
  const at = new Date(options.at ?? Date.now()).toISOString()
  const due = await db.query<User>("users", { where: { deletionScheduledFor: { lte: at } }, orderBy: { field: "deletionScheduledFor" }, limit: options.limit ?? 10 })
  // Nobody acts here: nothing a removal does notifies anyone or needs a viewer.
  const kernel = createForumKernel({ db, getActorId: () => null, isServerOwner: () => false, notify: async () => {}, addActivity: async () => {} })
  let gone = 0
  for (const user of due) {
    if (user.house) continue
    // The sign-in first, so nobody can make the account again halfway through.
    await options.deleteSignIn?.(user.id)
    const coWritten = (await sharesGrantedTo(db, user.id)).map((share) => share.projectId)
    const { projectIds } = await deleteAccountData(kernel, user.id, { erasePosts: user.deletionErasesPosts === true })
    options.forgetRooms?.(projectIds)
    options.syncRooms?.(coWritten)
    gone += 1
  }
  return gone
}
