// The demo world, for the community tests (scripts/community-check.ts) and the README's screenshots:
// six classic authors in one circle, with threads, replies, a sprint, a page and the openings of their
// own public-domain books (demo-world-books.json, cut from Standard Ebooks' editions), so the checks
// have people to share with and write to. Everyone in a circle is a friend, so nothing here befriends
// anyone. Every record here uses a fixed id starting demo_, so seeding again (after a new SEED_VERSION)
// updates it in place. The ids and keys (maya, theo…) are the first cast's, kept so the checks hold.

import BOOKS from "./demo-world-books.json"
import type { CloudDb } from "../lib/cloud/local-db"
import { storeNewProject } from "../lib/cloud/project-storage"
import type { ProjectRecord } from "../lib/cloud/projects"
import { getDefaultProjectSettings, normalizeProject, type AscriviaProject, type TreeNode } from "../lib/project-types"
import { computeWordCountFromHtml } from "../lib/snapshot-utils"
import { ensureForum } from "../lib/community/forum-setup"
import { newKey, normalizeComment, normalizeThread, threadSearchText } from "../lib/community/groups"
import { buildNewUser } from "../lib/community/profile"
import { buildShareBook, countBookWords, takeExcerpt } from "../lib/community/share-book"
import type {
  ActivityEvent,
  BadgeAward,
  EventRsvp,
  GroupEvent,
  GroupPage,
  ProfileCustomization,
  PublishedWork,
  Thread,
  ThreadComment,
  User,
  WorkNote,
} from "../lib/community/types"

// 5: one circle instead of groups: threads on its board, a sprint together, and a page of its own.
// 6: the circle is six classic authors and their own books.
export const SEED_VERSION = 6
const SEED_META_ID = "seed"

const DAY = 24 * 60 * 60 * 1000

interface SeedClock {
  ago: (days: number, hours?: number) => string
}

const clockFrom = (base: number): SeedClock => ({
  ago: (days, hours = 0) => new Date(base - days * DAY - hours * 60 * 60 * 1000).toISOString(),
})

/* ---------- writers ---------------------------------------------------- */

interface DemoWriter {
  id: string
  handle: string
  displayName: string
  pronouns: string
  bio: string
  genres: string[]
  avatarColor: string
  profile: Partial<ProfileCustomization>
  badges: string[]
}

export const DEMO_IDS = {
  maya: "demo_maya",
  theo: "demo_theo",
  ines: "demo_ines",
  ravi: "demo_ravi",
  june: "demo_june",
  sol: "demo_sol",
} as const

