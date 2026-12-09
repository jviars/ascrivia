import type { CloudRecord } from "../cloud/local-db"
import type { ReaderChapter } from "../reader-book"
import type { WritingRecordSummary } from "../writing-record"

export type ProfileBlockType =
  | "about"
  | "currently-writing"
  | "badge-shelf"
  | "published"
  | "favorite-books"
  | "moodboard"
  | "stats"
  | "favorite-line"

export type ProfileThemeId = "parchment" | "midnight" | "forest" | "rose" | "ink" | "harbor"
// A profile look from a Stationer pack, named by its source (lib/appearance/stationer.ts).
export type PackProfileId = `ascrivia.${string}`
export type ProfileFontId = "serif" | "sans" | "script" | "typewriter"

export interface FavoriteBook {
  title: string
  author: string
}

export interface ProfileLink {
  label: string
  url: string
}

export interface ProfileCustomization {
  // One of Ascrivia's plain looks, or a look from a pack the writer owns (checked when it is saved).
  themeId: ProfileThemeId | PackProfileId
  // The avatar frame from a pack's profile look, shown wherever the writer's picture is, and the effect
  // from one, drawn over the banner (theirs or the look's). Either can come from any look the writer
  // has. Missing on older profiles.
  frame?: PackProfileId | null
  effect?: PackProfileId | null
  // Hex color, checked for contrast before it is saved.
  accent: string
  headingFont: ProfileFontId
  // Shown in this order. Each block appears at most once.
  blocks: ProfileBlockType[]
  featuredBadges: string[]
  favoriteBooks: FavoriteBook[]
  favoriteLine: { text: string; source: string }
  moodboard: string[]
  // The project shown in "Currently writing". Only its title, genre, and word counts are shown, never its text.
  currentProjectId: string | null
  currentGenre: string
}

// A writer in the circle. Everyone with an account is a member: accounts are only made by setting the
// circle up or through one of its invites.
export interface User extends CloudRecord {
  handle: string
  displayName: string
  pronouns: string
  bio: string
  genres: string[]
  links: ProfileLink[]
  avatarMediaId: string | null
  bannerMediaId: string | null
  avatarColor: string
  profile: ProfileCustomization
  showStats: boolean
  // Set by the circle's owner or a co-owner. A suspended writer can still write and read, but not post,
  // reply, publish, leave notes, change their profile, add images or start challenges until it lifts.
  suspension?: Suspension | null
  // The writer deleted their account: it's hidden, and goes for good on this day unless they keep it
  // (lib/grace-periods.ts ACCOUNT_DELETION_DAYS).
  deletionScheduledFor?: string | null
  // They asked for their threads and replies to be erased with the account, rather than left up under
  // "[deleted]" (lib/community/removal.ts).
  deletionErasesPosts?: boolean
  // Kept in step with suspension, so the owner can list suspended accounts.
  suspended?: boolean
  // The circle's own account, named after the circle, which brings reminders and news. Nobody signs in as it.
  house?: boolean
  createdAt: string
}

export interface Suspension {
  reason: string
  // null: until the owner or a co-owner lifts it.
  until: string | null
  by: string
  at: string
}

export interface MediaRecord extends CloudRecord {
  ownerId: string
  blob: Blob
  mime: string
  width: number
  height: number
  createdAt: string
}

// How the viewer stands with another writer. Everyone in the circle is a friend, unless one of them
// blocked the other.
export type Relationship = "self" | "friends" | "blocked" | "blocked-by"

export interface Block extends CloudRecord {
  blockerId: string
  blockedId: string
  createdAt: string
}

/* ---------- the circle -------------------------------------------------- */

// The circle itself: its name (kept in step with siteSettings.circleName), what it's about, and its
// color. One record, CIRCLE_ID (lib/community/groups.ts).
export interface Group extends CloudRecord {
  name: string
  // The part of the circle's links after /groups/ (CIRCLE_SLUG). It never changes.
  slug: string
  description: string
  coverColor: string
  // The circle's own account.
  ownerId: string
  house: boolean
  createdAt: string
  updatedAt: string
  revision: number
}

// A link that lets someone make an account in the circle. The id is the code in the link.
export interface GroupInvite extends CloudRecord {
  createdBy: string
  createdAt: string
  expiresAt: string | null
  maxUses: number | null
  uses: number
  revokedAt: string | null
  revision: number
}

// removed: taken down by the owner or a co-owner. deleted: its writer deleted it.
export type ContentState = "visible" | "removed" | "deleted"

export interface Removal {
  by: string
  reason: string
  at: string
}

// Pages from a writer's project, copied into a thread when it's posted so friends can comment on
// lines of it. Notes and research never come along.
export interface ThreadExcerpt {
  projectTitle: string
  // The chapters or scenes it holds, as a line.
  title: string
  html: string
  wordCount: number
}

