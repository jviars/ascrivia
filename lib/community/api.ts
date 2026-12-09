// The community service the UI talks to. local-api.ts implements it, and it runs on the circle's
// server (app/api/cloud), as the signed-in writer.

import type { ReaderBook } from "../reader-book"
import type { WriterStats } from "./badges"
import type { ShareableChapter } from "./share-book"
import type {
  ActivityEvent,
  BadgeAward,
  Challenge,
  ChallengeEntry,
  EventRsvp,
  Feedback,
  FeedbackInboxKind,
  Group,
  GroupEvent,
  GroupInvite,
  GroupPage,
  Notification,
  SiteAnnouncement,
  SiteRole,
  SiteSettings,
  ProfileCustomization,
  ProfileLink,
  FollowKind,
  PublishMode,
  PublishedWork,
  ReactionKind,
  ReaderComment,
  ReaderReaction,
  Relationship,
  Share,
  ShareRole,
  Suspension,
  Thread,
  ThreadComment,
  User,
  WorkNote,
  Submission,
  SubmissionKind,
  SubmissionMaterial,
  SubmissionStatus,
} from "./types"
import type { YearInReview } from "../year-review"

// "slow-down": too many posts in a short time.
export type CommunityErrorCode = "signed-out" | "not-found" | "forbidden" | "invalid" | "slow-down"

export class CommunityError extends Error {
  code: CommunityErrorCode

  constructor(code: CommunityErrorCode, message: string) {
    super(message)
    this.name = "CommunityError"
    this.code = code
  }
}

export interface UserCard {
  id: string
  handle: string
  displayName: string
  pronouns: string
  avatarColor: string
  avatarMediaId: string | null
  // The avatar frame from a pack's profile look, if the writer wears one.
  frame: string | null
}

export interface CurrentlyWriting {
  title: string
  genre: string
  words: number
  target: number
  updatedAt: string
}

/* ---------- the circle ---------------------------------------------------- */

// A page of a longer list. Pass `next` back as the cursor for the page after; null means the end.
export interface Page<T> {
  items: T[]
  next: string | null
}

export interface CircleDetail {
  circle: Group
  memberCount: number
  // The viewer looks after the circle (its owner or a co-owner): pins, locks and removes posts, and
  // invites friends.
  canModerate: boolean
}

// Someone in the circle, as the members list shows them.
export interface CircleMemberView {
  user: UserCard
  // Owner or co-owner, or null for everyone else.
  role: SiteRole | null
  joinedAt: string
  // What they've chosen to show they're working on, if anything.
  currentlyWriting: CurrentlyWriting | null
  // That project was saved in the last few minutes (WRITING_NOW_MINUTES).
  writingNow: boolean
}

export interface InviteView {
  invite: GroupInvite
  createdBy: UserCard
  link: string
  active: boolean
}

// What someone holding an invite link sees before they have an account.
export interface InvitePreview {
  code: string
  circle: { name: string; description: string; coverColor: string; memberCount: number }
  invitedBy: UserCard
  // The pen name of whoever runs the circle, when there is one on record.
  ownerName: string | null
  // Why it can't be used, when it can't.
  problem: string | null
  // The viewer is signed in, and so already in the circle.
  member: boolean
}

export type CommentSort = "old" | "new"

export interface ThreadListOptions {
  // Threads whose title or text has these words.
  search?: string
  cursor?: string | null
}

export interface ThreadView {
  // Body left out when the thread was removed (for anyone but its writer and those who look after the
  // circle) or deleted by its writer.
  thread: Thread
  // null once the writer deleted the thread, or their account is gone.
  author: UserCard | null
  canEdit: boolean
  canDelete: boolean
  canModerate: boolean
  // Replies since the viewer last opened it (0 if they never have).
  newReplies: number
  following: boolean
}

export interface CommentView {
  comment: ThreadComment
  author: UserCard | null
  // From a writer the viewer blocked, or who blocked them: shown only as a gap in the thread.
  hidden: boolean
  canEdit: boolean
  canDelete: boolean
  canModerate: boolean
  // Posted since the viewer last read the thread.
  isNew: boolean
  // On a top-level reply, more replies sit under it than came with this page.
  moreBelow: boolean
}

