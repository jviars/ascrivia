// The community service. It runs on the circle's server (app/api/cloud), and against the in-memory
// store (lib/cloud/local-db.ts) in tests. Each method acts as the signed-in writer and checks
// permissions the way a real server must: blocks in both directions, who a manuscript is shared with,
// and who may change what.
//
// Everyone in the circle is a friend of everyone else, unless one of them blocked the other, so sharing,
// cheers and the activity feed all go through friendIdsOf below.

import { createId, QUERY_LIMIT, type CloudDb, type CloudWhere } from "../cloud/local-db"
import { loadProject } from "../cloud/project-storage"
import type { ProjectRecord } from "../cloud/projects"
import type { Series } from "../cloud/series"
import { coWrittenProjects, loadProjectListing, sharesGrantedTo, writeAccess, writesIn } from "../collab/access"
import { summarizeWritingRecord } from "../writing-record"
import { EMPTY_STATS, evaluateBadges, getBadge, type WriterStats } from "./badges"
import { genreKey } from "./genres"
import {
  CommunityError,
  type ActivityView,
  type ChallengeDetail,
  type ChallengeStatus,
  type ChallengeView,
  type CommunityApi,
  type CurrentlyWriting,
  type NotificationView,
  type ProfileView,
  type ReaderCommentView,
  type ReadingReport,
  type UserCard,
  type WorkDetail,
  type WorkSummary,
} from "./api"
import { handleProblem, isHexColor, MAX_LINKS, normalizeHandle, normalizeProfile } from "./profile"
import { buildShareBook, countBookWords, listShareableChapters, takeExcerpt } from "./share-book"
import { combineWritingStats, writerHistory, writerTypedHistory } from "./stats"
import { buildYearInReview, type YearProjectSource } from "../year-review"
import { createAdminService } from "./forum-admin"
import { createForumService } from "./forum"
import { createFeedbackService } from "./forum-feedback"
import { createEventsService } from "./forum-events"
import { createFollowService, announce, followId } from "./forum-follows"
import { activeSuspension, createForumKernel, DAY, HOUR, suspendedMessage } from "./forum-kernel"
import { createSiteService } from "./forum-site"
import { HOUSE_USER_ID } from "./groups"
import { ACCOUNT_DELETION_DAYS } from "../grace-periods"
import { createSubmissionService } from "./forum-submissions"
import { mediaOwnerOf } from "./media"
import { deleteAccountData } from "./removal"
import { canMakeResetLink, siteCan } from "./site"
import { BIO_MAX_LENGTH, cleanUserText, COMMENT_MAX_LENGTH, isSafeHttpUrl } from "./text"
import { missingUserCard, toUserCard } from "./user-card"
import type {
  ActivityEvent,
  ActivityKind,
  BadgeAward,
  Block,
  Challenge,
  ChallengeEntry,
  Follow,
  MediaRecord,
  Notification,
  NotificationKind,
  PublishedWork,
  ReactionKind,
  ReaderComment,
  ReaderReaction,
  ReadingProgress,
  Relationship,
  Share,
  UnpublishedWork,
  ShareGrant,
  SprintRecord,
  User,
  WorkNote,
} from "./types"

const REACTION_KINDS = new Set<ReactionKind>(["loved", "laughed", "confused", "slow"])
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const MAX_CHALLENGE_DAYS = 366
const MAX_CHALLENGE_TARGET = 1_000_000
// Words written on a challenge's last day still count if they're synced a little later.
const CHALLENGE_GRACE_DAYS = 3
// The reader counts as having finished a chapter this close to its end.
const READ_TO_END = 0.95
const MAX_IMAGE_BYTES = 3 * 1024 * 1024
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"])
// How much one account may add in a while, so a script can't flood other writers or fill the storage.
// The browser already shrinks images to the size their spot needs (components/community/image-upload.ts).
const PACE = {
  imagesPerHour: 30,
  imagesInAll: 500,
  bookNotesPerHour: 30,
  readerCommentsPerHour: 200,
  challengesPerDay: 10,
} as const

// What kind of image a file is, from its first bytes rather than the type it was sent with: phones'
// photo pickers don't always say. Anything that isn't a JPEG, PNG or WebP is null.
const startsWith = (bytes: Uint8Array, signature: number[], at = 0) => signature.every((byte, index) => bytes[at + index] === byte)
const imageTypeOf = (bytes: Uint8Array): string | null => {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg"
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png"
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp"
  return null
}