// A conversation on the circle's board.
export interface Thread extends CloudRecord {
  authorId: string
  title: string
  body: string
  // Visible replies.
  commentCount: number
  // createdAt with the id appended, for paging newest first (lib/community/groups.ts).
  newKey: string
  // Lowercased words of the title and body, for searching the board.
  searchText: string
  state: ContentState
  removal: Removal | null
  pinned: boolean
  locked: boolean
  excerpt: ThreadExcerpt | null
  editedAt: string | null
  lastActivityAt: string
  createdAt: string
  revision: number
}

export interface ThreadComment extends CloudRecord {
  threadId: string
  // The reply this answers, or null for a reply to the thread itself.
  parentId: string | null
  // The top-level reply this one sits under (its own id for a top-level reply), so a page of
  // top-level replies can be read with everything under them.
  rootId: string
  authorId: string
  body: string
  // Words from the thread's excerpt this reply is about.
  quote: string | null
  // On a top-level reply: how many replies sit under it, in any state.
  replyCount: number
  // createdAt with the id appended, for paging top-level replies oldest or newest first.
  newKey: string
  depth: number
  state: ContentState
  removal: Removal | null
  editedAt: string | null
  createdAt: string
  revision: number
}

// One writer's place in one thread: whether they follow it, and how far they'd read.
// The id is `${threadId}:${userId}`.
export interface ThreadMark extends CloudRecord {
  threadId: string
  userId: string
  following: boolean
  lastReadAt: string | null
  lastReadCount: number
  updatedAt: string
}

/* ---------- submissions --------------------------------------------------- */

// Where a manuscript or story went: a literary agent, a magazine, a contest, a press, or anywhere else.
export type SubmissionKind = "agent" | "magazine" | "contest" | "publisher" | "other"

// sent: waiting to hear. requested: they asked for more pages or the full manuscript. shortlisted: held
// for a closer look. offer: representation or publication offered. The rest are answers or endings.
export type SubmissionStatus = "sent" | "requested" | "shortlisted" | "offer" | "accepted" | "declined" | "no-response" | "withdrawn"

export type SubmissionMaterial = "query" | "synopsis" | "sample" | "full" | "story" | "other"

// One query or submission, kept for the writer alone (lib/submissions.ts). Days are the writer's
// own calendar days ("2026-10-11").
export interface Submission extends CloudRecord {
  userId: string
  // The manuscript it's for, when it's one of the writer's projects.
  projectId: string | null
  // What was sent: the book's or the story's title.
  title: string
  kind: SubmissionKind
  // The agent's or editor's name, and the agency, magazine, contest or press.
  recipient: string
  outlet: string
  link: string | null
  materials: SubmissionMaterial[]
  sentOn: string
  // When to follow up if nothing has come back; Lucy brings a reminder then.
  followUpOn: string | null
  status: SubmissionStatus
  statusOn: string
  // The first answer of any kind, for how long replies take.
  respondedOn: string | null
  notes: string
  history: { status: SubmissionStatus; on: string }[]
  // followUpOn while it's still waiting and Lucy hasn't brought its reminder, so finding the ones due is
  // one small query; nudgedFor is the follow-up day she last reminded about.
  nudgeOn: string | null
  nudgedFor: string | null
  createdAt: string
  updatedAt: string
}

/* ---------- sprints together --------------------------------------------- */

// A writing sprint the circle holds together at a set time.
export interface GroupEvent extends CloudRecord {
  hostId: string
  title: string
  description: string
  startsAt: string
  minutes: number
  goingCount: number
  createdAt: string
  cancelledAt: string | null
}

// Going to a sprint, and how it went. The id is `${eventId}:${userId}`.
export interface EventRsvp extends CloudRecord {
  eventId: string
  userId: string
  createdAt: string
  // Words written in the sprint, from the editor's sprint timer.
  words: number | null
  finishedAt: string | null
  // When they were told it's starting.
  remindedAt: string | null
}

/* ---------- the circle's pages ------------------------------------------- */

export interface GroupPageVersion {
  title: string
  body: string
  updatedAt: string
  updatedBy: string
}

// A page of the circle's own: a welcome, how the circle gives notes, a list of resources. The id is
// the page's slug.
export interface GroupPage extends CloudRecord {
  slug: string
  title: string
  body: string
  order: number
  createdAt: string
  updatedAt: string
  updatedBy: string
  revision: number
  // Earlier versions, newest first, a few dozen at most.
  history: GroupPageVersion[]
}

/* ---------- who looks after the circle ------------------------------------ */

// owner: everything, including choosing co-owners. admin (shown as "Co-owner"): looks after the circle
// with the owner: invites, removes posts, books and challenges, suspends, and changes its name and note.
export type SiteRole = "owner" | "admin"