export interface ThreadDetail extends ThreadView {
  // A page of top-level replies with everything under them, plus the branch a link pointed at.
  comments: CommentView[]
  // Cursor for the next page of top-level replies.
  nextComments: string | null
  // When the viewer last read the thread, before this visit.
  lastReadAt: string | null
  canReply: boolean
  // Why the viewer can't reply, when they can't.
  replyBlocker: string | null
}

export interface ThreadInput {
  title: string
  body: string
  // Chapters of one of the writer's own projects to copy into the thread.
  excerpt?: { projectId: string; chapterIds: string[] } | null
}

export type ThreadModeration = "remove" | "restore" | "lock" | "unlock" | "pin" | "unpin"

/* ---------- looking after the circle ----------------------------------------- */

// Who the viewer is to the circle.
export interface MyAccess {
  // Owner or co-owner: sees the circle's sections of Settings and looks after it.
  admin: boolean
  role: SiteRole | null
}

export interface SiteInfo {
  announcement: SiteAnnouncement | null
  role: SiteRole | null
  circleName: string
  // How the owner would like friends to help pay for hosting, if they've said. Everyone can read it.
  chipIn: string | null
}

export interface SiteSettingsPatch {
  announcement?: { text: string; link: string | null; tone: SiteAnnouncement["tone"] } | null
  // Plain text, up to CHIP_IN_MAX characters; null or empty takes the note down.
  chipIn?: string | null
}

export interface SiteTeamMember {
  user: UserCard
  role: SiteRole
  grantedAt: string | null
  grantedBy: UserCard | null
  // Set on the server (ASCRIVIA_ADMIN_IDS) rather than in the database, so it can't be changed here.
  fromServer: boolean
}

/* ---------- the submission tracker -------------------------------------------- */

// Adding or changing a query or submission (lib/submissions.ts). Without an id it's a new one.
export interface SubmissionInput {
  id?: string
  projectId?: string | null
  title?: string
  kind: SubmissionKind
  recipient?: string
  outlet?: string
  link?: string | null
  materials?: SubmissionMaterial[]
  sentOn: string
  followUpOn?: string | null
  status?: SubmissionStatus
  // When the first answer came, for logging one that arrived before it was entered here.
  respondedOn?: string | null
  notes?: string
}

/* ---------- sprints together and the circle's pages ---------------------------- */

export type GroupEventStatus = "upcoming" | "live" | "ended" | "cancelled"

export interface GroupEventView {
  event: GroupEvent
  host: UserCard
  status: GroupEventStatus
  endsAt: string
  going: boolean
  canManage: boolean
}

export interface GroupEventDetail extends GroupEventView {
  participants: { user: UserCard; words: number | null; finished: boolean }[]
  mine: EventRsvp | null
}

export interface GroupPageSummary {
  slug: string
  title: string
  order: number
  updatedAt: string
}

export interface GroupPageView {
  page: GroupPage
  updatedBy: UserCard
  canDelete: boolean
}

export interface AdminWriterView {
  user: UserCard
  // Owner or co-owner, or null for everyone else.
  role: SiteRole | null
  suspension: Suspension | null
  createdAt: string
  // When they last saved their writing, or null if they haven't written yet. Names no project and
  // reads none of it.
  lastActiveAt: string | null
  // When they asked for their account to be deleted, unless they keep it first.
  deletionScheduledFor: string | null
}

export interface AdminOverview {
  writers: number
  // Writers who joined in the last seven days.
  newWriters: number
  suspended: number
  // Problems from the account menu, and errors in writers' browsers, nobody has marked done.
  problems: number
  errors: number
}

// A problem report or a browser error, with the writer it came from when there is one.
export interface FeedbackView {
  feedback: Feedback
  writer: UserCard | null
}

export interface WorkSummary {
  id: string
  title: string
  blurb: string
  genres: string[]
  coverColor: string
  coverMediaId: string | null
  mode: PublishMode
  author: UserCard
  wordCount: number
  chapterCount: number
  heartCount: number
  hearted: boolean
  publishedAt: string
  updatedAt: string
  // In the Library's list, when the book is in one of its writer's series: the series' name and the book's place in it.
  series?: string
  seriesIndex?: number
}

