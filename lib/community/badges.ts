// Badges reward showing up, finishing, and helping the other writers in the circle. Word badges count words typed in
// Ascrivia, never words pasted or imported, and only words added, so cutting during revision never
// takes one away. "Days written" counts days with typing, not streaks: missing a day should never
// feel like losing something. Sprints count only when words were typed during them.

// Keepsakes count only typing in Ascrivia, shown wherever their rules are explained.
export const TYPED_ONLY_NOTE = "Keepsakes count words you type in Ascrivia. Pasted, imported or restored words still count toward your goals and profile, but not toward keepsakes."

export interface WriterStats {
  // Every word written, for profiles.
  wordsWritten: number
  daysWritten: number
  largestChapterWords: number
  // Typed in Ascrivia, for keepsakes.
  typedWords: number
  typedDays: number
  typedChapterWords: number
  draftsComplete: number
  publishedWorks: number
  publishUpdates: number
  posts: number
  projectsShared: number
  betaComments: number
  workNotes: number
  cheersGiven: number
  sprints: number
  longestSprintMinutes: number
  lateNightSprints: number
  challengesJoined: number
  challengesFinished: number
  // Shared manuscripts read to the end.
  manuscriptsReadThrough: number
}

export const EMPTY_STATS: WriterStats = {
  wordsWritten: 0,
  daysWritten: 0,
  largestChapterWords: 0,
  typedWords: 0,
  typedDays: 0,
  typedChapterWords: 0,
  draftsComplete: 0,
  publishedWorks: 0,
  publishUpdates: 0,
  posts: 0,
  projectsShared: 0,
  betaComments: 0,
  workNotes: 0,
  cheersGiven: 0,
  sprints: 0,
  longestSprintMinutes: 0,
  lateNightSprints: 0,
  challengesJoined: 0,
  challengesFinished: 0,
  manuscriptsReadThrough: 0,
}

export type BadgeCategory = "milestone" | "habit" | "community" | "generosity"

export type BadgeIconName =
  | "feather"
  | "bookmark"
  | "layers"
  | "mountain"
  | "crown"
  | "flag"
  | "book-open"
  | "library"
  | "calendar"
  | "calendar-check"
  | "sun"
  | "timer"
  | "zap"
  | "message-square"
  | "send"
  | "glasses"
  | "hand-heart"
  | "heart"
  | "party-popper"
  | "moon"
  | "hourglass"
  | "refresh"
  | "target"
  | "trophy"
  | "book-check"

export interface BadgeDefinition {
  id: string
  name: string
  description: string
  category: BadgeCategory
  icon: BadgeIconName
  // Secret badges show as "???" until earned.
  secret?: boolean
  progress: (stats: WriterStats) => { current: number; target: number }
}

const atLeast = (pick: (stats: WriterStats) => number, target: number) => (stats: WriterStats) => ({
  current: Math.min(pick(stats), target),
  target,
})