const now = () => new Date().toISOString()
// A whole number within bounds, whatever a browser sent.
const boundedInt = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Math.round(Number(value))
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}
const isoOrNow = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : now())
// Today on the server, in the form of the editor's day keys. Writers' days are their own local
// calendar days, so anything compared with this allows a day either way.
const todayKey = () => new Date().toISOString().slice(0, 10)
const addDays = (dayKey: string, days: number) => new Date(Date.parse(`${dayKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// The text of a chapter, for finding where quoted words sit in it.
const plainTextOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, " ")
    .trim()

const challengeStatus = (challenge: Challenge, today = todayKey()): ChallengeStatus =>
  today < challenge.startsOn ? "upcoming" : today > challenge.endsOn ? "ended" : "running"

// Words the writer typed on the challenge's days, across every project they own or write in with
// others (only their own words in those). Pasted and imported words don't count toward a challenge.
const wordsBetween = (projects: ProjectRecord[], writerId: string, startsOn: string, endsOn: string) => {
  let words = 0
  for (const record of projects) {
    if (record.deletedAt) continue
    const history = writerTypedHistory(record.project, { id: writerId, owns: record.ownerId === writerId })
    for (const [day, added] of Object.entries(history)) {
      if (day >= startsOn && day <= endsOn && Number.isFinite(added) && added > 0) words += added
    }
  }
  return words
}
const newestFirst = <T extends { createdAt: string }>(left: T, right: T) => right.createdAt.localeCompare(left.createdAt)

export { toUserCard }

export interface CommunityOptions {
  // Whether friends can be made co-writers: only where writing rooms can be opened, which needs the
  // server's secret for room tickets.
  coWriting?: boolean
  // Accounts that are always owners of the circle, whatever the database says: the ASCRIVIA_ADMIN_IDS
  // list on the server, a way back in if the owners are ever removed by mistake. Everyone else's role
  // is kept in the database (lib/community/site.ts).
  isAdmin?: (userId: string) => boolean
  // The same accounts as a list, where it can be known.
  serverOwnerIds?: () => string[]
  // When an account is deleted: closes its sign-in (Supabase Auth on the server), and has the writing
  // rooms of its projects forget them (server/rooms).
  deleteSignIn?: (userId: string) => Promise<void>
  forgetRooms?: (projectIds: string[]) => void
  // A one-time link for choosing a new password for an account (makeResetLink). Only the server can.
  makeResetLink?: (userId: string) => Promise<string>
}

export function createLocalCommunityApi(db: CloudDb, getActorId: () => string | null, options: CommunityOptions = {}): CommunityApi {
  const requireActor = (): string => {
    const actorId = getActorId()
    if (!actorId) throw new CommunityError("signed-out", "Sign in to do that.")
    return actorId
  }

  const invalid = (message: string) => new CommunityError("invalid", message)
  const forbidden = (message = "You can't do that.") => new CommunityError("forbidden", message)
  const notFound = (message = "That couldn't be found.") => new CommunityError("not-found", message)

  /* ---------- shared lookups ------------------------------------------ */

  // Pages read only the records they show: the writers on them, and the blocks of whoever is asking,
  // never a whole collection.
  const loadUsers = async (ids: Iterable<string>) => {
    const users = await kernel.byIds<User>("users", Array.from(ids))
    return new Map(users.map((user) => [user.id, user]))
  }

  // Blocks either way involving one writer: all that any check about them needs.
  const blocksOf = async (userId: string | null): Promise<Block[]> => {
    if (!userId) return []
    const [mine, theirs] = await Promise.all([db.find<Block>("blocks", { blockerId: userId }), db.find<Block>("blocks", { blockedId: userId })])
    return [...mine, ...theirs]
  }

  // Block records are stored under "<blocker>:<blocked>".
  const blockedBetween = async (first: string, second: string) => {
    const [one, other] = await Promise.all([db.get<Block>("blocks", `${first}:${second}`), db.get<Block>("blocks", `${second}:${first}`)])
    return Boolean(one || other)
  }

  // Everyone in the circle: every account but the circle's own and those being deleted.
  const circleMembers = async (): Promise<User[]> =>
    (await db.query<User>("users", { where: { house: null }, orderBy: { field: "displayName" }, limit: QUERY_LIMIT })).filter((user) => !user.deletionScheduledFor)

  // Published books without their chapter text.
  const workListings = (where: CloudWhere) => db.query<PublishedWork>("published", { where, limit: QUERY_LIMIT, listing: true })
  const workListing = async (workId: string) =>
    typeof workId === "string" ? ((await db.query<PublishedWork>("published", { where: { id: workId }, limit: 1, listing: true }))[0] ?? null) : null
  const workListingsByIds = async (ids: string[]) => {
    const works = await kernel.inChunks(ids, (chunk) => db.query<PublishedWork>("published", { where: { id: { in: chunk } }, limit: chunk.length, listing: true }))
    return new Map(works.map((work) => [work.id, work]))
  }

  const cardFrom = (users: Map<string, User>, id: string): UserCard => {
    const user = users.get(id)
    return user ? toUserCard(user) : missingUserCard(id)
  }

  const blockedEitherWay = (blocks: Block[], userId: string): Set<string> => {
    const ids = new Set<string>()
    for (const block of blocks) {
      if (block.blockerId === userId) ids.add(block.blockedId)
      if (block.blockedId === userId) ids.add(block.blockerId)
    }
    return ids
  }

  // A writer's friends: every other account in the circle that isn't being deleted or suspended, except
  // anyone who blocked them or whom they blocked.
  const friendIdsOf = async (userId: string | null): Promise<Set<string>> => {
    if (!userId) return new Set()
    const [members, blocks] = await Promise.all([circleMembers(), blocksOf(userId)])
    const blocked = blockedEitherWay(blocks, userId)
    return new Set(members.filter((user) => user.id !== userId && !user.suspended && !blocked.has(user.id)).map((user) => user.id))
  }

  const relationshipBetween = async (viewerId: string, otherId: string): Promise<Relationship> => {
    if (viewerId === otherId) return "self"
    const [mine, theirs] = await Promise.all([db.get<Block>("blocks", `${viewerId}:${otherId}`), db.get<Block>("blocks", `${otherId}:${viewerId}`)])
    return mine ? "blocked" : theirs ? "blocked-by" : "friends"
  }

  const notify = async (
    userId: string,
    kind: NotificationKind,
    actorId: string,
    targetId: string | null,
    label: string,
    link?: string,
  ) => {
    if (userId === actorId) return
    // Nobody to tell when it's a deleted writer, whose threads and replies can stay up.
    const [recipient, blockedByThem, blockedByMe] = await Promise.all([
      db.get<User>("users", userId),
      db.get<Block>("blocks", `${userId}:${actorId}`),
      db.get<Block>("blocks", `${actorId}:${userId}`),
    ])
    if (blockedByThem || blockedByMe || !recipient) return
    const notification: Notification = {
      id: createId("ntf"),
      userId,
      kind,
      actorId,
      targetId,
      label,
      ...(link ? { link } : {}),
      read: false,
      createdAt: now(),
    }
    await db.put("notifications", notification)
  }

  const addActivity = async (actorId: string, kind: ActivityKind, extra: Partial<ActivityEvent> = {}) => {
    const event: ActivityEvent = { id: createId("act"), actorId, kind, cheers: [], createdAt: now(), ...extra }
    await db.put("activity", event)
  }

  const serverOwnerIds = options.serverOwnerIds ?? (() => [])
  const kernel = createForumKernel({ db, getActorId, isServerOwner: options.isAdmin ?? (() => false), notify, addActivity })

  // Whether someone is the circle's owner or a co-owner.
  const looksAfter = async (userId: string | null) => siteCan(await kernel.siteRoleOf(userId), "manage")

  const loadOwnedProject = async (projectId: string, actorId: string): Promise<ProjectRecord> => {
    const record = typeof projectId === "string" ? await loadProject(db, projectId) : null
    if (!record) throw notFound("That project could not be found.")
    if (record.ownerId !== actorId) throw forbidden("That project belongs to another account.")
    return record
  }

  // The owner or one of its co-writers. Only checks who may: a listing (no writing) is enough, so the
  // manuscript never leaves the database for a permission check.
  const loadWritableProject = async (projectId: string, actorId: string): Promise<ProjectRecord> => {
    const record = await loadProjectListing(db, projectId)
    if (!record) throw notFound("That project could not be found.")
    if (!(await writeAccess(db, record, actorId))) throw forbidden("That project belongs to another account.")
    return record
  }

  const requireOwnedMedia = async (mediaId: string | null | undefined, actorId: string) => {
    if (!mediaId) return null
    if ((await mediaOwnerOf(db, mediaId)) !== actorId) throw invalid("That image could not be found.")
    return mediaId
  }

  // Signed in and not suspended. A suspended writer can still write, read and keep backups, but not do
  // anything other writers would see: publish, leave notes, change their profile, add images, or start
  // challenges (the board's own checks are lib/community/forum-kernel.ts).
  const requireActiveWriter = async (): Promise<{ actorId: string; user: User }> => {
    const actorId = requireActor()
    const user = await db.get<User>("users", actorId)
    if (!user) throw new CommunityError("signed-out", "This account no longer exists. Sign in again.")
    const suspension = activeSuspension(user)
    if (suspension) throw forbidden(suspendedMessage(suspension))
    return { actorId, user }
  }

  const currentlyWritingFor = async (user: User): Promise<CurrentlyWriting | null> => {
    const projectId = user.profile.currentProjectId
    if (!projectId) return null
    const record = await loadProjectListing(db, projectId)
    if (!record || record.ownerId !== user.id || record.deletedAt) return null
    const words = Object.values(record.project.documents || {}).reduce((total, document) => total + (document?.wordCount || 0), 0)
    return {
      title: record.project.metadata.name,
      genre: user.profile.currentGenre,
      words,
      target: record.project.settings?.targetsSettings?.projectWordTarget || 80000,
      updatedAt: record.updatedAt,
    }
  }

  const computeStats = async (userId: string): Promise<WriterStats> => {
    // Projects as listings: stats need word counts and writing records, not the writing itself.
    const [owned, coWritten, ownedWorks, threads, shares, comments, notes, cheersGiven, sprints, entries, reading] = await Promise.all([
      db.query<ProjectRecord>("projects", { where: { ownerId: userId }, limit: QUERY_LIMIT, listing: true }),
      coWrittenProjects(db, userId),
      workListings({ ownerId: userId }),
      db.count("threads", { authorId: userId }),
      db.find<Share>("shares", { ownerId: userId }),
      db.find<ReaderComment>("readerComments", { authorId: userId }),
      db.find<WorkNote>("workNotes", { authorId: userId }),
      db.count("activity", { cheers: { has: userId } }),
      db.find<SprintRecord>("sprints", { userId }),
      db.find<ChallengeEntry>("challengeEntries", { userId }),
      db.find<ReadingProgress>("readingProgress", { readerId: userId }),
    ])
    // Whose manuscripts the writer commented on, and whose books they left notes on.
    const [commentedShares, notedWorks] = await Promise.all([
      kernel.byIds<Share>("shares", comments.map((comment) => comment.shareId)),
      workListingsByIds(notes.map((note) => note.workId)),
    ])
    const writing = combineWritingStats([
      ...owned.map((record) => ({ project: record.project, importedWords: record.importedWords, writer: { id: userId, owns: true } })),
      ...coWritten.map((record) => ({ project: record.project, writer: { id: userId, owns: false } })),
    ])
    const shareOwners = new Map(commentedShares.map((share) => [share.id, share.ownerId]))
    // A sprint counts toward keepsakes only when words were typed during it.
    const mySprints = sprints.filter((sprint) => sprint.words > 0)

    return {
      ...EMPTY_STATS,
      wordsWritten: writing.wordsWritten,
      daysWritten: writing.daysWritten,
      largestChapterWords: writing.largestChapterWords,
      typedWords: writing.typedWords,
      typedDays: writing.typedDays,
      typedChapterWords: writing.typedChapterWords,
      draftsComplete: owned.filter((record) => record.draftCompleteAt).length,
      publishedWorks: ownedWorks.length,
      publishUpdates: ownedWorks.reduce((total, work) => total + (work.updateCount || 0), 0),
      posts: threads,
      projectsShared: shares.filter((share) => share.grants.length > 0).length,
      betaComments: comments.filter((comment) => shareOwners.get(comment.shareId) !== userId).length,
      workNotes: new Set(notes.filter((note) => notedWorks.get(note.workId)?.ownerId !== userId).map((note) => note.workId)).size,
      cheersGiven,
      sprints: mySprints.length,
      longestSprintMinutes: mySprints.reduce((longest, sprint) => Math.max(longest, sprint.minutes), 0),
      lateNightSprints: mySprints.filter((sprint) => sprint.endedLocalHour >= 0 && sprint.endedLocalHour < 4).length,
      challengesJoined: entries.length,
      challengesFinished: entries.filter((entry) => entry.finishedAt).length,
      manuscriptsReadThrough: reading.filter((progress) => progress.finishedAt).length,
    }
  }

  const summarizeWork = (work: PublishedWork, users: Map<string, User>, viewerId: string | null): WorkSummary => ({
    id: work.id,
    title: work.title,
    blurb: work.blurb,
    genres: work.genres,
    coverColor: work.coverColor,
    coverMediaId: work.coverMediaId,
    mode: work.mode,
    author: cardFrom(users, work.ownerId),
    wordCount: work.wordCount,
    chapterCount: work.chapters.filter((chapter) => chapter.kind === "chapter").length,
    heartCount: work.hearts.length,
    hearted: viewerId ? work.hearts.includes(viewerId) : false,
    publishedAt: work.publishedAt,
    updatedAt: work.updatedAt,
  })

  const loadShare = async (shareId: string) => {
    const share = await db.get<Share>("shares", shareId)
    if (!share) throw notFound("That manuscript isn't shared anymore.")
    return share
  }

  // Who may read a share: its owner, and people on it who haven't blocked or been blocked by the owner.
  const shareRoleFor = async (share: Share, viewerId: string) => {
    if (share.ownerId === viewerId) return "owner" as const
    const grant = share.grants.find((entry) => entry.userId === viewerId)
    if (!grant) return null
    if (await blockedBetween(viewerId, share.ownerId)) return null
    return grant.role
  }

  const loadShareProject = async (share: Share) => {
    const record = await loadProject(db, share.projectId)
    if (!record || record.deletedAt || record.ownerId !== share.ownerId) throw notFound("That manuscript isn't shared anymore.")
    return record
  }

  const statusOrder = (status: ChallengeStatus) => (status === "running" ? 0 : status === "upcoming" ? 1 : 2)

  const toChallengeView = (
    challenge: Challenge,
    users: Map<string, User>,
    entries: ChallengeEntry[],
    viewerId: string | null,
    canRemove: boolean,
    today: string,
  ): ChallengeView => {
    const mine = entries.filter((entry) => entry.challengeId === challenge.id)
    return {
      challenge,
      host: cardFrom(users, challenge.ownerId),
      status: challengeStatus(challenge, today),
      participantCount: mine.length,
      totalWords: mine.reduce((total, entry) => total + entry.words, 0),
      mine: viewerId ? mine.find((entry) => entry.userId === viewerId) ?? null : null,
      canManage: Boolean(viewerId) && (challenge.ownerId === viewerId || canRemove),
    }
  }

  const joinAs = async (challenge: Challenge, userId: string) => {
    const id = `${challenge.id}:${userId}`
    if (await db.get<ChallengeEntry>("challengeEntries", id)) return
    const entry: ChallengeEntry = { id, challengeId: challenge.id, userId, joinedAt: now(), words: 0, progressAt: now(), finishedAt: null }
    await db.put("challengeEntries", entry)
  }

  // One of each genre however it's spelled ("Fantasy", "fantasy"), and none without a letter or digit.
  const cleanGenres = (genres: unknown) =>
    Array.isArray(genres)
      ? genres
          .map((genre) => cleanUserText(genre, 30).replace(/\s+/g, " "))
          .filter((genre) => genreKey(genre))
          .filter((genre, index, list) => list.findIndex((other) => genreKey(other) === genreKey(genre)) === index)
          .slice(0, 6)
      : []

  const forum = createForumService(kernel, { circleMembers, currentlyWritingFor })
  const admin = createAdminService(kernel)
  const site = createSiteService(kernel, serverOwnerIds)
  const feedback = createFeedbackService(kernel)
  const events = createEventsService(kernel)
  const submissions = createSubmissionService(kernel)
  const follows = createFollowService(kernel, { loadUsers, summarizeWork })

  // Whether an account may be deleted: the handle typed right, not the circle's own, nobody who looks
  // after the circle.
  const checkDeletable = async (user: User, confirmHandle: unknown, whose: "your" | "their") => {
    if (normalizeHandle(String(confirmHandle ?? "")) !== user.handle) throw invalid(`Type ${whose} handle, @${user.handle}, to confirm.`)
    if (user.house) throw forbidden("The circle's own account can't be deleted.")
    if (await kernel.siteRoleOf(user.id)) {
      throw invalid(whose === "your" ? "You're an owner or co-owner of the circle. Ask an owner to take away your role first." : "Take away their role as owner or co-owner first.")
    }
  }

  // Takes a book out of the Library, keeping it out of sight for UNPUBLISHED_KEEP_DAYS with its hearts,
  // notes and followers, so it can come back.
  const takeOutOfLibrary = async (work: PublishedWork, reason: { forAccountDeletion?: boolean } = {}) => {
    const kept: UnpublishedWork = {
      ...work,
      unpublishedAt: now(),
      ...(reason.forAccountDeletion ? { forAccountDeletion: true } : {}),
    }
    if (!(await db.commit({ collection: "unpublished", id: work.id, create: kept }, [{ collection: "published", delete: work.id }]))) {
      await db.put("unpublished", kept)
      await db.delete("published", work.id)
    }
  }

  // Puts an unpublished book back in the Library as it was.
  const backIntoLibrary = async (work: UnpublishedWork) => {
    const { unpublishedAt: _unpublishedAt, forAccountDeletion: _forAccountDeletion, ...book } = work
    await db.put("published", book satisfies PublishedWork)
    await db.delete("unpublished", work.id)
  }

  // An account's sign-in, then everything in it (lib/community/removal.ts), at once: the circle's owner
  // removing someone. The sign-in goes first, so they can't make the account again while it's removed;
  // if anything stops partway, asking again finishes (a sign-in already gone counts as closed).
  const deleteAccount = async (user: User, confirmHandle: unknown, whose: "your" | "their", erasePosts: boolean) => {
    await checkDeletable(user, confirmHandle, whose)
    await options.deleteSignIn?.(user.id)
    const { projectIds } = await deleteAccountData(kernel, user.id, { erasePosts })
    options.forgetRooms?.(projectIds)
  }

  // The keepsake check: every keepsake against the writer's stats, keeping the ones earned just now.
  const syncBadges = async (): Promise<BadgeAward[]> => {
    const actorId = requireActor()
    const [stats, awards] = await Promise.all([computeStats(actorId), db.find<BadgeAward>("badgeAwards", { userId: actorId })])
    const earned = new Set(awards.map((award) => award.badgeId))
    const fresh: BadgeAward[] = evaluateBadges(stats)
      .filter((badgeId) => !earned.has(badgeId))
      .map((badgeId) => ({ id: `${actorId}:${badgeId}`, userId: actorId, badgeId, earnedAt: now() }))
    if (fresh.length > 0) {
      await db.putMany("badgeAwards", fresh)
      for (const award of fresh) await addActivity(actorId, "badge", { badgeId: award.badgeId })
    }
    return fresh
  }

  return {
    ...forum,
    ...admin,
    ...site,
    ...feedback,
    ...events.api,
    ...submissions.api,
    ...follows.api,

    /* ---------- people ------------------------------------------------ */

    async getMe() {
      const actorId = requireActor()
      const user = await db.get<User>("users", actorId)
      if (!user) throw new CommunityError("signed-out", "This account no longer exists. Sign in again.")
      return user
    },

    async updateMe(patch) {
      const actorId = requireActor()
      const user = await db.get<User>("users", actorId)
      if (!user) throw new CommunityError("signed-out", "This account no longer exists. Sign in again.")
      const next: User = { ...user, profile: { ...user.profile } }

      if (patch.displayName !== undefined) {
        const displayName = cleanUserText(patch.displayName, 50)
        if (!displayName) throw invalid("Your name can't be empty.")
        next.displayName = displayName
      }
      if (patch.handle !== undefined) {
        const handle = normalizeHandle(patch.handle)
        const problem = handleProblem(handle)
        if (problem) throw invalid(problem)
        const holders = await db.query<User>("users", { where: { handle }, limit: 2 })
        if (holders.some((other) => other.id !== actorId)) throw invalid("That handle is taken.")
        next.handle = handle
      }
      if (patch.pronouns !== undefined) next.pronouns = cleanUserText(patch.pronouns, 30)
      if (patch.bio !== undefined) next.bio = cleanUserText(patch.bio, BIO_MAX_LENGTH)
      if (patch.genres !== undefined) next.genres = cleanGenres(patch.genres)
      if (patch.links !== undefined) {
        next.links = (Array.isArray(patch.links) ? patch.links : [])
          .map((link) => ({ label: cleanUserText(link?.label, 40), url: typeof link?.url === "string" ? link.url.trim() : "" }))
          .filter((link) => link.url)
          .slice(0, MAX_LINKS)
        const unsafe = next.links.find((link) => !isSafeHttpUrl(link.url))
        if (unsafe) throw invalid(`Links must start with http:// or https:// (${unsafe.url}).`)
        next.links = next.links.map((link) => ({ ...link, label: link.label || link.url.replace(/^https?:\/\//i, "") }))
      }
      if (patch.avatarMediaId !== undefined) next.avatarMediaId = await requireOwnedMedia(patch.avatarMediaId, actorId)
      if (patch.bannerMediaId !== undefined) next.bannerMediaId = await requireOwnedMedia(patch.bannerMediaId, actorId)
      if (patch.avatarColor !== undefined) {
        if (!isHexColor(patch.avatarColor)) throw invalid("Pick a color for your avatar.")
        next.avatarColor = patch.avatarColor
      }
      if (patch.showStats !== undefined) next.showStats = patch.showStats === true

      if (patch.profile !== undefined) {
        const profile = normalizeProfile({ ...user.profile, ...patch.profile })
        for (const mediaId of profile.moodboard) await requireOwnedMedia(mediaId, actorId)
        const awards = await db.find<BadgeAward>("badgeAwards", { userId: actorId })
        const earned = new Set(awards.map((award) => award.badgeId))
        profile.featuredBadges = profile.featuredBadges.filter((badgeId) => earned.has(badgeId))
        if (profile.currentProjectId) {
          const record = await loadProjectListing(db, profile.currentProjectId)
          if (!record || record.ownerId !== actorId) profile.currentProjectId = null
        }
        next.profile = profile
      }

      // A suspended writer can't change what others see of them until the suspension ends.
      const suspension = activeSuspension(user)
      if (suspension) {
        const shown = (person: User) =>
          JSON.stringify([person.displayName, person.handle, person.pronouns, person.bio, person.genres, person.links, person.avatarMediaId, person.bannerMediaId, normalizeProfile(person.profile)])
        if (shown(next) !== shown(user)) throw forbidden(suspendedMessage(suspension))
      }

      // Only what changed, so a suspension or a deletion written meanwhile stays.
      const changed = Object.fromEntries(Object.entries(next).filter(([field, value]) => value !== user[field as keyof User]))
      if (!(await db.commit({ collection: "users", id: actorId, patch: changed }))) throw new CommunityError("signed-out", "This account no longer exists. Sign in again.")
      return (await db.get<User>("users", actorId)) ?? next
    },

    // Profiles are for the circle's members: someone signed out sees none.
    async getProfile(handle) {
      const viewerId = getActorId()
      if (!viewerId || typeof handle !== "string") return null
      const [user] = await db.query<User>("users", { where: { handle: normalizeHandle(handle) }, limit: 1 })
      if (!user) return null
      const relationship = await relationshipBetween(viewerId, user.id)
      if (relationship === "blocked-by") return null
      // An account being deleted is hidden from everyone else until it's kept or gone.
      if (user.deletionScheduledFor && relationship !== "self") return null

      const limited = relationship === "blocked"
      // Why a writer was suspended is theirs alone.
      const { suspension: _suspension, ...shown } = user
      const reader = relationship !== "self" ? viewerId : null
      const [followerCount, follow] = await Promise.all([
        db.count("follows", { kind: "writer", targetId: user.id }),
        reader ? db.get<Follow>("follows", followId(reader, "writer", user.id)) : null,
      ])
      const base: ProfileView = {
        user: relationship === "self" ? user : shown,
        relationship,
        limited,
        stats: null,
        awards: [],
        currentlyWriting: null,
        published: [],
        followerCount,
        following: reader ? { following: Boolean(follow) } : null,
      }
      if (limited) {
        return {
          ...base,
          user: { ...shown, bio: "", links: [], genres: [], bannerMediaId: null, profile: { ...user.profile, moodboard: [], favoriteBooks: [] } },
        }
      }

      const usersById = new Map([[user.id, user]])
      const [awards, works] = await Promise.all([db.find<BadgeAward>("badgeAwards", { userId: user.id }), workListings({ ownerId: user.id })])
      return {
        ...base,
        stats: user.showStats || relationship === "self" ? await computeStats(user.id) : null,
        awards: awards.sort((left, right) => right.earnedAt.localeCompare(left.earnedAt)),
        currentlyWriting: await currentlyWritingFor(user),
        published: works
          .filter((work) => relationship === "self" || work.mode !== "unlisted")
          .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
          .map((work) => summarizeWork(work, usersById, viewerId)),
      }
    },

    async deleteMyAccount(confirmHandle, options = {}) {
      const actorId = requireActor()
      const user = await db.get<User>("users", actorId)
      if (!user) throw new CommunityError("signed-out", "This account no longer exists. Sign in again.")
      await checkDeletable(user, confirmHandle, "your")
      // Hidden now, gone for good later (lib/community/removal.ts deleteScheduledAccounts), unless kept.
      const deletesOn = user.deletionScheduledFor ?? new Date(Date.now() + ACCOUNT_DELETION_DAYS * DAY).toISOString()
      await db.put("users", { ...user, deletionScheduledFor: deletesOn, deletionErasesPosts: options?.erasePosts === true } satisfies User)
      for (const work of await db.query<PublishedWork>("published", { where: { ownerId: actorId }, limit: QUERY_LIMIT })) {
        await takeOutOfLibrary(work, { forAccountDeletion: true })
      }
      return { deletesOn }
    },

    async cancelAccountDeletion() {
      const actorId = requireActor()
      const user = await db.get<User>("users", actorId)
      if (!user) throw new CommunityError("signed-out", "This account no longer exists. Sign in again.")
      if (!user.deletionScheduledFor) return user
      const kept: User = { ...user, deletionScheduledFor: null, deletionErasesPosts: false }
      await db.put("users", kept)
      for (const work of await db.query<UnpublishedWork>("unpublished", { where: { ownerId: actorId, forAccountDeletion: true }, limit: QUERY_LIMIT })) {
        await backIntoLibrary(work)
      }
      return kept
    },

    async adminDeleteAccount(userId, confirmHandle, options = {}) {
      const viewer = await kernel.requireSite("owners", "Only the circle's owners can delete accounts.")
      if (userId === viewer.id) throw invalid("Delete your own account from your account menu.")
      const user = typeof userId === "string" && userId ? await db.get<User>("users", userId) : null
      if (!user || user.house) throw notFound("That writer could not be found.")
      await deleteAccount(user, confirmHandle, "their", options?.erasePosts === true)
    },

    async makeResetLink(userId) {
      const viewer = await kernel.requireSite("manage", "Only the circle's owner and co-owners make reset links.")
      if (userId === viewer.id) throw invalid("Change your own password in your account settings.")
      const user = typeof userId === "string" && userId ? await db.get<User>("users", userId) : null
      if (!user || user.house) throw notFound("That writer could not be found.")
      if (!canMakeResetLink(viewer.role, await kernel.siteRoleOf(user.id))) {
        throw forbidden(
          viewer.role === "owner"
            ? "Another owner has to reset their own password, with a spare key."
            : "Only the owner can make a reset link for a co-owner or an owner.",
        )
      }
      if (!options.makeResetLink) throw invalid("This circle can't make reset links right now.")
      return { link: await options.makeResetLink(user.id) }
    },

    async saveImage(blob, size, _kind) {
      const { actorId } = await requireActiveWriter()
      const mime = blob instanceof Blob ? imageTypeOf(new Uint8Array(await blob.slice(0, 12).arrayBuffer())) : null
      if (!mime || !IMAGE_TYPES.has(mime)) throw invalid("Use a JPEG, PNG, or WebP image.")
      if (blob.size > MAX_IMAGE_BYTES) throw invalid("That image is too large.")
      // Images only: books uploaded to read keep their files here too, and count against their own limits.
      const images = { ownerId: actorId, mime: { in: [...IMAGE_TYPES] } }
      if ((await db.count("media", { ...images, createdAt: { gte: new Date(Date.now() - HOUR).toISOString() } })) >= PACE.imagesPerHour) {
        throw new CommunityError("slow-down", "That's a lot of images in an hour. Try again a little later.")
      }
      if ((await db.count("media", images)) >= PACE.imagesInAll) {
        throw new CommunityError("slow-down", "Your account has as many images as it can hold. Ask the circle's owner if you need more room.")
      }
      const media: MediaRecord = {
        id: createId("img"),
        ownerId: actorId,
        // Stored and served as the type it really is.
        blob: blob.type === mime ? blob : new Blob([blob], { type: mime }),
        mime,
        width: Math.round(size.width),
        height: Math.round(size.height),
        createdAt: now(),
      }
      await db.put("media", media)
      return media.id
    },

    async getImage(mediaId) {
      const media = await db.get<MediaRecord>("media", mediaId)
      return media?.blob ?? null
    },

    /* ---------- blocks --------------------------------------------------- */

    async block(userId) {
      const actorId = requireActor()
      if (userId === actorId) throw invalid("You can't block yourself.")
      if (userId === HOUSE_USER_ID) throw invalid("The circle's own account can't be blocked. It only brings reminders and news.")
      const block: Block = { id: `${actorId}:${userId}`, blockerId: actorId, blockedId: userId, createdAt: now() }
      await db.put("blocks", block)
      // Neither writer keeps access to the other's shared manuscripts.
      const [mine, theirs] = await Promise.all([db.find<Share>("shares", { ownerId: actorId }), db.find<Share>("shares", { ownerId: userId })])
      for (const share of [...mine, ...theirs]) {
        const otherId = share.ownerId === actorId ? userId : share.ownerId === userId ? actorId : null
        if (!otherId || !share.grants.some((grant) => grant.userId === otherId)) continue
        const grants = share.grants.filter((grant) => grant.userId !== otherId)
        if (grants.length === 0) await db.delete("shares", share.id)
        else await db.put("shares", { ...share, grants, updatedAt: now() })
      }
    },

    async unblock(userId) {
      const actorId = requireActor()
      await db.delete("blocks", `${actorId}:${userId}`)
    },

    async listBlocked() {
      const actorId = requireActor()
      const blocks = await db.find<Block>("blocks", { blockerId: actorId })
      const users = await loadUsers(blocks.map((block) => block.blockedId))
      return blocks.map((block) => cardFrom(users, block.blockedId))
    },

    /* ---------- sharing -------------------------------------------------- */

    async getShareSettings(projectId) {
      const actorId = requireActor()
      const record = await loadOwnedProject(projectId, actorId)
      const [shares, friends] = await Promise.all([db.find<Share>("shares", { projectId }), friendIdsOf(actorId)])
      const users = await loadUsers(friends)
      return {
        share: shares[0] ?? null,
        friends: Array.from(friends)
          .filter((id) => users.has(id))
          .map((id) => cardFrom(users, id))
          .sort((left, right) => left.displayName.localeCompare(right.displayName)),
        chapters: listShareableChapters(record.project),
      }
    },

    async saveShare(projectId, input) {
      const actorId = requireActor()
      const record = await loadOwnedProject(projectId, actorId)
      const [shares, friends, blocks] = await Promise.all([db.find<Share>("shares", { projectId }), friendIdsOf(actorId), blocksOf(actorId)])
      const blocked = blockedEitherWay(blocks, actorId)
      const existing = shares[0] ?? null
      if (!Array.isArray(input?.grants)) throw invalid("Choose who to share with.")
      if (input.chapterIds != null && !Array.isArray(input.chapterIds)) throw invalid("Choose which chapters to share.")

      const grants: ShareGrant[] = []
      for (const requested of input.grants) {
        if (grants.some((grant) => grant.userId === requested.userId)) continue
        const previous = existing?.grants.find((grant) => grant.userId === requested.userId)
        // Someone already on the share can stay on it even if their account was paused since.
        if ((!friends.has(requested.userId) && !previous) || blocked.has(requested.userId)) {
          throw invalid("You can only share with people in the circle.")
        }
        // Co-writers and editors both work in the project's writing room.
        if (writesIn(requested.role) && !options.coWriting) {
          throw invalid("Writing together isn't available on this server right now. Choose Can read or Can comment for now.")
        }
        grants.push({
          userId: requested.userId,
          role: writesIn(requested.role) || requested.role === "commenter" ? requested.role : "reader",
          grantedAt: previous?.grantedAt ?? now(),
        })
      }

      if (grants.length === 0) {
        if (existing) await db.delete("shares", existing.id)
        return null
      }

      const available = new Set(listShareableChapters(record.project).map((chapter) => chapter.id))
      const chapterIds = input.chapterIds == null ? null : input.chapterIds.filter((id) => available.has(id))
      if (chapterIds && chapterIds.length === 0) throw invalid("Choose at least one chapter to share.")

      const share: Share = {
        id: existing?.id ?? createId("shr"),
        ownerId: actorId,
        projectId,
        chapterIds,
        grants,
        createdAt: existing?.createdAt ?? now(),
        updatedAt: now(),
      }
      await db.put("shares", share)
      const projectName = record.project.metadata.name
      for (const grant of grants) {
        if (existing?.grants.some((entry) => entry.userId === grant.userId)) continue
        if (grant.role === "co-writer") await notify(grant.userId, "co-writer-granted", actorId, projectId, `asked you to write “${projectName}” together`)
        else if (grant.role === "editor") await notify(grant.userId, "co-writer-granted", actorId, projectId, `asked you to edit “${projectName}”, suggesting changes for them to accept`)
        else await notify(grant.userId, "share-granted", actorId, share.id, `shared “${projectName}” with you`)
      }
      return share
    },

    async listSharedWithMe() {
      const actorId = requireActor()
      const [shares, blocks] = await Promise.all([sharesGrantedTo(db, actorId), blocksOf(actorId)])
      const blocked = blockedEitherWay(blocks, actorId)
      const users = await loadUsers(shares.map((share) => share.ownerId))
      const views = []
      for (const share of shares) {
        const grant = share.grants.find((entry) => entry.userId === actorId)
        if (!grant || blocked.has(share.ownerId)) continue
        try {
          // Counting a whole book's chapters means building it; chosen chapters are already counted.
          const record = share.chapterIds ? await loadProjectListing(db, share.projectId) : await loadProject(db, share.projectId)
          if (!record || record.deletedAt) continue
          views.push({
            shareId: share.id,
            // Co-writers and editors open the project itself; readers open the shared book.
            projectId: writesIn(grant.role) ? share.projectId : null,
            owner: cardFrom(users, share.ownerId),
            projectName: record.project.metadata.name,
            role: grant.role,
            chapterCount: share.chapterIds?.length ?? listShareableChapters(record.project).length,
            updatedAt: record.updatedAt,
          })
        } catch (error) {
          // One book that can't be read leaves the others listed.
          console.error(`Ascrivia couldn't list the shared book ${share.id}:`, error)
        }
      }
      return views.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    },

    async listMyShares() {
      const actorId = requireActor()
      const shares = await db.find<Share>("shares", { ownerId: actorId })
      return shares.map((share) => ({ projectId: share.projectId, friendCount: share.grants.length }))
    },

    async openShare(shareId) {
      const actorId = requireActor()
      const share = await loadShare(shareId)
      const role = await shareRoleFor(share, actorId)
      if (!role) throw forbidden("This manuscript hasn't been shared with you.")
      const record = await loadShareProject(share)
      const [comments, blocks] = await Promise.all([db.find<ReaderComment>("readerComments", { shareId: share.id }), blocksOf(actorId)])
      const blocked = blockedEitherWay(blocks, actorId)
      const shown = comments
        // Readers see their own comments; the writer sees everyone's.
        .filter((comment) => (role === "owner" ? !blocked.has(comment.authorId) : comment.authorId === actorId))
      const users = await loadUsers([share.ownerId, ...shown.map((comment) => comment.authorId)])
      const visibleComments: ReaderCommentView[] = shown
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
        .map((comment) => ({ comment, author: cardFrom(users, comment.authorId) }))
      const owner = cardFrom(users, share.ownerId)
      return {
        share,
        owner,
        role,
        projectName: record.project.metadata.name,
        book: { ...buildShareBook(record.project, share.chapterIds), author: owner.displayName },
        updatedAt: record.updatedAt,
        comments: visibleComments,
      }
    },

    async addReaderComment(shareId, input) {
      const { actorId } = await requireActiveWriter()
      const share = await loadShare(shareId)
      const role = await shareRoleFor(share, actorId)
      if (role !== "commenter" && !writesIn(role)) throw forbidden("You can read this manuscript but not comment on it.")
      const record = await loadShareProject(share)
      const chapter = buildShareBook(record.project, share.chapterIds).chapters.find((entry) => entry.id === input.chapterId)
      if (!chapter || chapter.kind !== "chapter") throw invalid("Comments go on a chapter.")
      const text = cleanUserText(input.text, COMMENT_MAX_LENGTH)
      if (!text) throw invalid("Write a comment first.")
      await kernel.assertPace("readerComments", "authorId", actorId, HOUR, PACE.readerCommentsPerHour, "That's a lot of comments in an hour. Take a breath and come back to it.")
      const comment: ReaderComment = {
        id: createId("cmt"),
        shareId,
        projectId: share.projectId,
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        quote: cleanUserText(input.quote, 300),
        text,
        authorId: actorId,
        resolved: false,
        createdAt: now(),
      }
      await db.put("readerComments", comment)
      await notify(share.ownerId, "reader-comment", actorId, share.projectId, `commented on “${record.project.metadata.name}”`)
      return comment
    },

    async listProjectComments(projectId) {
      const actorId = requireActor()
      await loadWritableProject(projectId, actorId)
      const [comments, blocks] = await Promise.all([db.find<ReaderComment>("readerComments", { projectId }), blocksOf(actorId)])
      const blocked = blockedEitherWay(blocks, actorId)
      const shown = comments.filter((comment) => !blocked.has(comment.authorId))
      const users = await loadUsers(shown.map((comment) => comment.authorId))
      return shown
        .sort(newestFirst)
        .map((comment) => ({ comment, author: cardFrom(users, comment.authorId) }))
    },

    async setCommentResolved(commentId, resolved) {
      const actorId = requireActor()
      const comment = await db.get<ReaderComment>("readerComments", commentId)
      if (!comment) return
      await loadWritableProject(comment.projectId, actorId)
      await db.put("readerComments", { ...comment, resolved: resolved === true })
    },

    /* ---------- publishing ----------------------------------------------- */

    async getPublishedForProject(projectId) {
      const actorId = requireActor()
      // The stored id from here on, never what the browser sent.
      const { id } = await loadWritableProject(projectId, actorId)
      const works = await workListings({ projectId: id })
      if (works[0]) return works[0]
      // One unpublished lately, which comes back as it was if published again.
      return (await db.query<UnpublishedWork>("unpublished", { where: { projectId: id }, limit: 1 }))[0] ?? null
    },

    async publish(projectId, input) {
      const { actorId } = await requireActiveWriter()
      const record = await loadOwnedProject(projectId, actorId)
      const title = cleanUserText(input.title, 120)
      if (!title) throw invalid("Give your book a title.")
      const mode = input.mode === "excerpt" || input.mode === "unlisted" ? input.mode : "full"
      const excerptChapters = Math.min(50, Math.max(1, Math.round(Number(input.excerptChapters) || 1)))
      const fullBook = buildShareBook({ ...record.project, metadata: { ...record.project.metadata, name: title } }, null)
      // A book unpublished lately comes back as it was, with its hearts, notes and followers.
      const restored = (await workListings({ projectId }))[0]
        ? null
        : ((await db.query<UnpublishedWork>("unpublished", { where: { projectId, ownerId: actorId }, limit: 1 }))[0] ?? null)
      const existing = (await workListings({ projectId }))[0] ?? restored
      const workId = existing?.id ?? createId("wrk")
      const at = Date.now()
      const chapters = mode === "excerpt" ? takeExcerpt(fullBook.chapters, excerptChapters) : fullBook.chapters
      if (!chapters.some((chapter) => chapter.kind === "chapter")) {
        throw invalid("There's nothing to publish yet. Write a chapter, and make sure it's included in compile.")
      }
      // When each chapter first came out. Chapters of books from before this count from the book's day.
      const stamp = new Date(at).toISOString()
      const before = new Set((existing?.chapters ?? []).map((chapter) => chapter.id))
      const chapterDates: Record<string, string> = {}
      const fresh: string[] = []
      for (const chapter of chapters) {
        if (chapter.kind !== "chapter") continue
        const known = existing?.chapterDates?.[chapter.id] ?? (before.has(chapter.id) ? existing?.publishedAt : undefined)
        chapterDates[chapter.id] = known ?? stamp
        if (!known) fresh.push(chapter.id)
      }
      const work: PublishedWork & { revision: number } = {
        id: workId,
        ownerId: actorId,
        projectId,
        title,
        blurb: cleanUserText(input.blurb, 600),
        genres: cleanGenres(input.genres).slice(0, 5),
        contentNotes: cleanUserText(input.contentNotes, 300),
        coverColor: isHexColor(input.coverColor) ? input.coverColor : "#4b5d8c",
        coverMediaId: await requireOwnedMedia(input.coverMediaId, actorId),
        mode,
        excerptChapters,
        chapters,
        wordCount: countBookWords(chapters),
        hearts: existing?.hearts ?? [],
        publishedAt: existing?.publishedAt ?? stamp,
        updatedAt: stamp,
        updateCount: existing ? (existing.updateCount || 0) + 1 : 0,
        writingRecord: input.showWritingRecord ? summarizeWritingRecord(record.project, record.importedWords) : null,
        chapterDates,
        lastChapterAt: existing && fresh.length === 0 ? (existing.lastChapterAt ?? existing.publishedAt) : stamp,
        revision: ((existing as { revision?: number } | null)?.revision ?? 0) + 1,
      }
      await db.put("published", work)
      if (restored) await db.delete("unpublished", restored.id)
      if (!existing && mode !== "unlisted") await addActivity(actorId, "published", { workId: work.id })
      // Lucy brings a new book, or new chapters, to the readers who follow them.
      if (!existing) await announce(db, work, { kind: "new-book" })
      else if (fresh.length > 0) await announce(db, work, { kind: "new-chapter", chapterIds: fresh })
      return work
    },

    async unpublish(workId) {
      const actorId = requireActor()
      const work = await db.get<PublishedWork>("published", workId)
      if (!work) return
      if (work.ownerId !== actorId) throw forbidden("Only the author can unpublish this book.")
      // Kept out of sight for a while with its notes and followers, so publishing it again brings them back.
      await takeOutOfLibrary(work)
    },

    async listLibrary(options) {
      const viewerId = getActorId()
      const [works, blocks] = await Promise.all([db.getAll<PublishedWork>("published"), blocksOf(viewerId)])
      const blocked = viewerId ? blockedEitherWay(blocks, viewerId) : new Set<string>()
      const wantedGenre = typeof options?.genre === "string" ? genreKey(options.genre) : ""
      const shown = works
        .filter((work) => work.mode !== "unlisted" && !blocked.has(work.ownerId))
        .filter((work) => !wantedGenre || work.genres.some((genre) => genreKey(genre) === wantedGenre))
      const [users, allSeries] = await Promise.all([loadUsers(shown.map((work) => work.ownerId)), db.getAll<Series>("series")])
      // A published book in one of its writer's series says which, and where in it, so the Library can bundle them.
      const inSeries = new Map<string, { series: string; seriesIndex: number }>()
      for (const series of allSeries) series.projectIds.forEach((projectId, at) => inSeries.set(`${series.ownerId}:${projectId}`, { series: series.name, seriesIndex: at + 1 }))
      return shown
        .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
        .map((work) => ({ ...summarizeWork(work, users, viewerId), ...inSeries.get(`${work.ownerId}:${work.projectId}`) }))
    },

    async getWork(workId) {
      const viewerId = getActorId()
      if (typeof workId !== "string") return null
      const work = await db.get<PublishedWork>("published", workId)
      if (!work) return null
      const [allNotes, blocks, canRemove] = await Promise.all([db.find<WorkNote>("workNotes", { workId }), blocksOf(viewerId), looksAfter(viewerId)])
      const blocked = viewerId ? blockedEitherWay(blocks, viewerId) : new Set<string>()
      if (blocked.has(work.ownerId)) return null
      const notes = allNotes.filter((note) => !blocked.has(note.authorId))
      const users = await loadUsers([work.ownerId, ...notes.map((note) => note.authorId)])
      const reader = viewerId && viewerId !== work.ownerId ? viewerId : null
      const [followerCount, followsWork, followsWriter] = await Promise.all([
        db.count("follows", { kind: "work", targetId: work.id }),
        reader ? db.get<Follow>("follows", followId(reader, "work", work.id)) : null,
        reader ? db.get<Follow>("follows", followId(reader, "writer", work.ownerId)) : null,
      ])
      const detail: WorkDetail = {
        ...summarizeWork(work, users, viewerId),
        work,
        contentNotes: work.contentNotes,
        canManage: work.ownerId === viewerId,
        canRemove,
        followerCount,
        following: reader ? { work: Boolean(followsWork), author: Boolean(followsWriter) } : null,
        notes: notes
          .sort(newestFirst)
          .map((note) => ({
            note,
            author: cardFrom(users, note.authorId),
            canDelete: note.authorId === viewerId || work.ownerId === viewerId || canRemove,
          })),
      }
      return detail
    },

    async toggleWorkHeart(workId) {
      const { actorId } = await requireActiveWriter()
      const work = await workListing(workId)
      if (!work || (await blockedBetween(actorId, work.ownerId))) throw notFound("That book could not be found.")
      // Checked against the book's revision, so two readers hearting at once both count.
      let hearted = false
      await kernel.patch<PublishedWork & { revision?: number }>("published", workId, (current) => {
        hearted = current.hearts.includes(actorId)
        return { ...current, hearts: hearted ? current.hearts.filter((id) => id !== actorId) : [...current.hearts, actorId] }
      })
      return !hearted
    },

    async addWorkNote(workId, body) {
      const { actorId } = await requireActiveWriter()
      const work = await workListing(workId)
      if (!work || (await blockedBetween(actorId, work.ownerId))) throw notFound("That book could not be found.")
      const text = cleanUserText(body, COMMENT_MAX_LENGTH)
      if (!text) throw invalid("Write a note first.")
      await kernel.assertPace("workNotes", "authorId", actorId, HOUR, PACE.bookNotesPerHour, "That's a lot of notes in an hour. Try again a little later.")
      const note: WorkNote = { id: createId("nte"), workId, authorId: actorId, body: text, createdAt: now() }
      await db.put("workNotes", note)
      await notify(work.ownerId, "work-note", actorId, workId, `left a note on “${work.title}”`)
      return note
    },

    async deleteWorkNote(noteId) {
      const actorId = requireActor()
      const note = await db.get<WorkNote>("workNotes", noteId)
      if (!note) return
      const work = await workListing(note.workId)
      if (note.authorId !== actorId && work?.ownerId !== actorId && !(await looksAfter(actorId))) throw forbidden("You can only delete your own notes.")
      await db.delete("workNotes", noteId)
    },

    /* ---------- badges, activity, sprints, drafts ------------------------------ */

    async getMyStats() {
      return computeStats(requireActor())
    },

    // The year in writing, across every project the writer writes in, the trash included: words
    // written then still count.
    async getYearInReview(year) {
      const userId = requireActor()
      const thisYear = new Date().getFullYear()
      const target = Number.isInteger(year) && Number(year) >= 2000 && Number(year) <= thisYear ? Number(year) : thisYear
      const [owned, coWritten, awards, works, sprints, entries] = await Promise.all([
        db.query<ProjectRecord>("projects", { where: { ownerId: userId }, limit: QUERY_LIMIT, listing: true }),
        coWrittenProjects(db, userId),
        db.find<BadgeAward>("badgeAwards", { userId }),
        workListings({ ownerId: userId }),
        db.find<SprintRecord>("sprints", { userId }),
        db.find<ChallengeEntry>("challengeEntries", { userId }),
      ])
      const projects: YearProjectSource[] = [
        ...owned.map((record) => ({
          id: record.id,
          title: record.project.metadata.name,
          history: writerHistory(record.project, { id: userId, owns: true }),
          typed: writerTypedHistory(record.project, { id: userId, owns: true }),
          record: record.project.settings?.targetsSettings?.writingRecord,
        })),
        ...coWritten.map((record) => ({
          id: record.id,
          title: record.project.metadata.name,
          history: writerHistory(record.project, { id: userId, owns: false }),
          typed: writerTypedHistory(record.project, { id: userId, owns: false }),
        })),
      ]
      return buildYearInReview({
        year: target,
        projects,
        keepsakes: awards.map((award) => ({ badgeId: award.badgeId, name: getBadge(award.badgeId)?.name ?? award.badgeId, earnedAt: award.earnedAt })),
        published: works.map((work) => ({ id: work.id, title: work.title, publishedAt: work.publishedAt })),
        sprints: sprints.map((sprint) => ({ minutes: sprint.minutes, words: sprint.words, endedAt: sprint.endedAt })),
        challengesFinished: entries.map((entry) => entry.finishedAt).filter((at): at is string => Boolean(at)),
        draftsCompleted: owned.filter((record) => record.draftCompleteAt).map((record) => ({ title: record.project.metadata.name, at: record.draftCompleteAt as string })),
      })
    },

    async listAwards(userId) {
      const targetId = userId ?? requireActor()
      const awards = await db.find<BadgeAward>("badgeAwards", { userId: targetId })
      return awards.sort((left, right) => right.earnedAt.localeCompare(left.earnedAt))
    },

    syncBadges,

    async listActivity() {
      const actorId = requireActor()
      const friends = await friendIdsOf(actorId)
      const actors = [actorId, ...friends]
      // The newest from the writer and their friends; a little over a page, as some may be left out.
      const recent = await kernel.inChunks(actors, (chunk) =>
        db.query<ActivityEvent>("activity", { where: { actorId: { in: chunk } }, orderBy: { field: "createdAt", direction: "desc" }, limit: 100 }),
      )
      const workById = await workListingsByIds(recent.flatMap((event) => (event.workId ? [event.workId] : [])))
      const events = recent
        .filter((event) => event.kind !== "published" || Boolean(event.workId && workById.has(event.workId)))
        .sort(newestFirst)
        .slice(0, 60)
      const users = await loadUsers(events.map((event) => event.actorId))
      return events.map(
        (event): ActivityView => ({
          event,
          actor: cardFrom(users, event.actorId),
          workTitle: event.workId ? workById.get(event.workId)?.title ?? null : null,
          cheerCount: event.cheers.length,
          cheered: event.cheers.includes(actorId),
          canCheer: event.actorId !== actorId,
        }),
      )
    },

    async toggleCheer(eventId) {
      const { actorId } = await requireActiveWriter()
      const event = await db.get<ActivityEvent>("activity", eventId)
      if (!event) throw notFound("That moment could not be found.")
      if (event.actorId === actorId) throw invalid("Cheer for your friends; they'll cheer for you.")
      if (!(await friendIdsOf(actorId)).has(event.actorId)) throw forbidden("You can cheer for people in the circle.")
      const cheered = event.cheers.includes(actorId)
      await db.put("activity", { ...event, cheers: cheered ? event.cheers.filter((id) => id !== actorId) : [...event.cheers, actorId] })
      if (!cheered) await notify(event.actorId, "cheer", actorId, event.id, "cheered for you")
      return !cheered
    },

    async recordSprint(input) {
      const actorId = requireActor()
      await loadWritableProject(input.projectId, actorId)
      const sprint: SprintRecord = {
        id: createId("spr"),
        userId: actorId,
        projectId: input.projectId,
        projectName: cleanUserText(input.projectName, 120),
        minutes: boundedInt(input.minutes, 1, 600, 1),
        words: boundedInt(input.words, 0, 50_000, 0),
        startedAt: isoOrNow(input.startedAt),
        endedAt: isoOrNow(input.endedAt),
        // An hour that can't be read doesn't count toward the late-night keepsake.
        endedLocalHour: boundedInt(input.endedLocalHour, 0, 23, 12),
        eventId: typeof input.eventId === "string" && input.eventId.length <= 120 ? input.eventId : null,
      }
      await db.put("sprints", sprint)
      if (sprint.eventId) await events.recordEventSprint(sprint.eventId, actorId, sprint.words, sprint.endedAt)
    },

    async setDraftComplete(projectId, complete) {
      const actorId = requireActor()
      // Only this field changes, so the writing isn't read, and a save landing meanwhile is kept.
      const record = typeof projectId === "string" ? await loadProjectListing(db, projectId) : null
      if (!record) throw notFound("That project could not be found.")
      if (record.ownerId !== actorId) throw forbidden("That project belongs to another account.")
      const wasComplete = Boolean(record.draftCompleteAt)
      await db.commit({ collection: "projects", id: record.id, patch: { draftCompleteAt: complete ? record.draftCompleteAt ?? now() : null } })
      if (complete && !wasComplete) {
        await addActivity(actorId, "draft-complete", { projectName: record.project.metadata.name })
      }
    },

    async getCurrentlyWriting(userId) {
      const viewerId = getActorId()
      if (!viewerId || typeof userId !== "string") return null
      const user = await db.get<User>("users", userId)
      if (!user) return null
      const relationship = await relationshipBetween(viewerId, userId)
      if (relationship === "blocked" || relationship === "blocked-by") return null
      return currentlyWritingFor(user)
    },

    /* ---------- notifications ---------------------------------------------- */

    async listNotifications() {
      const actorId = requireActor()
      // Sprints about to start and submissions due a follow-up become notifications here, so no timer
      // runs on the server.
      await Promise.all([events.remindEvents(actorId), submissions.remindSubmissions(actorId)])
      const [notifications, blocks] = await Promise.all([
        db.query<Notification>("notifications", { where: { userId: actorId }, orderBy: { field: "createdAt", direction: "desc" }, limit: 80 }),
        blocksOf(actorId),
      ])
      const blocked = blockedEitherWay(blocks, actorId)
      const shown = notifications.filter((notification) => !blocked.has(notification.actorId)).slice(0, 50)
      const actors = await db.query<User>("users", { where: { id: { in: Array.from(new Set(shown.map((notification) => notification.actorId))) } }, limit: 50 })
      const users = new Map(actors.map((user) => [user.id, user]))
      return shown.map((notification): NotificationView => ({ notification, actor: cardFrom(users, notification.actorId) }))
    },

    async markNotificationsRead(ids) {
      const actorId = requireActor()
      if (ids !== undefined && (!Array.isArray(ids) || ids.length > 50 || !ids.every((id) => typeof id === "string"))) throw invalid("Those notifications couldn't be marked read.")
      const unread = ids
        ? (await kernel.byIds<Notification>("notifications", ids)).filter((notification) => notification.userId === actorId && !notification.read)
        : await db.query<Notification>("notifications", { where: { userId: actorId, read: false }, limit: 500 })
      if (unread.length === 0) return
      await db.putMany(
        "notifications",
        unread.map((notification) => ({ ...notification, read: true })),
      )
    },

    /* ---------- reading a shared manuscript --------------------------------- */

    async addReaderReaction(shareId, input) {
      const { actorId } = await requireActiveWriter()
      const share = await loadShare(shareId)
      const role = await shareRoleFor(share, actorId)
      if (role !== "commenter" && !writesIn(role)) throw forbidden("You can read this manuscript but not react to it.")
      if (!REACTION_KINDS.has(input.kind)) throw invalid("Pick a reaction.")
      const quote = cleanUserText(input.quote, 300)
      if (!quote) throw invalid("Select some words to react to.")
      const record = await loadShareProject(share)
      const chapter = buildShareBook(record.project, share.chapterIds).chapters.find((entry) => entry.id === input.chapterId)
      if (!chapter || chapter.kind !== "chapter") throw invalid("Reactions go on a chapter.")
      // The same reaction to the same words counts once.
      const mine = await db.find<ReaderReaction>("readerReactions", { shareId, authorId: actorId })
      if (mine.some((reaction) => reaction.chapterId === chapter.id && reaction.quote === quote && reaction.kind === input.kind)) return
      const reaction: ReaderReaction = {
        id: createId("rct"),
        shareId,
        projectId: share.projectId,
        chapterId: chapter.id,
        quote,
        kind: input.kind,
        authorId: actorId,
        createdAt: now(),
      }
      await db.put("readerReactions", reaction)
    },

    async recordReadingProgress(shareId, input) {
      const actorId = requireActor()
      const share = await loadShare(shareId)
      const role = await shareRoleFor(share, actorId)
      if (!role) throw forbidden("This manuscript hasn't been shared with you.")
      // The writer reading their own share isn't a reader.
      if (role === "owner") return
      const fraction = Math.min(1, Math.max(0, Number(input.fraction) || 0))
      const record = await loadShareProject(share)
      const chapters = buildShareBook(record.project, share.chapterIds).chapters.filter((entry) => entry.kind === "chapter")
      const chapter = chapters.find((entry) => entry.id === input.chapterId)
      if (!chapter) return
      const id = `${shareId}:${actorId}`
      const existing = await db.get<ReadingProgress>("readingProgress", id)
      const reached = Math.max(existing?.chapters[chapter.id] ?? 0, Math.round(fraction * 1000) / 1000)
      const finished = existing?.finishedAt ?? (chapter.id === chapters[chapters.length - 1]?.id && reached >= READ_TO_END ? now() : null)
      if (existing && existing.chapters[chapter.id] === reached && existing.lastChapterId === chapter.id && existing.finishedAt === finished) return
      const progress: ReadingProgress = {
        id,
        shareId,
        projectId: share.projectId,
        readerId: actorId,
        chapters: { ...(existing?.chapters ?? {}), [chapter.id]: reached },
        lastChapterId: chapter.id,
        finishedAt: finished,
        updatedAt: now(),
      }
      await db.put("readingProgress", progress)
    },

    async getReadingReport(projectId) {
      const actorId = requireActor()
      const record = await loadOwnedProject(projectId, actorId)
      const share = (await db.find<Share>("shares", { projectId }))[0]
      if (!share) return null
      const chapters = buildShareBook(record.project, share.chapterIds).chapters.filter((entry) => entry.kind === "chapter")
      const texts = new Map(chapters.map((chapter) => [chapter.id, plainTextOf(chapter.html)]))
      const [progress, reactions, blocks] = await Promise.all([
        db.find<ReadingProgress>("readingProgress", { shareId: share.id }),
        db.find<ReaderReaction>("readerReactions", { shareId: share.id }),
        blocksOf(actorId),
      ])
      const blocked = blockedEitherWay(blocks, actorId)
      const users = await loadUsers([...progress.map((entry) => entry.readerId), ...reactions.map((reaction) => reaction.authorId)])
      const report: ReadingReport = {
        chapters: chapters.map((chapter) => ({ id: chapter.id, title: chapter.title, wordCount: chapter.wordCount })),
        readers: progress
          .filter((entry) => !blocked.has(entry.readerId))
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
          .map((entry) => ({
            reader: cardFrom(users, entry.readerId),
            chapters: entry.chapters,
            lastChapterId: entry.lastChapterId,
            finished: Boolean(entry.finishedAt),
            updatedAt: entry.updatedAt,
          })),
        reactions: reactions
          .filter((reaction) => !blocked.has(reaction.authorId) && texts.has(reaction.chapterId))
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
          .map((reaction) => {
            const text = texts.get(reaction.chapterId) ?? ""
            const at = text.indexOf(plainTextOf(reaction.quote))
            return { reaction, author: cardFrom(users, reaction.authorId), position: at < 0 || !text ? null : at / text.length }
          }),
      }
      return report
    },

    /* ---------- challenges ------------------------------------------------- */

    async listChallenges() {
      const viewerId = getActorId()
      const [challenges, entries, blocks, canRemove] = await Promise.all([
        db.getAll<Challenge>("challenges"),
        db.getAll<ChallengeEntry>("challengeEntries"),
        blocksOf(viewerId),
        looksAfter(viewerId),
      ])
      const blocked = viewerId ? blockedEitherWay(blocks, viewerId) : new Set<string>()
      const users = await loadUsers(challenges.map((challenge) => challenge.ownerId))
      const today = todayKey()
      return challenges
        // One kept before its dates were checked as text is passed over rather than breaking the board.
        .filter((challenge) => !blocked.has(challenge.ownerId) && typeof challenge.startsOn === "string" && typeof challenge.endsOn === "string")
        .map((challenge) => toChallengeView(challenge, users, entries, viewerId, canRemove, today))
        .sort((left, right) => statusOrder(left.status) - statusOrder(right.status) || left.challenge.startsOn.localeCompare(right.challenge.startsOn))
    },

    async getChallenge(challengeId) {
      const viewerId = getActorId()
      const challenge = await db.get<Challenge>("challenges", challengeId)
      if (!challenge) return null
      const [entries, blocks, canRemove] = await Promise.all([
        db.find<ChallengeEntry>("challengeEntries", { challengeId }),
        blocksOf(viewerId),
        looksAfter(viewerId),
      ])
      const blocked = viewerId ? blockedEitherWay(blocks, viewerId) : new Set<string>()
      if (blocked.has(challenge.ownerId)) return null
      const users = await loadUsers([challenge.ownerId, ...entries.map((entry) => entry.userId)])
      const view = toChallengeView(challenge, users, entries, viewerId, canRemove, todayKey())
      const detail: ChallengeDetail = {
        ...view,
        participants: entries
          .filter((entry) => !blocked.has(entry.userId))
          .sort((left, right) => right.words - left.words || left.joinedAt.localeCompare(right.joinedAt))
          .map((entry) => ({
            user: cardFrom(users, entry.userId),
            words: entry.words,
            finished: Boolean(entry.finishedAt),
            progressAt: entry.progressAt,
          })),
      }
      return detail
    },

    async createChallenge(input) {
      const { actorId } = await requireActiveWriter()
      const title = cleanUserText(input.title, 80)
      if (!title) throw invalid("Give the challenge a name.")
      const target = Math.round(Number(input.target))
      if (!Number.isFinite(target) || target < 100 || target > MAX_CHALLENGE_TARGET) throw invalid("Set a goal between 100 and 1,000,000 words.")
      // Strings only: a list holding one date would pass the pattern and break the board when listed.
      if (typeof input.startsOn !== "string" || typeof input.endsOn !== "string" || !DAY_KEY.test(input.startsOn) || !DAY_KEY.test(input.endsOn)) {
        throw invalid("Choose a start and an end date.")
      }
      if (input.endsOn < input.startsOn) throw invalid("The challenge has to end after it starts.")
      if (addDays(input.startsOn, MAX_CHALLENGE_DAYS) < input.endsOn) throw invalid("Challenges can run for up to a year.")
      // A day's leeway: the server's day can be ahead of or behind the writer's own.
      if (input.endsOn < addDays(todayKey(), -1)) throw invalid("That challenge would already be over.")
      await kernel.assertPace("challenges", "ownerId", actorId, DAY, PACE.challengesPerDay, "That's a lot of challenges for one day. Try again tomorrow.")
      const challenge: Challenge = {
        id: createId("chl"),
        title,
        description: cleanUserText(input.description, 600),
        ownerId: actorId,
        goal: { kind: "words", target },
        startsOn: input.startsOn,
        endsOn: input.endsOn,
        createdAt: now(),
      }
      await db.put("challenges", challenge)
      await joinAs(challenge, actorId)
      return challenge
    },

    async deleteChallenge(challengeId) {
      const actorId = requireActor()
      const challenge = await db.get<Challenge>("challenges", challengeId)
      if (!challenge) return
      const removing = challenge.ownerId !== actorId
      if (removing && !(await looksAfter(actorId))) throw forbidden("Only whoever started a challenge, or the circle's owner, can remove it.")
      for (const entry of await db.find<ChallengeEntry>("challengeEntries", { challengeId })) await db.delete("challengeEntries", entry.id)
      await db.delete("challenges", challengeId)
      if (removing) await notify(challenge.ownerId, "content-removed", actorId, challenge.id, `took down your challenge “${challenge.title}”`, "/challenges")
    },

    async joinChallenge(challengeId) {
      const { actorId } = await requireActiveWriter()
      const challenge = await db.get<Challenge>("challenges", challengeId)
      if (!challenge) throw notFound("That challenge could not be found.")
      if (await blockedBetween(actorId, challenge.ownerId)) throw forbidden("You can't join this challenge.")
      if (challengeStatus(challenge) === "ended") throw invalid("That challenge is over.")
      await joinAs(challenge, actorId)
    },

    async leaveChallenge(challengeId) {
      const actorId = requireActor()
      await db.delete("challengeEntries", `${challengeId}:${actorId}`)
    },

    async syncChallengeProgress() {
      const actorId = requireActor()
      const entries = await db.find<ChallengeEntry>("challengeEntries", { userId: actorId })
      if (entries.length === 0) return []
      const today = todayKey()
      const challenges = (await Promise.all(entries.map((entry) => db.get<Challenge>("challenges", entry.challengeId)))).filter(
        (challenge): challenge is Challenge => Boolean(challenge),
      )
      // Only challenges under way, or just ended, can still change.
      const live = challenges.filter((challenge) => challenge.startsOn <= addDays(today, 1) && addDays(challenge.endsOn, CHALLENGE_GRACE_DAYS) >= today)
      if (live.length === 0) return []
      // Listings carry each project's writing record, which is all the count needs.
      const [owned, coWritten] = await Promise.all([
        db.query<ProjectRecord>("projects", { where: { ownerId: actorId }, limit: QUERY_LIMIT, listing: true }),
        coWrittenProjects(db, actorId),
      ])
      const projects = [...owned, ...coWritten]
      const finishedNow: ChallengeEntry[] = []
      for (const challenge of live) {
        const entry = entries.find((candidate) => candidate.challengeId === challenge.id)
        if (!entry) continue
        const words = wordsBetween(projects, actorId, challenge.startsOn, challenge.endsOn)
        const finishedAt = entry.finishedAt ?? (words >= challenge.goal.target ? now() : null)
        if (words === entry.words && finishedAt === entry.finishedAt) continue
        const next: ChallengeEntry = { ...entry, words, progressAt: now(), finishedAt }
        await db.put("challengeEntries", next)
        if (finishedAt && !entry.finishedAt) {
          finishedNow.push(next)
          await addActivity(actorId, "challenge-finished", { challengeId: challenge.id, challengeTitle: challenge.title })
        }
      }
      return finishedNow
    },
  }
}