export interface WorkNoteView {
  note: WorkNote
  author: UserCard
  canDelete: boolean
}

export interface WorkDetail extends WorkSummary {
  work: PublishedWork
  contentNotes: string
  notes: WorkNoteView[]
  // The writer, who can open it in the editor and see how it's read.
  canManage: boolean
  // The owner or a co-owner, who can take it down.
  canRemove: boolean
  followerCount: number
  // Whether the reader follows the book and its writer; null for the writer.
  following: { work: boolean; author: boolean } | null
}

// After following or unfollowing something.
export interface FollowState {
  following: boolean
  followerCount: number
}

// A book on the reader's Following shelf: one they follow, or by a writer they follow.
export interface FollowedWork extends WorkSummary {
  lastChapterAt: string | null
  // Chapters out in the last NEW_CHAPTER_DAYS (lib/community/forum-follows.ts), newest first.
  newChapters: { id: string; title: string; at: string }[]
  // Followed for itself, rather than only through its writer.
  followed: boolean
}

export interface FollowingView {
  works: FollowedWork[]
  writers: UserCard[]
}

// Who follows a book and how far its readers get. Counts only, never names.
export interface BookReport {
  followers: { total: number; byName: number; weekly: { week: string; total: number }[] }
  readers: number
  chapters: { id: string; title: string; releasedAt: string | null; reached: number; finished: number }[]
}

export interface ProfileView {
  user: User
  relationship: Relationship
  // The viewer blocked them: only their name and picture show.
  limited: boolean
  stats: WriterStats | null
  awards: BadgeAward[]
  currentlyWriting: CurrentlyWriting | null
  published: WorkSummary[]
  // Readers following the writer, and whether the viewer is one; null for the writer.
  followerCount?: number
  following?: { following: boolean } | null
}

export interface SharedWithMeView {
  shareId: string
  // Set for co-writers, who open the project itself rather than the shared book.
  projectId: string | null
  owner: UserCard
  projectName: string
  role: ShareRole
  chapterCount: number
  updatedAt: string
}

export interface ReaderCommentView {
  comment: ReaderComment
  author: UserCard
}

export interface OpenedShare {
  share: Share
  owner: UserCard
  role: ShareRole | "owner"
  projectName: string
  book: ReaderBook
  updatedAt: string
  comments: ReaderCommentView[]
}

export interface ShareSettings {
  share: Share | null
  // Everyone in the circle the writer can share with.
  friends: UserCard[]
  chapters: ShareableChapter[]
}

export interface ActivityView {
  event: ActivityEvent
  actor: UserCard
  workTitle: string | null
  cheerCount: number
  cheered: boolean
  canCheer: boolean
}

export interface NotificationView {
  notification: Notification
  actor: UserCard
}

export interface ProfilePatch {
  displayName?: string
  handle?: string
  pronouns?: string
  bio?: string
  genres?: string[]
  links?: ProfileLink[]
  avatarMediaId?: string | null
  bannerMediaId?: string | null
  avatarColor?: string
  showStats?: boolean
  profile?: Partial<ProfileCustomization>
}

export interface PublishInput {
  title: string
  blurb: string
  genres: string[]
  contentNotes: string
  coverColor: string
  coverMediaId: string | null
  mode: PublishMode
  excerptChapters: number
  // Show how the book was written (days, sittings, words typed here) on its page.
  showWritingRecord?: boolean
}

/* ---------- reading a shared manuscript ------------------------------- */

export interface ReadingReportChapter {
  id: string
  title: string
  wordCount: number
}

export interface ReadingReportReader {
  reader: UserCard
  // The furthest point reached in each chapter, 0 to 1.
  chapters: Record<string, number>
  lastChapterId: string | null
  finished: boolean
  updatedAt: string
}

export interface ReadingReportReaction {
  reaction: ReaderReaction
  author: UserCard
  // Where the quoted words sit in their chapter, 0 to 1, or null if they've since been rewritten.
  position: number | null
}