const WRITERS: DemoWriter[] = [
  {
    id: DEMO_IDS.maya,
    handle: "mary_shelley",
    displayName: "Mary Shelley",
    pronouns: "she/her",
    bio: "Started a ghost story one wet summer on Lake Geneva, and it grew. Now a novel about a student who makes a man.",
    genres: ["Gothic", "Horror"],
    avatarColor: "#3f6e5a",
    profile: {
      themeId: "forest",
      accent: "#2f6b4f",
      headingFont: "serif",
      blocks: ["about", "currently-writing", "badge-shelf", "published", "favorite-books", "favorite-line", "stats"],
      featuredBadges: ["published", "words-10k", "first-beta", "days-30"],
      favoriteBooks: [
        { title: "Paradise Lost", author: "John Milton" },
        { title: "Caleb Williams", author: "William Godwin" },
        { title: "The Sorrows of Young Werther", author: "Johann Wolfgang von Goethe" },
      ],
      favoriteLine: { text: "Beware; for I am fearless, and therefore powerful.", source: "Frankenstein" },
      currentProjectId: "demo_prj_maya",
      currentGenre: "Gothic",
    },
    badges: ["first-words", "first-chapter", "words-10k", "days-7", "days-30", "first-post", "shared-work", "first-beta", "published"],
  },
  {
    id: DEMO_IDS.theo,
    handle: "wilkie_collins",
    displayName: "Wilkie Collins",
    pronouns: "he/him",
    bio: "Sensation novels, detectives, and a diamond that won't stay where it's put. I will absolutely read your first chapter.",
    genres: ["Mystery", "Sensation"],
    avatarColor: "#4b5d8c",
    profile: {
      themeId: "midnight",
      accent: "#7fa6ff",
      headingFont: "typewriter",
      blocks: ["about", "currently-writing", "badge-shelf", "stats", "favorite-books"],
      featuredBadges: ["first-beta", "beta-25", "cheerleader", "draft-complete"],
      favoriteBooks: [
        { title: "Robinson Crusoe", author: "Daniel Defoe" },
        { title: "Bleak House", author: "Charles Dickens" },
      ],
      currentProjectId: "demo_prj_theo",
      currentGenre: "Mystery",
    },
    badges: ["first-words", "first-chapter", "words-10k", "words-50k", "draft-complete", "days-7", "days-30", "first-post", "shared-work", "first-beta", "beta-25", "cheerleader", "first-sprint"],
  },
  {
    id: DEMO_IDS.ines,
    handle: "bram_stoker",
    displayName: "Bram Stoker",
    pronouns: "he/him",
    bio: "Theatre manager by day, at the Lyceum. Writes at night, mostly about Transylvania.",
    genres: ["Horror", "Gothic"],
    avatarColor: "#8c4b6b",
    profile: {
      themeId: "rose",
      accent: "#a33a5f",
      headingFont: "script",
      blocks: ["about", "published", "badge-shelf", "favorite-line", "currently-writing"],
      featuredBadges: ["published", "kind-words"],
      favoriteLine: { text: "Welcome to my house! Enter freely and of your own will!", source: "Dracula" },
      currentProjectId: "demo_prj_ines",
      currentGenre: "Horror",
    },
    badges: ["first-words", "first-chapter", "words-10k", "draft-complete", "published", "days-7", "first-post", "kind-words"],
  },
  {
    id: DEMO_IDS.ravi,
    handle: "hg_wells",
    displayName: "H. G. Wells",
    pronouns: "he/him",
    bio: "Science teacher turned scribbler. Machines, Martians and the very far future. Sprints at lunch.",
    genres: ["Science Fiction"],
    avatarColor: "#2f6b73",
    profile: {
      themeId: "harbor",
      accent: "#1f5f7a",
      headingFont: "sans",
      blocks: ["about", "published", "currently-writing", "stats", "badge-shelf"],
      featuredBadges: ["sprints-10", "published", "marathon"],
      currentProjectId: "demo_prj_ravi",
      currentGenre: "Science Fiction",
    },
    badges: ["first-words", "first-chapter", "words-10k", "published", "days-7", "first-sprint", "sprints-10", "marathon", "first-post"],
  },
  {
    id: DEMO_IDS.june,
    handle: "thoreau",
    displayName: "Henry David Thoreau",
    pronouns: "he/him",
    bio: "Two years in a cabin I built myself on the shore of Walden Pond, and a great many pages about it.",
    genres: ["Memoir", "Essays"],
    avatarColor: "#6b5a2f",
    profile: {
      themeId: "parchment",
      accent: "#8a5a2b",
      headingFont: "serif",
      blocks: ["about", "favorite-line", "published", "badge-shelf"],
      featuredBadges: ["days-100", "published"],
      favoriteLine: { text: "I went to the woods because I wished to live deliberately, to front only the essential facts of life…", source: "Walden" },
      currentProjectId: null,
      currentGenre: "Memoir",
    },
    badges: ["first-words", "days-7", "days-30", "days-100", "published", "first-post"],
  },
  {
    id: DEMO_IDS.sol,
    handle: "jane_austen",
    displayName: "Jane Austen",
    pronouns: "she/her",
    bio: "Three or four families in a country village is the very thing to work on.",
    genres: ["Romance", "Literary Fiction"],
    avatarColor: "#7a4f9a",
    profile: {
      themeId: "ink",
      accent: "#5b3fa0",
      headingFont: "sans",
      blocks: ["about", "currently-writing", "badge-shelf"],
      featuredBadges: ["midnight-oil"],
      currentProjectId: "demo_prj_sol",
      currentGenre: "Romance",
    },
    badges: ["first-words", "first-chapter", "days-7", "first-post", "first-sprint", "midnight-oil"],
  },
]