// The id is the writer's id.
export interface SiteRoleRecord extends CloudRecord {
  userId: string
  role: SiteRole
  grantedBy: string | null
  grantedAt: string
}

export interface SiteAnnouncement {
  // Changes whenever the text does, so a dismissed banner comes back for a new announcement.
  id: string
  text: string
  link: string | null
  tone: "info" | "celebrate" | "warning"
  postedAt: string
}

// The circle's settings, kept in the database so the owner changes them without a deploy. One record,
// id "site".
export interface SiteSettings extends CloudRecord {
  announcement: SiteAnnouncement | null
  // What the circle is called, chosen at setup (lib/community/site.ts DEFAULT_CIRCLE_NAME until then).
  circleName: string
  // The owner's plain-text note on how friends can help pay for hosting, shown on Settings → Usage.
  // Missing on settings saved before it existed.
  chipIn?: string | null
  updatedAt: string
  updatedBy: string | null
  revision: number
}

/* ---------- problems --------------------------------------------------------- */

// What writers send from the account menu ("Report a problem"), and the errors the app ran into in
// writers' browsers (lib/support/problems.ts), for the circle's owners.
export type FeedbackInboxKind = "problem" | "error"

// Written only by app/api/feedback (problems) and app/api/problems (errors: one record for every
// sighting of the same error). Read by the owner and co-owners.
export interface Feedback extends CloudRecord {
  kind: FeedbackInboxKind
  message: string
  // The writer, when a sign-in was checked.
  userId: string | null
  // Who sent it. "verified" means the server checked their sign-in; otherwise it's what the browser said.
  account: Record<string, unknown>
  // Where a reply goes, when we know: the account's email.
  replyTo: string | null
  // What the server saw of the request: never the writer's address or whereabouts.
  connection: Record<string, unknown>
  // What the browser gathered quietly (lib/support/report-context.ts).
  details: Record<string, unknown>
  // Whether it reached the owners by email. False when the circle has no email.
  emailed: boolean
  status: "open" | "done"
  doneBy?: string | null
  doneAt?: string | null
  createdAt: string
  // createdAt with the id appended, for paging newest first. For an error, when it was last seen.
  sortKey: string
  // Errors only: how many times it happened, the signed-in writers it happened to, and when it last did.
  count?: number
  writers?: string[]
  lastSeenAt?: string
  revision?: number
}

// Readers read; commenters also leave notes; editors open the project in its writing room like
// co-writers, but every change they make to the text is a suggestion the owner accepts or rejects;
// co-writers write in it.
export type ShareRole = "reader" | "commenter" | "editor" | "co-writer"

export interface ShareGrant {
  userId: string
  role: ShareRole
  grantedAt: string
}

// One share per project. Friends on it read the latest saved version, not a copy.
export interface Share extends CloudRecord {
  ownerId: string
  projectId: string
  // null shares every chapter the reader would show. Notes and research are never shared.
  chapterIds: string[] | null
  grants: ShareGrant[]
  createdAt: string
  updatedAt: string
}

export interface ReaderComment extends CloudRecord {
  shareId: string
  projectId: string
  chapterId: string
  chapterTitle: string
  quote: string
  text: string
  authorId: string
  resolved: boolean
  createdAt: string
}

export type PublishMode = "full" | "excerpt" | "unlisted"

export interface PublishedWork extends CloudRecord {
  ownerId: string
  projectId: string
  title: string
  blurb: string
  genres: string[]
  contentNotes: string
  coverColor: string
  coverMediaId: string | null
  mode: PublishMode
  // How many chapters an excerpt shows.
  excerptChapters: number
  // A frozen copy, so later edits stay private until "Publish update".
  chapters: ReaderChapter[]
  wordCount: number
  hearts: string[]
  publishedAt: string
  updatedAt: string
  updateCount: number
  // How the book was written, when the writer chose to show it. Taken at each publish.
  writingRecord?: WritingRecordSummary | null
  // When each chapter first came out, by chapter id, and the newest of them, for followers' shelves.
  chapterDates?: Record<string, string>
  lastChapterAt?: string
}

// A book taken out of the Library, kept out of sight for UNPUBLISHED_KEEP_DAYS (lib/grace-periods.ts)
// so publishing it again brings back its hearts, notes and followers. The id is the book's.
export interface UnpublishedWork extends PublishedWork {
  unpublishedAt: string
  // Taken out because its writer is deleting their account; it comes back if they keep it.
  forAccountDeletion?: boolean
}

// A reader following a book or a writer. The id is `${userId}~${kind}~${targetId}`, so following twice
// is following once.
export type FollowKind = "work" | "writer"

export interface Follow extends CloudRecord {
  userId: string
  kind: FollowKind
  targetId: string
  createdAt: string
}