// What the writer sees of how friends are reading: how far each got, and what they reacted to.
export interface ReadingReport {
  chapters: ReadingReportChapter[]
  readers: ReadingReportReader[]
  reactions: ReadingReportReaction[]
}

/* ---------- challenges ------------------------------------------------ */

export type ChallengeStatus = "upcoming" | "running" | "ended"

export interface ChallengeView {
  challenge: Challenge
  host: UserCard
  status: ChallengeStatus
  participantCount: number
  totalWords: number
  // The viewer's own entry, if they've joined.
  mine: ChallengeEntry | null
  // Whoever started it, the owner and the co-owners can take it down.
  canManage: boolean
}

export interface ChallengeParticipantView {
  user: UserCard
  words: number
  finished: boolean
  progressAt: string
}

export interface ChallengeDetail extends ChallengeView {
  participants: ChallengeParticipantView[]
}

export interface ChallengeInput {
  title: string
  description: string
  target: number
  startsOn: string
  endsOn: string
}

export interface SprintInput {
  projectId: string
  projectName: string
  minutes: number
  words: number
  startedAt: string
  endedAt: string
  endedLocalHour: number
  // A sprint with the circle this was part of.
  eventId?: string | null
}

export type ImageKind = "avatar" | "banner" | "moodboard" | "cover"

export interface CommunityApi {
  // People
  getMe(): Promise<User>
  updateMe(patch: ProfilePatch): Promise<User>
  // Deletes the writer's own account and everything in it (lib/community/removal.ts), after
  // ACCOUNT_DELETION_DAYS: until then it's hidden and they can keep it. They type their handle to
  // confirm. An owner or co-owner steps down first. Their threads and replies stay up under
  // "[deleted]" unless erasePosts. Answers when it goes for good.
  deleteMyAccount(confirmHandle: string, options?: { erasePosts?: boolean }): Promise<{ deletesOn: string }>
  // Keeps an account its writer had set to be deleted, with its books back in the Library.
  cancelAccountDeletion(): Promise<User>
  getProfile(handle: string): Promise<ProfileView | null>
  saveImage(blob: Blob, size: { width: number; height: number }, kind: ImageKind): Promise<string>
  getImage(mediaId: string): Promise<Blob | null>
  block(userId: string): Promise<void>
  unblock(userId: string): Promise<void>
  listBlocked(): Promise<UserCard[]>

  // The circle (lib/community/forum.ts): who's in it, its name, and invite links
  getCircle(): Promise<CircleDetail>
  // Everyone in the circle but the viewer and anyone blocked either way, writing now first.
  listCircleMembers(): Promise<CircleMemberView[]>
  // The owner and co-owners rename the circle: its board, its own account, and everywhere its name shows.
  setCircleName(name: string): Promise<SiteSettings>
  // Invite links that let a friend make an account here. For the owner and co-owners.
  createInvite(input: { days: number; maxUses: number }): Promise<InviteView>
  listInvites(): Promise<InviteView[]>
  revokeInvite(code: string): Promise<void>
  // Open to someone signed out holding the link.
  getInvite(code: string): Promise<InvitePreview | null>

  // The circle's board: threads and replies
  listThreads(options: ThreadListOptions): Promise<Page<ThreadView>>
  listPinnedThreads(): Promise<ThreadView[]>
  // `focus` is a reply a link points at; its branch comes along even when it's further down.
  getThread(threadId: string, options?: { sort?: CommentSort; focus?: string | null }): Promise<ThreadDetail | null>
  listComments(threadId: string, options: { sort?: CommentSort; cursor: string }): Promise<Page<CommentView>>
  // Everything under the top-level reply a reply sits in, for branches longer than a page holds.
  getCommentBranch(commentId: string): Promise<CommentView[]>
  // How many replies and when the last came, checked often while a thread is open.
  getThreadActivity(threadId: string): Promise<{ commentCount: number; lastActivityAt: string } | null>
  markThreadRead(threadId: string): Promise<void>
  followThread(threadId: string, follow: boolean): Promise<boolean>
  // Writers in the circle whose handle starts with these letters, for @mentions.
  suggestMentions(prefix: string): Promise<UserCard[]>
  createThread(input: ThreadInput): Promise<Thread>
  editThread(threadId: string, patch: { body: string }): Promise<Thread>
  deleteThread(threadId: string): Promise<void>
  // `quote` is words from the thread's excerpt the reply is about.
  createComment(threadId: string, input: { parentId: string | null; body: string; quote?: string | null }): Promise<ThreadComment>
  editComment(commentId: string, body: string): Promise<ThreadComment>
  deleteComment(commentId: string): Promise<void>
  // For the owner and co-owners.
  moderateThread(threadId: string, action: ThreadModeration, reason?: string): Promise<void>
  moderateComment(commentId: string, action: "remove" | "restore", reason?: string): Promise<void>