/* ---------- manuscripts ------------------------------------------------ */

interface DemoChapter {
  title: string
  paragraphs: string[]
}

const paragraphsToHtml = (paragraphs: string[]) => paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join("")

// Builds a project with one folder per chapter and a scene document inside each.
const buildDemoProject = (
  key: string,
  name: string,
  chapters: DemoChapter[],
  clock: SeedClock,
  history: Record<string, number>,
  projectWordTarget = 80000,
): AscriviaProject => {
  const settings = getDefaultProjectSettings("system", "16")
  settings.targetsSettings = { ...settings.targetsSettings, dailyWordHistory: history, projectWordTarget }
  const documents: Record<string, unknown> = {}
  const chapterNodes: TreeNode[] = chapters.map((chapter, index) => {
    const folderId = `${key}-ch${index + 1}`
    const sceneId = `${key}-sc${index + 1}`
    const html = paragraphsToHtml(chapter.paragraphs)
    documents[sceneId] = {
      content: html,
      wordCount: computeWordCountFromHtml(html),
      status: "first-draft",
      createdAt: clock.ago(40 - index),
      // The last chapter is the one written in most recently, so the desk picks up there.
      lastModified: clock.ago(2 + chapters.length - 1 - index),
    }
    return {
      id: folderId,
      label: chapter.title,
      type: "folder",
      sectionType: "chapter",
      children: [{ id: sceneId, label: `Scene ${index + 1}`, type: "document", sectionType: "scene" }],
    }
  })
  const notesId = `${key}-notes`
  documents[notesId] = { content: "<p>Private notes: these are never shared or published.</p>", wordCount: 8 }
  return normalizeProject({
    metadata: { name, version: "1.2.0", createdAt: clock.ago(60), lastModified: clock.ago(1) },
    settings,
    treeStructure: [
      {
        id: "root",
        label: name,
        type: "folder",
        children: [...chapterNodes, { id: notesId, label: "Notes to self", type: "document", sectionType: "notes" }],
      },
    ],
    documents,
    entities: {},
    collections: [],
  })
}

const historyFor = (clock: SeedClock, days: number, perDay: number): Record<string, number> => {
  const history: Record<string, number> = {}
  for (let index = 0; index < days; index += 1) {
    if (index % 3 === 2) continue
    history[clock.ago(index * 2 + 1).slice(0, 10)] = perDay + ((index * 137) % 400)
  }
  return history
}

/* ---------- seeding ------------------------------------------------------ */

const demoProjectRecord = (id: string, ownerId: string, project: AscriviaProject, clock: SeedClock, draftComplete = false): ProjectRecord => ({
  id,
  ownerId,
  project,
  revision: 3,
  createdAt: clock.ago(60),
  updatedAt: clock.ago(0, 5),
  deletedAt: null,
  draftCompleteAt: draftComplete ? clock.ago(9) : null,
  importedWords: 0,
})