// How far one reader has got in a published book, so its writer can see how many readers reach and
// finish each chapter. Never who. The id is `${workId}~${userId}`.
export interface BookRead extends CloudRecord {
  workId: string
  userId: string
  // Chapter id to how far into it they got: 0.5 opened, 1 finished.
  chapters: Record<string, number>
  updatedAt: string
}

export interface WorkNote extends CloudRecord {
  workId: string
  authorId: string
  body: string
  createdAt: string
}

export interface BadgeAward extends CloudRecord {
  userId: string
  badgeId: string
  earnedAt: string
}

// joined: a new writer came into the circle.
export type ActivityKind = "badge" | "draft-complete" | "published" | "joined" | "challenge-finished"

export interface ActivityEvent extends CloudRecord {
  actorId: string
  kind: ActivityKind
  badgeId?: string
  workId?: string
  challengeId?: string
  challengeTitle?: string
  projectName?: string
  cheers: string[]
  createdAt: string
}

export type NotificationKind =
  | "share-granted"
  // Asked to write in a project together; targetId is the project.
  | "co-writer-granted"
  | "reader-comment"
  | "cheer"
  | "work-note"
  | "thread-reply"
  | "comment-reply"
  | "mention"
  | "followed-reply"
  // The owner or a co-owner took down a thread, a reply, a book or a challenge.
  | "content-removed"
  | "event-starting"
  // Made the circle's owner or a co-owner.
  | "role-changed"
  // A query or submission whose follow-up date has come (lib/submissions.ts).
  | "submission-follow-up"
  // New chapters of a book the reader follows, or a new book by a writer they follow.
  // targetId is the book.
  | "new-chapter"
  | "new-book"
  // Something about what the circle costs on Railway needs the owner or a co-owner (lib/hosting.ts): the
  // trial is ending, the bill is heading over the plan, the disk is filling. From the circle's own account,
  // linking to Settings → Usage.
  | "hosting"
  // An app the owner turned on stopped working (lib/server/apps.ts). From the circle's own account, to the
  // owner, linking to the app's page in Settings → Apps; targetId is the app.
  | "apps"
  // Ascrivia was updated to a new version (lib/server/version-note.ts). From the circle's own account, to
  // everyone, linking to Settings → About, which shows what changed.
  | "updated"
  // A critique swap: an offer on theirs, their offer picked, or notes finished (lib/server/critique-swaps.ts).
  // Always has a link.
  | "critique-swap"
  // A round-robin story they wrote in is finished (lib/server/round-robin.ts); targetId is the story.
  | "round-robin"

export interface Notification extends CloudRecord {
  userId: string
  kind: NotificationKind
  actorId: string
  targetId: string | null
  label: string
  // Where the notification leads, when the kind alone can't say.
  link?: string
  read: boolean
  createdAt: string
}

export interface SprintRecord extends CloudRecord {
  userId: string
  projectId: string
  projectName: string
  minutes: number
  words: number
  startedAt: string
  endedAt: string
  // The writer's local hour when the sprint ended, for the Midnight Oil badge.
  endedLocalHour: number
  // A sprint with the circle this was part of.
  eventId?: string | null
}

/* ---------- how readers read a shared manuscript ---------------------- */

export type ReactionKind = "loved" | "laughed" | "confused" | "slow"

// A quick reaction to words a reader selected, lighter than a comment.
export interface ReaderReaction extends CloudRecord {
  shareId: string
  projectId: string
  chapterId: string
  quote: string
  kind: ReactionKind
  authorId: string
  createdAt: string
}

// How far one reader got: the furthest point reached in each chapter, from 0 to 1.
// The id is `${shareId}:${readerId}`. Readers are told the writer can see it.
export interface ReadingProgress extends CloudRecord {
  shareId: string
  projectId: string
  readerId: string
  chapters: Record<string, number>
  lastChapterId: string | null
  // Set the first time the reader reaches the end of the last chapter.
  finishedAt: string | null
  updatedAt: string
}

/* ---------- challenges ------------------------------------------------ */

// A goal the circle takes on together between two dates. Progress counts words typed in the editor
// (never pasted or imported), so nobody types in a number, and cutting words costs nothing.
export interface Challenge extends CloudRecord {
  title: string
  description: string
  ownerId: string
  goal: { kind: "words"; target: number }
  // Day keys (YYYY-MM-DD), both inclusive, matching the editor's daily word history.
  startsOn: string
  endsOn: string
  createdAt: string
}

// One writer taking part. The id is `${challengeId}:${userId}`.
export interface ChallengeEntry extends CloudRecord {
  challengeId: string
  userId: string
  joinedAt: string
  // Words typed between the challenge's dates, as last counted.
  words: number
  progressAt: string
  finishedAt: string | null
}