  // Looking after the circle: its owners and co-owners, and its settings
  getMyAccess(): Promise<MyAccess>
  getSiteInfo(): Promise<SiteInfo>
  getSiteSettings(): Promise<SiteSettings>
  updateSiteSettings(patch: SiteSettingsPatch): Promise<SiteSettings>
  listSiteTeam(): Promise<SiteTeamMember[]>
  setSiteRole(userId: string, role: SiteRole | null): Promise<void>
  getAdminOverview(): Promise<AdminOverview>
  adminFindWriters(search: string): Promise<AdminWriterView[]>
  // Every writer, newest first.
  adminListWriters(options?: { cursor?: string | null }): Promise<Page<AdminWriterView>>
  listSuspended(): Promise<AdminWriterView[]>
  suspendWriter(userId: string, input: { reason: string; days: number | null }): Promise<void>
  unsuspendWriter(userId: string): Promise<void>
  // Takes a book out of the Library for good, with the notes on it. Its writer is told why, and keeps
  // the project.
  takeDownBook(workId: string, reason: string): Promise<void>
  // Owners only: deletes someone's account, as deleteMyAccount would, typing their handle to confirm.
  adminDeleteAccount(userId: string, confirmHandle: string, options?: { erasePosts?: boolean }): Promise<void>
  // A one-time link, on the circle's own address, for choosing a new password: for someone who forgot
  // theirs and the circle can't email them one. The owner makes them for co-owners and members, a
  // co-owner for members (canMakeResetLink in site.ts), never for themselves. It works once and
  // lasts a day; the maker hands it over by text or in person.
  makeResetLink(userId: string): Promise<{ link: string }>
  // Problems from the account menu and errors from writers' browsers, newest first.
  listFeedback(options: { kind: FeedbackInboxKind; status?: "open" | "done"; cursor?: string | null }): Promise<Page<FeedbackView>>
  setFeedbackStatus(feedbackId: string, status: "open" | "done"): Promise<void>

  // The submission tracker (lib/submissions.ts): the writer's own queries and submissions, newest first.
  listSubmissions(): Promise<Submission[]>
  saveSubmission(input: SubmissionInput): Promise<Submission>
  deleteSubmission(id: string): Promise<void>

  // Sprints together
  listGroupEvents(options?: { past?: boolean }): Promise<GroupEventView[]>
  getGroupEvent(eventId: string): Promise<GroupEventDetail | null>
  createGroupEvent(input: { title: string; description: string; startsAt: string; minutes: number }): Promise<GroupEvent>
  cancelGroupEvent(eventId: string): Promise<void>
  rsvpGroupEvent(eventId: string, going: boolean): Promise<void>
  // Sprints the viewer is going to that haven't ended.
  listMyEvents(): Promise<GroupEventView[]>

  // The circle's own pages, which anyone in it can write and edit
  listGroupPages(): Promise<{ pages: GroupPageSummary[] }>
  getGroupPage(slug: string): Promise<GroupPageView | null>
  // A new page without slug; an edit with the slug and the revision it started from.
  saveGroupPage(input: { slug?: string | null; title: string; body: string; baseRevision?: number | null }): Promise<GroupPage>
  deleteGroupPage(slug: string): Promise<void>

