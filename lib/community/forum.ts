// The circle and its board: who's in it, its name, invite links, and threads with their replies. Part
// of the community service (local-api.ts), which runs on the circle's server. Every list is read a page
// at a time through CloudDb.query, never as a whole collection. Who may do what is set out in
// lib/community/forum-kernel.ts.

import { createId, QUERY_LIMIT, type CloudWhere } from "../cloud/local-db"
import { loadProject } from "../cloud/project-storage"
import type { ProjectRecord } from "../cloud/projects"
import { htmlToPlainText } from "../snapshot-utils"
import type { CircleMemberView, CommentSort, CommentView, CommunityApi, CurrentlyWriting, InviteView, ThreadDetail } from "./api"
import {
  COMMENT_PAGE_LIMIT,
  COMMENT_ROOT_PAGE,
  commentHref,
  EXCERPT_WORD_MAX,
  INVITE_CODE_LENGTH,
  INVITE_DAYS,
  INVITE_USES,
  inviteHref,
  MAX_PINNED_THREADS,
  MODERATION_REASON_MAX,
  newKey,
  normalizeComment,
  normalizeThread,
  POSTING_PACE,
  QUOTE_MAX,
  THREAD_BODY_MAX,
  THREAD_COMMENT_LIMIT,
  THREAD_COMMENT_MAX,
  THREAD_PAGE_SIZE,
  THREAD_TITLE_MAX,
  THREAD_TITLE_MIN,
  threadHref,
  threadSearchText,
} from "./groups"
import { activeSuspension, DAY, excerptOf, HOUR, isString, isoIn, markId, MINUTE, now, quoted, type ForumKernel, type Viewer } from "./forum-kernel"
import { circleOwnerName, inviteProblem, renameCircle } from "./forum-setup"
import { extractMentions } from "./rich-text"
import { cleanCircleName } from "./site"
import { listShareableChapters, buildShareBook } from "./share-book"
import { cleanUserText, escapeHtml } from "./text"
import type { GroupInvite, SiteRoleRecord, Thread, ThreadComment, ThreadExcerpt, ThreadMark, User } from "./types"
import { toUserCard } from "./user-card"

export type ForumApi = Pick<
  CommunityApi,
  | "getCircle"
  | "listCircleMembers"
  | "setCircleName"
  | "createInvite"
  | "listInvites"
  | "revokeInvite"
  | "getInvite"
  | "listThreads"
  | "listPinnedThreads"
  | "getThread"
  | "listComments"
  | "getCommentBranch"
  | "getThreadActivity"
  | "markThreadRead"
  | "followThread"
  | "suggestMentions"
  | "createThread"
  | "editThread"
  | "deleteThread"
  | "createComment"
  | "editComment"
  | "deleteComment"
  | "moderateThread"
  | "moderateComment"
  | "getMyAccess"
>

// What the community service already knows about writers, lent to this one.
export interface ForumHelpers {
  // Everyone in the circle: every account but the circle's own and those being deleted.
  circleMembers(): Promise<User[]>
  currentlyWritingFor(user: User): Promise<CurrentlyWriting | null>
}

// A project saved this recently counts as being written right now.
export const WRITING_NOW_MINUTES = 15

const COMMENT_SORTS = new Set<CommentSort>(["old", "new"])

// A title is one line.
const cleanTitle = (value: unknown) => cleanUserText(value, THREAD_TITLE_MAX * 2).replace(/\s+/g, " ").slice(0, THREAD_TITLE_MAX).trim()

const inviteCode = () => {
  let code = ""
  while (code.length < INVITE_CODE_LENGTH) code += crypto.randomUUID().replace(/-/g, "")
  return code.slice(0, INVITE_CODE_LENGTH)
}