export const BADGES: BadgeDefinition[] = [
  // Milestones
  { id: "first-words", name: "First Words", description: "Type your first 100 words.", category: "milestone", icon: "feather", progress: atLeast((s) => s.typedWords, 100) },
  { id: "first-chapter", name: "First Chapter", description: "Type a chapter of 1,000 words or more.", category: "milestone", icon: "bookmark", progress: atLeast((s) => s.typedChapterWords, 1000) },
  { id: "words-10k", name: "10k Club", description: "Type 10,000 words.", category: "milestone", icon: "layers", progress: atLeast((s) => s.typedWords, 10_000) },
  { id: "words-50k", name: "Novelist's Pace", description: "Type 50,000 words.", category: "milestone", icon: "mountain", progress: atLeast((s) => s.typedWords, 50_000) },
  { id: "words-100k", name: "100k Summit", description: "Type 100,000 words.", category: "milestone", icon: "crown", progress: atLeast((s) => s.typedWords, 100_000) },
  { id: "draft-complete", name: "The End", description: "Mark a draft complete.", category: "milestone", icon: "flag", progress: atLeast((s) => s.draftsComplete, 1) },
  { id: "published", name: "In Print", description: "Publish a book on the circle's shelf.", category: "milestone", icon: "book-open", progress: atLeast((s) => s.publishedWorks, 1) },
  { id: "bookshelf", name: "Bookshelf", description: "Publish three books.", category: "milestone", icon: "library", progress: atLeast((s) => s.publishedWorks, 3) },

  // Showing up
  { id: "days-7", name: "Seven Sittings", description: "Write on 7 different days. They don't need to be in a row.", category: "habit", icon: "calendar", progress: atLeast((s) => s.typedDays, 7) },
  { id: "days-30", name: "Thirty Sittings", description: "Write on 30 different days.", category: "habit", icon: "calendar-check", progress: atLeast((s) => s.typedDays, 30) },
  { id: "days-100", name: "Hundred Sittings", description: "Write on 100 different days.", category: "habit", icon: "sun", progress: atLeast((s) => s.typedDays, 100) },
  { id: "first-challenge", name: "In the Running", description: "Take part in a challenge.", category: "habit", icon: "target", progress: atLeast((s) => s.challengesJoined, 1) },
  { id: "challenge-finished", name: "Over the Line", description: "Reach the goal of a challenge.", category: "habit", icon: "trophy", progress: atLeast((s) => s.challengesFinished, 1) },
  { id: "first-sprint", name: "Off the Blocks", description: "Finish a writing sprint with words typed in it.", category: "habit", icon: "timer", progress: atLeast((s) => s.sprints, 1) },
  { id: "sprints-10", name: "Sprinter", description: "Finish 10 writing sprints with words typed in them.", category: "habit", icon: "zap", progress: atLeast((s) => s.sprints, 10) },

  // Community
  { id: "first-post", name: "Hello, Everyone", description: "Write your first post on the circle's board.", category: "community", icon: "message-square", progress: atLeast((s) => s.posts, 1) },
  { id: "shared-work", name: "Brave Pages", description: "Share a manuscript with a friend.", category: "community", icon: "send", progress: atLeast((s) => s.projectsShared, 1) },

  // Generosity
  { id: "first-beta", name: "Beta Reader", description: "Leave a comment on a friend's manuscript.", category: "generosity", icon: "glasses", progress: atLeast((s) => s.betaComments, 1) },
  { id: "beta-25", name: "Trusted Reader", description: "Leave 25 comments on friends' manuscripts.", category: "generosity", icon: "hand-heart", progress: atLeast((s) => s.betaComments, 25) },
  { id: "kind-words", name: "Kind Words", description: "Leave notes on five published books.", category: "generosity", icon: "heart", progress: atLeast((s) => s.workNotes, 5) },
  { id: "cover-to-cover", name: "Cover to Cover", description: "Read a friend's shared manuscript to the end.", category: "generosity", icon: "book-check", progress: atLeast((s) => s.manuscriptsReadThrough, 1) },
  { id: "cheerleader", name: "Cheerleader", description: "Cheer ten of your friends' milestones.", category: "generosity", icon: "party-popper", progress: atLeast((s) => s.cheersGiven, 10) },

  // Secret
  { id: "midnight-oil", name: "Midnight Oil", description: "Finish a sprint between midnight and 4 a.m.", category: "habit", icon: "moon", secret: true, progress: atLeast((s) => s.lateNightSprints, 1) },
  { id: "marathon", name: "Marathon", description: "Write for an hour in a single sprint.", category: "habit", icon: "hourglass", secret: true, progress: atLeast((s) => s.longestSprintMinutes, 60) },
  { id: "encore", name: "Encore", description: "Publish an update to a published book.", category: "milestone", icon: "refresh", secret: true, progress: atLeast((s) => s.publishUpdates, 1) },
]

export const BADGE_CATEGORY_LABELS: Record<BadgeCategory, string> = {
  milestone: "Milestones",
  habit: "Showing up",
  community: "Community",
  generosity: "Generosity",
}

const BADGES_BY_ID = new Map(BADGES.map((badge) => [badge.id, badge]))

export const getBadge = (id: string): BadgeDefinition | null => BADGES_BY_ID.get(id) ?? null

export const evaluateBadges = (stats: WriterStats): string[] => {
  return BADGES.filter((badge) => {
    const { current, target } = badge.progress(stats)
    return current >= target
  }).map((badge) => badge.id)
}

export const badgeProgress = (badge: BadgeDefinition, stats: WriterStats): number => {
  const { current, target } = badge.progress(stats)
  return target <= 0 ? 1 : Math.min(1, current / target)
}