  // Sharing manuscripts with friends
  getShareSettings(projectId: string): Promise<ShareSettings>
  saveShare(projectId: string, input: { grants: { userId: string; role: ShareRole }[]; chapterIds: string[] | null }): Promise<Share | null>
  listSharedWithMe(): Promise<SharedWithMeView[]>
  listMyShares(): Promise<{ projectId: string; friendCount: number }[]>
  openShare(shareId: string): Promise<OpenedShare>
  addReaderComment(shareId: string, input: { chapterId: string; quote: string; text: string }): Promise<ReaderComment>
  listProjectComments(projectId: string): Promise<ReaderCommentView[]>
  setCommentResolved(commentId: string, resolved: boolean): Promise<void>

  // Publishing to the circle's Library
  // The book published from a project, or one unpublished in the last UNPUBLISHED_KEEP_DAYS, which has
  // unpublishedAt set and comes back with its hearts, notes and followers if published again.
  getPublishedForProject(projectId: string): Promise<(PublishedWork & { unpublishedAt?: string }) | null>
  publish(projectId: string, input: PublishInput): Promise<PublishedWork>
  unpublish(workId: string): Promise<void>
  listLibrary(options?: { genre?: string | null }): Promise<WorkSummary[]>
  // Following books and writers: Lucy brings their new chapters and books.
  setFollow(input: { kind: FollowKind; targetId: string; following: boolean }): Promise<FollowState>
  // The reader's Following shelf: books they follow and books by writers they follow, newest chapter first.
  listFollowedBooks(): Promise<FollowingView>
  // Followers and how far readers get, chapter by chapter, for the book's writer.
  getBookReport(workId: string): Promise<BookReport>
  // How far a reader has got in a published book. The writer only ever sees counts.
  recordBookReading(workId: string, input: { chapterId: string; fraction: number }): Promise<void>
  getWork(workId: string): Promise<WorkDetail | null>
  toggleWorkHeart(workId: string): Promise<boolean>
  addWorkNote(workId: string, body: string): Promise<WorkNote>
  // The note's writer, the book's writer, the owner and the co-owners can delete a note.
  deleteWorkNote(noteId: string): Promise<void>

  // Badges, activity, sprints, drafts
  getMyStats(): Promise<WriterStats>
  // The writer's year in writing (lib/year-review.ts): this year unless another is asked for.
  getYearInReview(year?: number): Promise<YearInReview>
  listAwards(userId?: string): Promise<BadgeAward[]>
  // Checks every badge against the writer's stats and returns the ones earned just now.
  syncBadges(): Promise<BadgeAward[]>
  listActivity(): Promise<ActivityView[]>
  toggleCheer(eventId: string): Promise<boolean>
  recordSprint(input: SprintInput): Promise<void>
  setDraftComplete(projectId: string, complete: boolean): Promise<void>
  getCurrentlyWriting(userId: string): Promise<CurrentlyWriting | null>

  // Notifications
  listNotifications(): Promise<NotificationView[]>
  // All of the writer's unread notifications, or only these (what they took from Lucy), so every device knows.
  markNotificationsRead(ids?: string[]): Promise<void>

  // Reading a shared manuscript: reactions, how far readers got, and the writer's view of both
  addReaderReaction(shareId: string, input: { chapterId: string; quote: string; kind: ReactionKind }): Promise<void>
  recordReadingProgress(shareId: string, input: { chapterId: string; fraction: number }): Promise<void>
  getReadingReport(projectId: string): Promise<ReadingReport | null>

  // The circle's challenges
  listChallenges(): Promise<ChallengeView[]>
  getChallenge(challengeId: string): Promise<ChallengeDetail | null>
  createChallenge(input: ChallengeInput): Promise<Challenge>
  // Whoever started it, the owner and the co-owners can take a challenge down.
  deleteChallenge(challengeId: string): Promise<void>
  joinChallenge(challengeId: string): Promise<void>
  leaveChallenge(challengeId: string): Promise<void>
  // Recounts the writer's words for their challenges. Returns entries that just reached the goal.
  syncChallengeProgress(): Promise<ChallengeEntry[]>
}