export function createForumService(kernel: ForumKernel, helpers: ForumHelpers): ForumApi {
  const {
    db,
    notify,
    notifyMany,
    invalid,
    forbidden,
    notFound,
    loadSettings,
    loadCircle,
    loadViewer,
    requireSignedIn,
    requireParticipant,
    requireSite,
    looksAfter,
    assertPace,
    patch,
    patchThread,
    patchComment,
    getThreadRecord,
    requireThread,
    requireComment,
    byIds,
    cardsFor,
    cardIn,
    threadView,
    commentView,
    toThreadViews,
  } = kernel

  // Everything here is for the circle's members; someone signed out sees nothing.
  const requireMember = async (): Promise<Viewer & { id: string }> => {
    const viewer = await loadViewer()
    if (!viewer.id || !viewer.user) throw notFound("That couldn't be found.")
    return viewer as Viewer & { id: string }
  }

  /* ---------- projects behind excerpts ---------------------------------------- */

  const ownedProject = async (projectId: unknown, userId: string): Promise<ProjectRecord> => {
    const record = isString(projectId) ? await loadProject(db, projectId) : null
    if (!record || record.deletedAt) throw notFound("That project could not be found.")
    if (record.ownerId !== userId) throw forbidden("That project belongs to another account.")
    return record
  }

  // Chosen chapters, notes and research left out, as they'd read in the reader.
  const excerptFrom = (record: ProjectRecord, chapterIds: unknown): ThreadExcerpt => {
    if (!Array.isArray(chapterIds) || chapterIds.length === 0) throw invalid("Choose at least one chapter to attach.")
    const available = new Set(listShareableChapters(record.project).map((chapter) => chapter.id))
    const ids = chapterIds.filter((id): id is string => typeof id === "string" && available.has(id)).slice(0, 50)
    if (ids.length === 0) throw invalid("Those chapters aren't in the project anymore.")
    const chapters = buildShareBook(record.project, ids).chapters.filter((chapter) => chapter.kind === "chapter")
    const wordCount = chapters.reduce((total, chapter) => total + chapter.wordCount, 0)
    if (wordCount === 0) throw invalid("Those chapters don't have any words yet.")
    if (wordCount > EXCERPT_WORD_MAX) throw invalid(`An excerpt holds up to ${EXCERPT_WORD_MAX.toLocaleString("en-US")} words. Choose fewer chapters.`)
    return {
      projectTitle: cleanUserText(record.project.metadata.name, 120) || "Untitled",
      title: chapters.map((chapter) => chapter.title).join(", ").slice(0, 160),
      html: chapters.map((chapter) => `<h2 class="reader-scene-title">${escapeHtml(chapter.title)}</h2>${chapter.html}`).join(""),
      wordCount,
    }
  }

  const excerptText = (thread: Thread) => (thread.excerpt ? htmlToPlainText(thread.excerpt.html).replace(/\s+/g, " ") : "")

  /* ---------- following and reading -------------------------------------------- */

  const setMark = async (thread: Thread, userId: string, change: (mark: ThreadMark) => ThreadMark) => {
    const id = markId(thread.id, userId)
    const existing = await db.get<ThreadMark>("threadMarks", id)
    const base: ThreadMark = existing ?? { id, threadId: thread.id, userId, following: false, lastReadAt: null, lastReadCount: 0, updatedAt: now() }
    const next = { ...change(base), updatedAt: now() }
    await db.put("threadMarks", next)
    return next
  }

  /* ---------- telling people ------------------------------------------------ */

  // Writers newly mentioned in `text` (not already in `previous`). Returns who was told.
  const notifyMentions = async (text: string, previous: string | null, thread: Thread, actorId: string, link: string): Promise<Set<string>> => {
    const before = new Set(previous ? extractMentions(previous) : [])
    const handles = extractMentions(text).filter((handle) => !before.has(handle))
    const told = new Set<string>()
    if (handles.length === 0) return told
    const users = await db.query<User>("users", { where: { handle: { in: handles } }, limit: handles.length })
    for (const user of users) {
      if (user.id === actorId || user.house || user.deletionScheduledFor) continue
      await notify(user.id, "mention", actorId, thread.id, `mentioned you in ${quoted(thread.title)}`, link)
      told.add(user.id)
    }
    return told
  }

  const recountComments = async (threadId: string, activityAt?: string) => {
    await patchThread(threadId, async (thread) => ({
      ...thread,
      commentCount: await db.count("threadComments", { threadId, state: "visible" }),
      lastActivityAt: activityAt && activityAt > thread.lastActivityAt ? activityAt : thread.lastActivityAt,
    }))
  }

  const recountRootReplies = async (rootId: string) => {
    await patchComment(rootId, async (comment) => ({ ...comment, replyCount: Math.max(0, (await db.count("threadComments", { rootId })) - 1) }))
  }

  // A reply everyone can now see: counts, the people it answers, mentions, and followers.
  const announceComment = async (comment: ThreadComment, thread: Thread) => {
    await recountComments(thread.id, comment.createdAt)
    const link = commentHref(thread.id, comment.id)
    const told = new Set<string>([comment.authorId])
    if (comment.parentId) {
      const parent = await db.get<ThreadComment>("threadComments", comment.parentId)
      if (parent && parent.state === "visible" && !told.has(parent.authorId)) {
        await notify(parent.authorId, "comment-reply", comment.authorId, thread.id, `replied to you in ${quoted(thread.title)}`, link)
        told.add(parent.authorId)
      }
    }
    if (!told.has(thread.authorId) && thread.state === "visible") {
      await notify(thread.authorId, "thread-reply", comment.authorId, thread.id, `replied to your thread ${quoted(thread.title)}`, link)
      told.add(thread.authorId)
    }
    for (const id of await notifyMentions(comment.body, null, thread, comment.authorId, link)) told.add(id)
    const followers = await db.query<ThreadMark>("threadMarks", { where: { threadId: thread.id, following: true }, limit: 500 })
    await notifyMany(
      followers.map((mark) => mark.userId).filter((userId) => !told.has(userId)),
      "followed-reply",
      comment.authorId,
      thread.id,
      `replied in ${quoted(thread.title)}, which you follow`,
      link,
    )
  }

  /* ---------- replies as the viewer sees them -------------------------------- */

  const toCommentViews = async (comments: ThreadComment[], thread: Thread, viewer: Viewer, lastReadAt: string | null, truncated = new Set<string>()) => {
    const cards = await cardsFor([thread.authorId, ...comments.map((comment) => comment.authorId)])
    return comments.map((comment) => ({ ...commentView(comment, cards, viewer, lastReadAt), moreBelow: truncated.has(comment.id) }))
  }

  // Everything under some top-level replies, oldest first.
  const loadBranches = async (threadId: string, rootIds: string[], limit: number) => {
    if (rootIds.length === 0) return { comments: [] as ThreadComment[], full: false }
    const rows = await db.query<ThreadComment>("threadComments", {
      where: { threadId, rootId: { in: rootIds } },
      orderBy: { field: "createdAt", direction: "asc" },
      limit: Math.min(QUERY_LIMIT, limit),
    })
    return { comments: rows.map(normalizeComment), full: rows.length >= Math.min(QUERY_LIMIT, limit) }
  }

  // A page of top-level replies with what's under them, as many as fit within COMMENT_PAGE_LIMIT.
  const commentPage = async (thread: Thread, sort: CommentSort, cursor: string | null) => {
    const where: CloudWhere = { threadId: thread.id, parentId: null }
    if (cursor) where.newKey = sort === "old" ? { gt: cursor } : { lt: cursor }
    const rows = (
      await db.query<ThreadComment>("threadComments", { where, orderBy: { field: "newKey", direction: sort === "old" ? "asc" : "desc" }, limit: COMMENT_ROOT_PAGE + 1 })
    ).map(normalizeComment)
    const candidates = rows.slice(0, COMMENT_ROOT_PAGE)
    const chosen: ThreadComment[] = []
    let budget = COMMENT_PAGE_LIMIT
    for (const root of candidates) {
      const size = 1 + root.replyCount
      if (chosen.length > 0 && size > budget) break
      chosen.push(root)
      budget -= size
    }
    const withReplies = chosen.filter((root) => root.replyCount > 0).map((root) => root.id)
    const branches = await loadBranches(thread.id, withReplies, COMMENT_PAGE_LIMIT + withReplies.length)
    const loaded = new Map<string, number>()
    for (const comment of branches.comments) if (comment.id !== comment.rootId) loaded.set(comment.rootId, (loaded.get(comment.rootId) ?? 0) + 1)
    const truncated = new Set(branches.full ? chosen.filter((root) => (loaded.get(root.id) ?? 0) < root.replyCount).map((root) => root.id) : [])
    const byId = new Map<string, ThreadComment>()
    for (const comment of [...chosen, ...branches.comments]) byId.set(comment.id, comment)
    const last = chosen[chosen.length - 1]
    const next = last && (chosen.length < candidates.length || rows.length > COMMENT_ROOT_PAGE) ? last.newKey : null
    return { comments: Array.from(byId.values()), truncated, next }
  }

  const branchOf = async (comment: ThreadComment) => {
    const root = comment.rootId === comment.id ? comment : normalizeComment((await db.get<ThreadComment>("threadComments", comment.rootId)) ?? comment)
    const branches = await loadBranches(comment.threadId, [root.id], THREAD_COMMENT_LIMIT * 2)
    const byId = new Map<string, ThreadComment>([[root.id, root]])
    for (const entry of branches.comments) byId.set(entry.id, entry)
    return Array.from(byId.values())
  }

  /* ---------- invites ---------------------------------------------------- */

  const inviteViews = async (invites: GroupInvite[]): Promise<InviteView[]> => {
    const cards = await cardsFor(invites.map((invite) => invite.createdBy))
    return invites.map((invite) => ({
      invite,
      createdBy: cardIn(cards, invite.createdBy),
      link: inviteHref(invite.id),
      active: !inviteProblem(invite),
    }))
  }

  // Writing to someone whose thread or reply the owner or a co-owner took down, with why.
  const tellRemoved = (userId: string, actorId: string, targetId: string, label: string, reason: string, link: string) =>
    notify(userId, "content-removed", actorId, targetId, `${label}${reason ? `: ${reason}` : ""}`, link)

  return {
    /* ---------- the circle ---------------------------------------------------- */

    async getCircle() {
      const viewer = await requireMember()
      const [circle, members] = await Promise.all([loadCircle(), helpers.circleMembers()])
      return { circle, memberCount: members.length, canModerate: looksAfter(viewer) }
    },

    async listCircleMembers() {
      const viewer = await requireMember()
      const members = (await helpers.circleMembers()).filter((user) => user.id !== viewer.id && !viewer.blocked.has(user.id))
      const roles = await byIds<SiteRoleRecord>("siteRoles", members.map((user) => user.id))
      const roleOf = new Map(roles.map((record) => [record.userId, record.role]))
      const recent = Date.now() - WRITING_NOW_MINUTES * MINUTE
      const views: CircleMemberView[] = []
      for (const user of members) {
        const currentlyWriting = await helpers.currentlyWritingFor(user)
        views.push({
          user: toUserCard(user),
          role: kernel.isServerOwner(user.id) ? "owner" : (roleOf.get(user.id) ?? null),
          joinedAt: user.createdAt,
          currentlyWriting,
          writingNow: Boolean(currentlyWriting && Date.parse(currentlyWriting.updatedAt) >= recent),
        })
      }
      return views.sort((left, right) => Number(right.writingNow) - Number(left.writingNow) || left.user.displayName.localeCompare(right.user.displayName))
    },

    async setCircleName(name) {
      const viewer = await requireSite("manage", "Only the circle's owner and co-owners can rename it.")
      const cleaned = cleanCircleName(name)
      if (!cleaned) throw invalid("Give the circle a name of at least two letters.")
      await renameCircle(db, cleaned, viewer.id)
      return loadSettings()
    },

    async createInvite(input) {
      const viewer = await requireSite("manage", "Only the circle's owner and co-owners invite people.")
      if (activeSuspension(viewer.user)) throw forbidden("Your account is suspended.")
      await assertPace("groupInvites", "createdBy", viewer.id, HOUR, 30, "That's a lot of invites in an hour. Try again a little later.")
      const days = (INVITE_DAYS as readonly number[]).includes(Number(input?.days)) ? Number(input.days) : 7
      const maxUses = (INVITE_USES as readonly number[]).includes(Number(input?.maxUses)) ? Number(input.maxUses) : 1
      const invite: GroupInvite = {
        id: inviteCode(),
        createdBy: viewer.id,
        createdAt: now(),
        expiresAt: isoIn(days * DAY),
        maxUses,
        uses: 0,
        revokedAt: null,
        revision: 1,
      }
      await db.put("groupInvites", invite)
      return (await inviteViews([invite]))[0]
    },

    async listInvites() {
      await requireSite("manage", "Only the circle's owner and co-owners see its invites.")
      const invites = await db.query<GroupInvite>("groupInvites", { where: {}, orderBy: { field: "createdAt", direction: "desc" }, limit: 100 })
      return inviteViews(invites)
    },

    async revokeInvite(code) {
      await requireSite("manage", "Only the circle's owner and co-owners take invites back.")
      const invite = isString(code) ? await db.get<GroupInvite>("groupInvites", code) : null
      if (!invite) throw notFound("That invite could not be found.")
      if (invite.revokedAt) return
      await patch<GroupInvite>("groupInvites", invite.id, (current) => ({ ...current, revokedAt: now() }))
    },

    // Open to someone signed out: the link is all they have before they make an account.
    async getInvite(code) {
      const viewer = await loadViewer()
      const invite = isString(code) ? await db.get<GroupInvite>("groupInvites", code) : null
      if (!invite) return null
      const [circle, members, cards, ownerName] = await Promise.all([loadCircle(), helpers.circleMembers(), cardsFor([invite.createdBy]), circleOwnerName(db)])
      return {
        code: invite.id,
        circle: { name: circle.name, description: circle.description, coverColor: circle.coverColor, memberCount: members.length },
        invitedBy: cardIn(cards, invite.createdBy),
        ownerName,
        problem: inviteProblem(invite),
        member: Boolean(viewer.user),
      }
    },

    /* ---------- threads ---------------------------------------------------- */

    async listThreads(options) {
      const viewer = await requireMember()
      const where: CloudWhere = { state: "visible" }
      const search = typeof options?.search === "string" ? options.search.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80) : ""
      if (search) where.searchText = { search }
      if (isString(options?.cursor)) where.newKey = { lt: options.cursor }
      const rows = await db.query<Thread>("threads", { where, orderBy: { field: "newKey", direction: "desc" }, limit: THREAD_PAGE_SIZE + 1 })
      const page = rows.slice(0, THREAD_PAGE_SIZE).map(normalizeThread)
      const last = page[page.length - 1]
      return { items: await toThreadViews(page, viewer), next: rows.length > THREAD_PAGE_SIZE && last ? last.newKey : null }
    },

    async listPinnedThreads() {
      const viewer = await requireMember()
      const pinned = await db.query<Thread>("threads", { where: { pinned: true, state: "visible" }, orderBy: { field: "newKey", direction: "desc" }, limit: MAX_PINNED_THREADS })
      return toThreadViews(pinned, viewer)
    },

    async getThread(threadId, options) {
      const viewer = await loadViewer()
      if (!viewer.user) return null
      const thread = await getThreadRecord(threadId)
      if (!thread) return null
      if (thread.state !== "deleted" && viewer.blocked.has(thread.authorId)) return null
      const sort: CommentSort = COMMENT_SORTS.has(options?.sort as CommentSort) ? (options?.sort as CommentSort) : "old"
      const [page, mark] = await Promise.all([
        commentPage(thread, sort, null),
        viewer.id ? db.get<ThreadMark>("threadMarks", markId(thread.id, viewer.id)) : Promise.resolve(null),
      ])
      let comments = page.comments
      if (isString(options?.focus) && !comments.some((comment) => comment.id === options?.focus)) {
        const focus = await db.get<ThreadComment>("threadComments", options.focus)
        if (focus && focus.threadId === thread.id) {
          const branch = await branchOf(normalizeComment(focus))
          const have = new Set(comments.map((comment) => comment.id))
          comments = [...comments, ...branch.filter((comment) => !have.has(comment.id))]
        }
      }
      const lastReadAt = mark?.lastReadAt ?? null
      const view = threadView(thread, await cardsFor([thread.authorId]), viewer, mark)
      const suspension = activeSuspension(viewer.user)
      const replyBlocker =
        thread.state === "removed"
          ? "This thread was taken down, so it isn't taking replies."
          : thread.state === "deleted"
            ? "This thread was deleted."
            : thread.locked && !looksAfter(viewer)
              ? "This thread is locked, so it isn't taking new replies."
              : suspension
                ? "Your account is suspended."
                : null
      const detail: ThreadDetail = {
        ...view,
        comments: await toCommentViews(comments, thread, viewer, lastReadAt, page.truncated),
        nextComments: page.next,
        lastReadAt,
        canReply: !replyBlocker,
        replyBlocker,
      }
      return detail
    },

    async listComments(threadId, options) {
      const viewer = await requireMember()
      const thread = await requireThread(threadId)
      const sort: CommentSort = COMMENT_SORTS.has(options?.sort as CommentSort) ? (options.sort as CommentSort) : "old"
      if (!isString(options?.cursor)) return { items: [], next: null }
      const page = await commentPage(thread, sort, options.cursor)
      const mark = await db.get<ThreadMark>("threadMarks", markId(thread.id, viewer.id))
      return { items: await toCommentViews(page.comments, thread, viewer, mark?.lastReadAt ?? null, page.truncated), next: page.next }
    },

    async getCommentBranch(commentId) {
      const viewer = await requireMember()
      const comment = await requireComment(commentId)
      const thread = await requireThread(comment.threadId)
      const mark = await db.get<ThreadMark>("threadMarks", markId(thread.id, viewer.id))
      return toCommentViews(await branchOf(comment), thread, viewer, mark?.lastReadAt ?? null)
    },

    async getThreadActivity(threadId) {
      const viewer = await loadViewer()
      if (!viewer.user) return null
      const thread = await getThreadRecord(threadId)
      if (!thread) return null
      return { commentCount: thread.commentCount, lastActivityAt: thread.lastActivityAt }
    },

    async markThreadRead(threadId) {
      const viewer = await loadViewer()
      if (!viewer.id || !viewer.user) return
      const thread = await getThreadRecord(threadId)
      if (!thread) return
      const at = now()
      await setMark(thread, viewer.id, (mark) => ({ ...mark, lastReadAt: at, lastReadCount: thread.commentCount }))
    },

    async followThread(threadId, follow) {
      const viewer = await requireSignedIn()
      const thread = await requireThread(threadId)
      const mark = await setMark(thread, viewer.id, (current) => ({ ...current, following: follow === true }))
      return mark.following
    },

    async suggestMentions(prefix) {
      const viewer = await requireSignedIn()
      const start = typeof prefix === "string" ? prefix.trim().replace(/^@/, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20) : ""
      const where: CloudWhere = start ? { handle: { gte: start, lt: `${start}￿` } } : {}
      const users = await db.query<User>("users", { where, orderBy: { field: "handle" }, limit: 20 })
      return users
        .filter((user) => !user.house && !user.deletionScheduledFor && user.id !== viewer.id && !viewer.blocked.has(user.id))
        .slice(0, 8)
        .map(toUserCard)
    },

    async createThread(input) {
      const viewer = await requireParticipant()
      const title = cleanTitle(input?.title)
      if (title.length < THREAD_TITLE_MIN) throw invalid(`Give the thread a title of at least ${THREAD_TITLE_MIN} characters.`)
      const body = cleanUserText(input.body, THREAD_BODY_MAX)
      await assertPace(
        "threads",
        "authorId",
        viewer.id,
        10 * MINUTE,
        POSTING_PACE.threadsPer10Min,
        "You've started several threads in the last few minutes. Give them a little time, then start another.",
      )
      await assertPace("threads", "authorId", viewer.id, DAY, POSTING_PACE.threadsPerDay, "That's a lot of threads for one day. Try again tomorrow.")
      const excerpt = input.excerpt?.chapterIds?.length ? excerptFrom(await ownedProject(input.excerpt.projectId, viewer.id), input.excerpt.chapterIds) : null
      const id = createId("thr")
      const at = now()
      const thread: Thread = normalizeThread({
        id,
        authorId: viewer.id,
        title,
        body,
        commentCount: 0,
        newKey: newKey(at, id),
        searchText: threadSearchText(title, `${body} ${excerpt?.projectTitle ?? ""}`),
        state: "visible",
        excerpt,
        lastActivityAt: at,
        createdAt: at,
        revision: 1,
      })
      await db.put("threads", thread)
      // Its writer follows it, so they hear the replies.
      await setMark(thread, viewer.id, (mark) => ({ ...mark, following: true, lastReadAt: at, lastReadCount: 0 }))
      await notifyMentions(`${thread.title}\n${thread.body}`, null, thread, thread.authorId, threadHref(thread.id))
      return thread
    },

    async editThread(threadId, changes) {
      const viewer = await requireParticipant()
      const thread = await requireThread(threadId)
      if (thread.authorId !== viewer.id) throw forbidden("Only the writer can edit a thread.")
      if (thread.state !== "visible") throw invalid("This thread can't be changed now.")
      const body = cleanUserText(changes?.body, THREAD_BODY_MAX)
      const written = await patchThread(thread.id, (current) => ({
        ...current,
        body,
        editedAt: now(),
        searchText: threadSearchText(current.title, `${body} ${current.excerpt?.projectTitle ?? ""}`),
      }))
      await notifyMentions(written.body, thread.body, written, thread.authorId, threadHref(thread.id))
      return written
    },

    async deleteThread(threadId) {
      const viewer = await requireSignedIn()
      const thread = await requireThread(threadId)
      if (thread.authorId !== viewer.id) throw forbidden("Only the writer can delete a thread.")
      if (thread.state === "deleted") return
      await patchThread(thread.id, (current) => ({ ...current, state: "deleted", body: "", excerpt: null, pinned: false }))
    },

    async createComment(threadId, input) {
      const viewer = await requireParticipant()
      const thread = await requireThread(threadId)
      if (viewer.blocked.has(thread.authorId)) throw notFound("That thread could not be found.")
      if (thread.state !== "visible") throw invalid("This thread isn't taking replies.")
      if (thread.locked && !looksAfter(viewer)) throw forbidden("This thread is locked.")
      const body = cleanUserText(input?.body, THREAD_COMMENT_MAX)
      if (!body) throw invalid("Write a reply first.")
      let parent: ThreadComment | null = null
      if (input.parentId) {
        parent = isString(input.parentId) ? normalizeComment((await db.get<ThreadComment>("threadComments", input.parentId)) ?? ({} as ThreadComment)) : null
        if (!parent?.id || parent.threadId !== thread.id || viewer.blocked.has(parent.authorId)) throw notFound("That reply could not be found.")
        if (parent.state !== "visible") throw invalid("That reply is gone, so it can't be answered.")
      }
      let quote: string | null = null
      if (typeof input.quote === "string" && input.quote.trim()) {
        if (!thread.excerpt) throw invalid("This thread has no pages to quote.")
        quote = cleanUserText(input.quote, QUOTE_MAX * 2).replace(/\s+/g, " ").slice(0, QUOTE_MAX).trim()
        if (!excerptText(thread).includes(quote)) throw invalid("Quote words from the pages in this thread.")
      }
      await assertPace(
        "threadComments",
        "authorId",
        viewer.id,
        5 * MINUTE,
        POSTING_PACE.repliesPer5Min,
        "You've replied a lot in the last few minutes. Take a breather and try again shortly.",
      )
      const at = now()
      const id = createId("cmt")
      const comment: ThreadComment = {
        id,
        threadId: thread.id,
        parentId: parent?.id ?? null,
        rootId: parent ? parent.rootId : id,
        authorId: viewer.id,
        body,
        quote,
        replyCount: 0,
        newKey: newKey(at, id),
        depth: parent ? parent.depth + 1 : 0,
        state: "visible",
        removal: null,
        editedAt: null,
        createdAt: at,
        revision: 1,
      }
      await db.put("threadComments", comment)
      if (parent) await recountRootReplies(parent.rootId)
      await announceComment(comment, thread)
      return comment
    },

    async editComment(commentId, body) {
      const viewer = await requireParticipant()
      const comment = await requireComment(commentId)
      if (comment.authorId !== viewer.id) throw forbidden("Only the writer can edit a reply.")
      if (comment.state !== "visible") throw invalid("This reply can't be changed now.")
      const text = cleanUserText(body, THREAD_COMMENT_MAX)
      if (!text) throw invalid("A reply can't be empty. Delete it instead.")
      const thread = await requireThread(comment.threadId)
      const written = await patchComment(comment.id, (current) => ({ ...current, body: text, editedAt: now() }))
      await notifyMentions(text, comment.body, thread, comment.authorId, commentHref(thread.id, comment.id))
      return written
    },

    async deleteComment(commentId) {
      const viewer = await requireSignedIn()
      const comment = await requireComment(commentId)
      if (comment.authorId !== viewer.id) throw forbidden("Only the writer can delete a reply.")
      if (comment.state === "deleted") return
      await patchComment(comment.id, (current) => ({ ...current, state: "deleted", body: "", quote: null }))
      await recountComments(comment.threadId)
    },

    async moderateThread(threadId, action, reason) {
      const viewer = await requireSite("manage", "Only the circle's owner and co-owners can do that.")
      const thread = await requireThread(threadId)
      const why = cleanUserText(reason, MODERATION_REASON_MAX)
      switch (action) {
        case "remove":
          if (thread.state !== "visible") return
          await patchThread(thread.id, (current) => ({ ...current, state: "removed", pinned: false, removal: { by: viewer.id, reason: why, at: now() } }))
          await tellRemoved(thread.authorId, viewer.id, thread.id, `took down your thread ${quoted(thread.title)}`, why, threadHref(thread.id))
          return
        case "restore":
          if (thread.state !== "removed") return
          await patchThread(thread.id, (current) => ({ ...current, state: "visible", removal: null }))
          return
        case "lock":
        case "unlock":
          if (thread.locked === (action === "lock")) return
          await patchThread(thread.id, (current) => ({ ...current, locked: action === "lock" }))
          return
        case "pin":
        case "unpin": {
          if (thread.pinned === (action === "pin")) return
          if (action === "pin") {
            if (thread.state !== "visible") throw invalid("Only threads on the board can be pinned.")
            const pinned = await db.count("threads", { pinned: true, state: "visible" })
            if (pinned >= MAX_PINNED_THREADS) throw invalid(`The board holds up to ${MAX_PINNED_THREADS} pinned threads. Unpin one first.`)
          }
          await patchThread(thread.id, (current) => ({ ...current, pinned: action === "pin" }))
          return
        }
        default:
          throw invalid("Choose what to do with the thread.")
      }
    },

    async moderateComment(commentId, action, reason) {
      const viewer = await requireSite("manage", "Only the circle's owner and co-owners can do that.")
      const comment = await requireComment(commentId)
      const why = cleanUserText(reason, MODERATION_REASON_MAX)
      if (action === "remove") {
        if (comment.state !== "visible") return
        await patchComment(comment.id, (current) => ({ ...current, state: "removed", removal: { by: viewer.id, reason: why, at: now() } }))
        await tellRemoved(comment.authorId, viewer.id, comment.threadId, `took down your reply “${excerptOf(comment.body, 60)}”`, why, commentHref(comment.threadId, comment.id))
      } else if (action === "restore") {
        if (comment.state !== "removed") return
        await patchComment(comment.id, (current) => ({ ...current, state: "visible", removal: null }))
      } else {
        throw invalid("Choose what to do with the reply.")
      }
      await recountComments(comment.threadId)
    },

    async getMyAccess() {
      const viewer = await loadViewer()
      return { admin: looksAfter(viewer), role: viewer.role }
    },
  }
}