const publishedFrom = (
  id: string,
  ownerId: string,
  projectId: string,
  project: AscriviaProject,
  options: {
    blurb: string
    genres: string[]
    coverColor: string
    contentNotes?: string
    mode?: "full" | "excerpt"
    excerptChapters?: number
    hearts: string[]
    publishedDaysAgo: number
  },
  clock: SeedClock,
): PublishedWork => {
  const book = buildShareBook(project, null)
  const chapters = options.mode === "excerpt" ? takeExcerpt(book.chapters, options.excerptChapters ?? 1) : book.chapters
  return {
    id,
    ownerId,
    projectId,
    title: project.metadata.name,
    blurb: options.blurb,
    genres: options.genres,
    contentNotes: options.contentNotes ?? "",
    coverColor: options.coverColor,
    coverMediaId: null,
    mode: options.mode ?? "full",
    excerptChapters: options.excerptChapters ?? 1,
    chapters,
    wordCount: countBookWords(chapters),
    hearts: options.hearts,
    publishedAt: clock.ago(options.publishedDaysAgo),
    updatedAt: clock.ago(options.publishedDaysAgo),
    updateCount: 0,
  }
}

export const WORK_IDS = {
  ferry: "demo_wrk_ferry",
  ceres: "demo_wrk_ceres",
  orchard: "demo_wrk_orchard",
  kettle: "demo_wrk_kettle",
} as const

export const EVENT_ID = "demo_evt_evening"

