// The circle's board: limits, links, and the sort keys behind its threads and replies. Shared by the
// community service and the screens, so both agree on what's allowed.

import type { Thread, ThreadComment } from "./types"

// The circle's own account, which brings reminders and news and stands for the circle, and the circle
// itself: one per deployment, made the first time the server starts (lib/community/forum-setup.ts).
export const HOUSE_USER_ID = "usr_ascrivia"
export const CIRCLE_ID = "grp_circle"
// The circle's links live under /groups/circle/…: its threads, sprints and pages. The name can change;
// the links never do.
export const CIRCLE_SLUG = "circle"

export const THREAD_PAGE_SIZE = 25
// A thread shows at most this many replies. Busy threads past it say so.
export const THREAD_COMMENT_LIMIT = 500
export const MAX_PINNED_THREADS = 3

export const THREAD_TITLE_MIN = 3
export const THREAD_TITLE_MAX = 160
export const THREAD_BODY_MAX = 10_000
export const THREAD_COMMENT_MAX = 5_000
export const MODERATION_REASON_MAX = 300

// How much one writer can post in a short time, so a stuck key or a script can't bury the board.
export const POSTING_PACE = { threadsPer10Min: 5, threadsPerDay: 40, repliesPer5Min: 20 } as const

// Replies indent this deep at most; deeper replies still nest, just without more indent.
export const MAX_VISIBLE_DEPTH = 6

// A thread's replies come a page of top-level replies at a time, each with everything under it, up to
// this many replies in all. A branch past that says so and opens on its own.
export const COMMENT_ROOT_PAGE = 30
export const COMMENT_PAGE_LIMIT = 400

export const MAX_GROUP_PAGES = 20
export const GROUP_PAGE_TITLE_MAX = 80
export const GROUP_PAGE_BODY_MAX = 20_000
export const GROUP_PAGE_HISTORY = 30

// An invite link lasts one of these many days, and lets in up to this many people.
export const INVITE_DAYS = [1, 7, 30] as const
export const INVITE_USES = [1, 5, 15] as const
// Invite codes gate making an account, so they're long enough that nobody guesses one.
export const INVITE_CODE_LENGTH = 24

// An excerpt attached to a thread holds at most this many words.
export const EXCERPT_WORD_MAX = 6_000
export const QUOTE_MAX = 400
export const EVENT_TITLE_MAX = 80
export const EVENT_DESCRIPTION_MAX = 600
export const EVENT_MINUTES = [15, 20, 25, 30, 45, 60, 90] as const
// Sprints can be planned this far ahead.
export const EVENT_MAX_DAYS_AHEAD = 120
// How early writers going to a sprint hear it's starting, and for how long after it starts they still do.
export const EVENT_REMIND_BEFORE_MINUTES = 15

/* ---------- links ----------------------------------------------------- */

export const slugify = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/g, "")

export const CIRCLE_HREF = "/community"
export const threadHref = (threadId: string) => `/groups/${CIRCLE_SLUG}/t/${threadId}`
export const commentAnchor = (commentId: string) => `c-${commentId}`
// A link to one reply, which opens its branch even when it isn't on the thread's first page.
export const commentHref = (threadId: string, commentId: string) => `${threadHref(threadId)}?c=${commentId}#${commentAnchor(commentId)}`
export const inviteHref = (code: string) => `/join/${code}`
export const groupPageHref = (pageSlug?: string) => `/groups/${CIRCLE_SLUG}/pages${pageSlug ? `/${pageSlug}` : ""}`
export const eventHref = (eventId: string) => `/groups/${CIRCLE_SLUG}/e/${eventId}`

// Page link names: lowercase words and dashes.
export const pageSlugOf = (title: string) => slugify(title).slice(0, 40).replace(/-+$/g, "") || "page"

/* ---------- sort keys --------------------------------------------------
   The database sorts strings by character, so a key is the time a thread or reply was made with its
   id appended to break ties. Paging asks for keys past the last one seen. */

export const newKey = (createdAt: string, id: string) => `${createdAt}${id}`

export const threadSearchText = (title: string, body: string) => `${title} ${body}`.toLowerCase().replace(/\s+/g, " ").slice(0, 2000)

/* ---------- reading records with fields missing ------------------------ */

type StoredThread = Partial<Thread> & Pick<Thread, "id" | "authorId" | "title" | "createdAt">

export const normalizeThread = (raw: StoredThread): Thread => {
  const body = typeof raw.body === "string" ? raw.body : ""
  return {
    ...raw,
    body,
    commentCount: typeof raw.commentCount === "number" ? raw.commentCount : 0,
    newKey: raw.newKey ?? newKey(raw.createdAt, raw.id),
    searchText: raw.searchText ?? threadSearchText(raw.title, body),
    state: raw.state ?? "visible",
    removal: raw.removal ?? null,
    pinned: raw.pinned === true,
    locked: raw.locked === true,
    excerpt: raw.excerpt ?? null,
    editedAt: raw.editedAt ?? null,
    lastActivityAt: raw.lastActivityAt ?? raw.createdAt,
    revision: typeof raw.revision === "number" ? raw.revision : 1,
  } as Thread
}

type StoredComment = Partial<ThreadComment> & Pick<ThreadComment, "id" | "threadId" | "authorId" | "createdAt">

export const normalizeComment = (raw: StoredComment): ThreadComment =>
  ({
    ...raw,
    parentId: raw.parentId ?? null,
    rootId: raw.rootId ?? (raw.parentId ? raw.parentId : raw.id),
    body: typeof raw.body === "string" ? raw.body : "",
    quote: raw.quote ?? null,
    replyCount: typeof raw.replyCount === "number" ? raw.replyCount : 0,
    newKey: raw.newKey ?? newKey(raw.createdAt, raw.id),
    depth: typeof raw.depth === "number" ? raw.depth : 0,
    state: raw.state ?? "visible",
    removal: raw.removal ?? null,
    editedAt: raw.editedAt ?? null,
    revision: typeof raw.revision === "number" ? raw.revision : 1,
  }) as ThreadComment