export async function seedDemoWorld(db: CloudDb, now = Date.now()): Promise<void> {
  const clock = clockFrom(now)
  const { maya, theo, ines, ravi, june, sol } = DEMO_IDS

  // The circle's own account, the circle, and its first page.
  await ensureForum(db)

  const users: User[] = WRITERS.map((writer, index) => {
    const base = buildNewUser({
      id: writer.id,
      handle: writer.handle,
      displayName: writer.displayName,
      createdAt: clock.ago(120 - index * 7),
      avatarColor: writer.avatarColor,
    })
    return {
      ...base,
      pronouns: writer.pronouns,
      bio: writer.bio,
      genres: writer.genres,
      profile: { ...base.profile, ...writer.profile },
    }
  })

  const projects = {
    maya: buildDemoProject("maya", "Frankenstein", BOOKS.frankenstein, clock, historyFor(clock, 26, 640), 75000),
    theo: buildDemoProject("theo", "The Moonstone", BOOKS.moonstone, clock, historyFor(clock, 34, 900), 190000),
    ines: buildDemoProject("ines", "Dracula", BOOKS.dracula, clock, historyFor(clock, 12, 700), 160000),
    ravi: buildDemoProject("ravi", "The Time Machine", BOOKS.timeMachine, clock, historyFor(clock, 15, 820), 32000),
    june: buildDemoProject("june", "Walden", BOOKS.walden, clock, historyFor(clock, 60, 350), 110000),
    sol: buildDemoProject("sol", "Pride and Prejudice", BOOKS.pride, clock, historyFor(clock, 8, 500), 120000),
  }

  const projectRecords: ProjectRecord[] = [
    demoProjectRecord("demo_prj_maya", maya, projects.maya, clock),
    demoProjectRecord("demo_prj_theo", theo, projects.theo, clock, true),
    demoProjectRecord("demo_prj_ines", ines, projects.ines, clock, true),
    demoProjectRecord("demo_prj_ravi", ravi, projects.ravi, clock),
    demoProjectRecord("demo_prj_june", june, projects.june, clock),
    demoProjectRecord("demo_prj_sol", sol, projects.sol, clock),
  ]

  const works: PublishedWork[] = [
    publishedFrom(WORK_IDS.ferry, ines, "demo_prj_ines", projects.ines, {
      blurb: "Jonathan Harker travels to Transylvania to sell a London house to a nobleman who keeps very strange hours. From the first four chapters of his journal.",
      genres: ["Horror", "Gothic"],
      coverColor: "#7a2430",
      hearts: [maya, june, theo],
      publishedDaysAgo: 18,
    }, clock),
    publishedFrom(WORK_IDS.ceres, ravi, "demo_prj_ravi", projects.ravi, {
      blurb: "The Time Traveller explains the fourth dimension to his dinner guests. A week later he is late for dinner, and has a story to tell.",
      genres: ["Science Fiction", "Novella"],
      coverColor: "#1f5f7a",
      contentNotes: "Mild peril.",
      hearts: [sol, theo],
      publishedDaysAgo: 11,
    }, clock),
    publishedFrom(WORK_IDS.orchard, maya, "demo_prj_maya", projects.maya, {
      blurb: "Letters home from a ship bound for the North Pole. An excerpt from a novel in progress.",
      genres: ["Gothic", "Horror"],
      coverColor: "#2f6b4f",
      mode: "excerpt",
      excerptChapters: 1,
      hearts: [ines, june, ravi, theo],
      publishedDaysAgo: 6,
    }, clock),
    publishedFrom(WORK_IDS.kettle, june, "demo_prj_june", projects.june, {
      blurb: "Why a man would build a cabin by a pond and live in it, and what he lived for. The first two chapters.",
      genres: ["Memoir", "Essays"],
      coverColor: "#8a5a2b",
      hearts: [ines, maya],
      publishedDaysAgo: 30,
    }, clock),
  ]

  // Threads on the circle's board. Replies come after, so each thread can count its own.
  const thread = (id: string, authorId: string, title: string, body: string, daysAgo: number, options: { pinned?: boolean } = {}): Thread => {
    const threadId = `demo_thr_${id}`
    const createdAt = clock.ago(daysAgo, (id.length * 3) % 11)
    return normalizeThread({
      id: threadId,
      authorId,
      title,
      body,
      commentCount: 0,
      newKey: newKey(createdAt, threadId),
      searchText: threadSearchText(title, body),
      state: "visible",
      removal: null,
      pinned: options.pinned ?? false,
      locked: false,
      editedAt: null,
      lastActivityAt: createdAt,
      createdAt,
      revision: 1,
    })
  }

  const threads: Thread[] = [
    thread("welcome", maya, "Post a sentence you're proud of this week", "If you're new here: hi! I'll go first: \"It was on a dreary night of November, that I beheld the accomplishment of my toils.\"", 0.2, { pinned: true }),
    thread("chapter3", theo, "Finished chapter three on my break", "Betteredge has opened Robinson Crusoe for advice again. There is no stopping him.", 0.6),
    thread("pov", ines, "Dual POV from the start, or let the second voice arrive halfway?", "It's all journals and letters: Jonathan's, then Mina's, then a doctor who talks into a phonograph. My heart says halfway. My outline says chapter one.", 1.3),
    thread("sprint", ravi, "Lunch sprint: 25 minutes, 612 words", "My traveller has pulled the lever and the sun is a streak of fire. I don't know where he stops yet, which is the best feeling.", 2.1),
    thread("rejection", sol, "Got a form rejection this morning", "\"First Impressions,\" declined by return of post. Filed it in the folder I call \"proof I'm trying.\" Back to chapter twelve.", 3.4),
    thread("firstline", maya, "Does this first line make you want the second?", "\"You will rejoice to hear that no disaster has accompanied the commencement of an enterprise which you have regarded with such evil forebodings.\"", 4.2),
    thread("tools", theo, "The corkboard is the most underrated tool in this app", "Half a dozen narrators and one diamond. I moved one witness and the whole middle finally made sense.", 6.5),
    thread("kettle", june, "Walden is up in the library", "The first two chapters. Thank you to everyone who read the rough versions.", 30),
    thread("magic", ravi, "How much do you explain about the machine?", "Mine has two levers, one for the future and one for the past. Readers keep asking for the spreadsheet.", 1.8),
    thread("moons", maya, "My rule for chapter one: explain it in one breath", "If I can't explain it in *one breath*, it doesn't go in chapter one. It can go in chapter nine.\n\nWhat survives the cut:\n- what the character **wants**\n- what it costs\n- one strange detail\n\n> Everything else can wait.\n\nAnd yes, >!the creature reads Paradise Lost!<.", 5, { pinned: true }),
    thread("pages1", june, "Day 1,412", "Three pages. Most of it was about a loon on the pond. That counts.", 0.4),
    thread("herring", sol, "What's the best red herring you've ever fallen for?", "Mine is a charming officer with a sad story about a living he was promised. If your reader guesses the herring is a herring, it's just a fish.", 1.1),
    thread("clues", theo, "Planting clues twelve chapters early", "A smear in the paint on a bedroom door, long before anyone knows it matters.", 7),
  ]

  const comment = (id: string, threadId: string, authorId: string, body: string, daysAgo: number, parentId: string | null = null): ThreadComment => {
    const commentId = `demo_cmt_${id}`
    const createdAt = clock.ago(daysAgo)
    return normalizeComment({
      id: commentId,
      threadId: `demo_thr_${threadId}`,
      parentId: parentId ? `demo_cmt_${parentId}` : null,
      rootId: parentId ? `demo_cmt_${parentId}` : commentId,
      authorId,
      body,
      newKey: newKey(createdAt, commentId),
      depth: parentId ? 1 : 0,
      state: "visible",
      removal: null,
      editedAt: null,
      createdAt,
      revision: 1,
    })
  }

  const comments: ThreadComment[] = [
    comment("w1", "welcome", theo, "\"In the first part of Robinson Crusoe, at page one hundred and twenty-nine, you will find it thus written:\" Still my favorite opening I've written.", 0.15),
    comment("w2", "welcome", ines, "\"Welcome to my house! Enter freely and of your own will!\"", 0.1),
    comment("w3", "welcome", maya, "Betteredge is going to be everyone's favorite. I can feel it.", 0.08, "w1"),
    comment("p1", "pov", maya, "Halfway! The surprise of a second voice is half the fun.", 1.2),
    comment("p2", "pov", june, "Whatever lets you write the next page. You can always move it in revision.", 1.1),
    comment("p3", "pov", ines, "That's two votes for halfway. My outline is outnumbered.", 1.0, "p1"),
    comment("r1", "rejection", maya, "That folder is going to be so thick and so worth it.", 3.3),
    comment("r2", "rejection", ravi, "Chapter twelve is lucky to have you.", 3.2),
    comment("m1", "magic", maya, "The spreadsheet is for you. The story only needs the lever the character is holding.", 1.7),
    comment("m2", "magic", ravi, "Printing this and taping it above my desk.", 1.6, "m1"),
    comment("h1", "herring", theo, "The charming one. It's always the charming one, except when it isn't, which is why it works.", 1.0),
  ]
  // A thread counts its replies and was last busy when the newest came.
  for (const entry of threads) {
    const own = comments.filter((candidate) => candidate.threadId === entry.id)
    entry.commentCount = own.length
    if (own.length > 0) entry.lastActivityAt = own.map((candidate) => candidate.createdAt).sort().at(-1) ?? entry.lastActivityAt
  }
  // A reply that has replies under it counts them, as the server does.
  for (const entry of comments) entry.replyCount = comments.filter((candidate) => candidate.rootId === entry.id && candidate.id !== entry.id).length

  const awardDays = (index: number) => 3 + ((index * 5) % 40)
  const awards: BadgeAward[] = WRITERS.flatMap((writer) =>
    writer.badges.map((badgeId, index) => ({
      id: `${writer.id}:${badgeId}`,
      userId: writer.id,
      badgeId,
      earnedAt: clock.ago(awardDays(index + writer.handle.length)),
    })),
  )

  const activity: ActivityEvent[] = [
    { id: "demo_act_1", actorId: theo, kind: "badge", badgeId: "words-50k", cheers: [maya, ravi], createdAt: clock.ago(0, 7) },
    { id: "demo_act_2", actorId: maya, kind: "published", workId: WORK_IDS.orchard, cheers: [ines, june, theo], createdAt: clock.ago(6) },
    { id: "demo_act_3", actorId: ines, kind: "draft-complete", projectName: "Dracula", cheers: [maya, june], createdAt: clock.ago(9) },
    { id: "demo_act_4", actorId: ravi, kind: "badge", badgeId: "marathon", cheers: [sol], createdAt: clock.ago(2, 3) },
    { id: "demo_act_5", actorId: ines, kind: "joined", cheers: [], createdAt: clock.ago(12) },
    { id: "demo_act_6", actorId: ravi, kind: "published", workId: WORK_IDS.ceres, cheers: [theo, sol], createdAt: clock.ago(11) },
    { id: "demo_act_7", actorId: maya, kind: "badge", badgeId: "first-beta", cheers: [theo], createdAt: clock.ago(4, 2) },
    { id: "demo_act_8", actorId: theo, kind: "draft-complete", projectName: "The Moonstone", cheers: [maya, sol, ravi], createdAt: clock.ago(9, 5) },
  ]

  const notes: WorkNote[] = [
    { id: "demo_nte_1", workId: WORK_IDS.ferry, authorId: maya, body: "The old woman asking Jonathan if he knows what day it is. I read the rest with every candle in the house lit.", createdAt: clock.ago(17) },
    { id: "demo_nte_2", workId: WORK_IDS.ceres, authorId: theo, body: "\"The jerking sun became a streak of fire.\" Chills.", createdAt: clock.ago(10) },
    { id: "demo_nte_3", workId: WORK_IDS.orchard, authorId: ines, body: "A ship bound for the North Pole, and a sister at home waiting on every letter. Please keep going.", createdAt: clock.ago(5) },
  ]

  // A sprint together, a couple of hours out, with three going.
  const start = new Date(Math.ceil((now + 2 * 60 * 60 * 1000) / (30 * 60 * 1000)) * 30 * 60 * 1000).toISOString()
  const sprint: GroupEvent = {
    id: EVENT_ID,
    hostId: june,
    title: "Evening pages sprint",
    description: "Twenty-five minutes, cameras off, words on. Say hi in the thread after.",
    startsAt: start,
    minutes: 25,
    goingCount: 3,
    createdAt: clock.ago(1),
    cancelledAt: null,
  }
  const going: EventRsvp[] = [june, theo, maya].map((userId) => ({
    id: `${EVENT_ID}:${userId}`,
    eventId: EVENT_ID,
    userId,
    createdAt: clock.ago(0.8),
    words: null,
    finishedAt: null,
    remindedAt: null,
  }))

  const startPage: GroupPage = {
    id: "start-here",
    slug: "start-here",
    title: "Start here",
    body: "Welcome to the circle.\n\n- Introduce yourself in any thread. Tell us your strangest writing rule.\n- Put endings behind spoiler tags: >!like this!<\n- Ask before you borrow someone's lore.\n\n> Maps are optional. Wonder is not.",
    order: 1,
    createdAt: clock.ago(20),
    updatedAt: clock.ago(3),
    updatedBy: maya,
    revision: 1,
    history: [],
  }

  await db.putMany("users", users)
  for (const { project, ...base } of projectRecords) await storeNewProject(db, base, project)
  await db.putMany("published", works)
  await db.putMany("threads", threads)
  await db.putMany("threadComments", comments)
  await db.putMany("badgeAwards", awards)
  await db.putMany("activity", activity)
  await db.putMany("workNotes", notes)
  await db.put("groupEvents", sprint)
  await db.putMany("eventRsvps", going)
  await db.put("groupPages", startPage)
  await db.put("meta", { id: SEED_META_ID, version: SEED_VERSION, seededAt: new Date(now).toISOString() })
}

// Seeds the world once; asking again finds it there. Always readies the circle itself.
export async function ensureDemoWorld(db: CloudDb): Promise<void> {
  const meta = await db.get<{ id: string; version: number; seededAt?: string }>("meta", SEED_META_ID)
  if (meta?.version === SEED_VERSION) {
    await ensureForum(db)
    return
  }
  await seedDemoWorld(db)
}
