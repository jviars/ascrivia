// The demo world, for the community tests (scripts/community-check.ts): six fictional writers in one
// circle, with threads, replies, a sprint, a page and short original stories, so the checks have
// people to share with and write to. Everyone in a circle is a friend, so nothing here befriends
// anyone. Every record here uses a fixed id starting demo_, so seeding again (after a new SEED_VERSION)
// updates it in place.

import type { CloudDb } from "../lib/cloud/local-db"
import { storeNewProject } from "../lib/cloud/project-storage"
import type { ProjectRecord } from "../lib/cloud/projects"
import { getDefaultProjectSettings, normalizeProject, type QuillProject, type TreeNode } from "../lib/project-types"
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
export const SEED_VERSION = 5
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
    handle: "maya_writes",
    displayName: "Maya Okafor",
    pronouns: "she/her",
    bio: "Fantasy writer, orchard daughter, chronic re-outliner. Drafting a book about a girl who can hear what trees remember.",
    genres: ["Fantasy", "Literary"],
    avatarColor: "#3f6e5a",
    profile: {
      themeId: "forest",
      accent: "#2f6b4f",
      headingFont: "serif",
      blocks: ["about", "currently-writing", "badge-shelf", "published", "favorite-books", "favorite-line", "stats"],
      featuredBadges: ["published", "words-10k", "first-beta", "days-30"],
      favoriteBooks: [
        { title: "A Wizard of Earthsea", author: "Ursula K. Le Guin" },
        { title: "Piranesi", author: "Susanna Clarke" },
        { title: "Things Fall Apart", author: "Chinua Achebe" },
      ],
      favoriteLine: { text: "The orchard kept its own calendar, and it had never once asked us what day it was.", source: "The Salt Orchard, draft 3" },
      currentProjectId: "demo_prj_maya",
      currentGenre: "Fantasy",
    },
    badges: ["first-words", "first-chapter", "words-10k", "days-7", "days-30", "first-post", "shared-work", "first-beta", "published"],
  },
  {
    id: DEMO_IDS.theo,
    handle: "theo_inks",
    displayName: "Theo Lindqvist",
    pronouns: "he/him",
    bio: "Cozy mysteries with salt in them. Night-shift nurse, day-shift plotter. I will absolutely read your first chapter.",
    genres: ["Mystery", "Cozy"],
    avatarColor: "#4b5d8c",
    profile: {
      themeId: "midnight",
      accent: "#7fa6ff",
      headingFont: "typewriter",
      blocks: ["about", "currently-writing", "badge-shelf", "stats", "favorite-books"],
      featuredBadges: ["first-beta", "beta-25", "cheerleader", "draft-complete"],
      favoriteBooks: [
        { title: "The Thursday Murder Club", author: "Richard Osman" },
        { title: "The Moonstone", author: "Wilkie Collins" },
      ],
      currentProjectId: "demo_prj_theo",
      currentGenre: "Mystery",
    },
    badges: ["first-words", "first-chapter", "words-10k", "words-50k", "draft-complete", "days-7", "days-30", "first-post", "shared-work", "first-beta", "beta-25", "cheerleader", "first-sprint"],
  },
  {
    id: DEMO_IDS.ines,
    handle: "inesd",
    displayName: "Inês Duarte",
    pronouns: "she/they",
    bio: "Small romances in port towns. Lisbon → Providence. Collector of ferry schedules and second chances.",
    genres: ["Romance", "Contemporary"],
    avatarColor: "#8c4b6b",
    profile: {
      themeId: "rose",
      accent: "#a33a5f",
      headingFont: "script",
      blocks: ["about", "published", "badge-shelf", "favorite-line", "currently-writing"],
      featuredBadges: ["published", "kind-words"],
      favoriteLine: { text: "Every ferry is a promise that the other shore is still there.", source: "Letters to the Ferry" },
      currentProjectId: "demo_prj_ines",
      currentGenre: "Romance",
    },
    badges: ["first-words", "first-chapter", "words-10k", "draft-complete", "published", "days-7", "first-post", "kind-words"],
  },
  {
    id: DEMO_IDS.ravi,
    handle: "ravi_drafts",
    displayName: "Ravi Menon",
    pronouns: "he/him",
    bio: "Hard-ish science fiction about tired people in space. Engineer by day. Sprints at lunch.",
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
    handle: "junebug_writes",
    displayName: "June Park",
    pronouns: "they/them",
    bio: "Morning pages every day since 2019. Essays about kitchens, grandmothers, and the hour before anyone else is awake.",
    genres: ["Memoir", "Essays"],
    avatarColor: "#6b5a2f",
    profile: {
      themeId: "parchment",
      accent: "#8a5a2b",
      headingFont: "serif",
      blocks: ["about", "favorite-line", "published", "badge-shelf"],
      featuredBadges: ["days-100", "published"],
      favoriteLine: { text: "The kettle is the only clock in this house that tells the truth.", source: "The Kettle Hour" },
      currentProjectId: null,
      currentGenre: "Memoir",
    },
    badges: ["first-words", "days-7", "days-30", "days-100", "published", "first-post"],
  },
  {
    id: DEMO_IDS.sol,
    handle: "sol_arroyo",
    displayName: "Sol Arroyo",
    pronouns: "",
    bio: "Thrillers with short chapters and long shadows. Bring your twists, leave your clichés.",
    genres: ["Thriller", "Mystery"],
    avatarColor: "#7a4f9a",
    profile: {
      themeId: "ink",
      accent: "#5b3fa0",
      headingFont: "sans",
      blocks: ["about", "currently-writing", "badge-shelf"],
      featuredBadges: ["midnight-oil"],
      currentProjectId: "demo_prj_sol",
      currentGenre: "Thriller",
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
): QuillProject => {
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
      lastModified: clock.ago(2),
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

const THEO_CHAPTERS: DemoChapter[] = [
  {
    title: "The Keeper's Ledger",
    paragraphs: [
      "The lighthouse at Gull Point had not been lit in eleven years, which was why Agnes Wren noticed the ledger at all. Somebody had been writing in it. The last entry was dated Tuesday, in a careful hand she did not know: <em>Wind from the northeast. One boat, no lights. Counted twice.</em>",
      "She read the line three times standing in the doorway, rain finding its way down the back of her collar. Then she did what any retired schoolteacher would do. She checked the spelling, found nothing to correct, and became suspicious.",
      "Downstairs, the kettle she had brought from home began to tick as it cooled. Upstairs, the great lens turned a quarter inch in the wind, as if it had been waiting for somebody to look.",
    ],
  },
  {
    title: "Counted Twice",
    paragraphs: [
      "The harbormaster said there had been no boats on Tuesday. The fishmonger said there had been one, but it was nobody's. Mrs. Abernathy at the post office said Agnes ought to mind her own business, and then asked, very quietly, whether the ledger mentioned a red scarf.",
      "It did not. But the next morning, it did.",
      "<em>Red scarf on the jetty, 5:40 a.m. Tide going out. She did not look back.</em>",
      "Agnes closed the book, set her tea down on the windowsill, and took out her own notebook. If someone in Gull Point wanted a witness, they had found one who kept very good records.",
    ],
  },
  {
    title: "Low Tide",
    paragraphs: [
      "At low tide the jetty showed its old bones, green and sharp, and a set of footprints that went out toward the water and did not come back.",
      "Agnes measured them with the ruler she still kept in her coat. Size seven, she wrote. A woman's boot, or a small man who walked like he was apologizing. She photographed them with the phone her nephew had made her buy, then stood for a long time with the wind pulling at her hair.",
      "Behind her, up on the point, the lighthouse door creaked open by itself, and somebody inside began, very carefully, to write.",
    ],
  },
]

const MAYA_CHAPTERS: DemoChapter[] = [
  {
    title: "What the Trees Remember",
    paragraphs: [
      "The salt came up through the roots in the spring of the drowning year, and by summer every apple in the orchard tasted faintly of the sea. My mother said it was the drought. My grandmother said it was grief. I didn't say anything, because I could hear the trees, and they were saying something else entirely.",
      "They were saying <em>remember</em>. Not as a command. As a name, the way you'd call to a dog that had wandered too far from the house.",
      "I was eleven. I thought every child could hear trees, and that the others were simply too polite to mention it.",
    ],
  },
  {
    title: "The Orchard Calendar",
    paragraphs: [
      "The orchard kept its own calendar, and it had never once asked us what day it was. Blossom-week came when it came. Windfall-week came after the first storm, not before. My grandmother marked them on the kitchen wall in pencil, and when she died we painted over everything but that.",
      "That autumn the oldest tree, the one we called the Bishop, dropped every apple in a single night. In the morning they lay around his roots in a perfect ring, and each one, when I held it to my ear, was humming the same three notes.",
    ],
  },
]

const INES_CHAPTERS: DemoChapter[] = [
  {
    title: "The 7:15",
    paragraphs: [
      "Every morning at 7:15, the ferry left Cais do Sodré, and every morning Beatriz wrote a letter she did not send. She wrote them on the back of the timetable, which was free and printed on paper too nice for its purpose, and she folded them into the pocket of her coat until the pocket would not close.",
      "<em>Dear stranger in the green raincoat,</em> she wrote, <em>you read the same page of your book for three crossings in a row. I hope it was a good page.</em>",
      "On the fourth crossing, the stranger in the green raincoat turned the page.",
    ],
  },
  {
    title: "The Other Shore",
    paragraphs: [
      "It rained on the morning she finally sent one. Not sent, exactly. She left it on the bench where he always sat, weighed down with a pastel de nata in a paper bag, which she felt was the most honest postage available.",
      "He found it. She watched him find it, watched him read it, watched him laugh in a way that made the old man beside him laugh too, without knowing why.",
      "The next morning there was a letter on her seat. It was written on the back of the timetable. <em>Every ferry,</em> it began, <em>is a promise that the other shore is still there.</em>",
    ],
  },
]

const RAVI_CHAPTERS: DemoChapter[] = [
  {
    title: "Shift Change",
    paragraphs: [
      "On Ceres, night shift was a legal fiction. The sun came up every four and a half hours whether or not anyone was ready, and the mining consortium had decided, after a study nobody read, that the human body preferred a twelve-hour day it could pretend about.",
      "Priya pretended very well. She clocked in at 'night,' drank coffee that had been recycled more times than she had, and watched the drills chew through the dark on eighteen grainy monitors.",
      "At 03:12 station time, monitor eleven showed a drill that had stopped chewing. At 03:13, it showed a hand, pressed flat against the inside of the rock.",
    ],
  },
  {
    title: "Core Sample",
    paragraphs: [
      "The hand was not a hand. Geology said so, in a report written fast and signed by three tired people. It was a mineral formation, a coincidence of pressure and time, the kind of thing the human eye invents out of boredom.",
      "Priya read the report twice. Then she pulled up the drill telemetry, which nobody else had thought to check, and found that in the four seconds before it stopped, the drill had registered something it had never registered before.",
      "Warmth.",
    ],
  },
  {
    title: "Day Shift",
    paragraphs: [
      "She told her supervisor. Her supervisor told her to sleep. She slept, and dreamed of knocking, and woke to find a message waiting from an address that did not exist on any station directory: <em>Thank you for noticing.</em>",
      "Outside the viewport, the sun came up for the third time that day. Priya made more coffee. Somewhere under her feet, something patient had finally found a colleague who worked nights.",
    ],
  },
]

const JUNE_CHAPTERS: DemoChapter[] = [
  {
    title: "The Kettle Hour",
    paragraphs: [
      "In my grandmother's house the kettle was the only clock that told the truth. The microwave blinked 12:00 for a decade. The hall clock lost four minutes a week and was forgiven for it. But the kettle knew. When it sang, it was time for barley tea, and nothing else in the house could argue.",
      "I write in that hour now, the one before anyone else is awake. The kettle is electric and does not sing. I hum for it.",
    ],
  },
  {
    title: "Rice, Washed Three Times",
    paragraphs: [
      "She washed rice three times, never two, never four. The first water was for the field, she said. The second was for the hands that carried it. The third was for us. I asked once what happened if you only washed it twice, and she looked at me as if I had asked what happened if you only loved someone twice.",
      "I wash it three times. I don't know who the water is for anymore. I suspect that's the point.",
    ],
  },
]

const SOL_CHAPTERS: DemoChapter[] = [
  {
    title: "Thirty Seconds",
    paragraphs: [
      "The elevator stopped between the ninth and tenth floors, and the woman in the gray coat said, without looking up from her phone, \"You have thirty seconds to tell me why you're following me.\"",
      "Dana had rehearsed this. She had rehearsed it for six weeks. She opened her mouth and said, \"I like your coat,\" which was not in any draft.",
    ],
  },
]

/* ---------- seeding ------------------------------------------------------ */

const demoProjectRecord = (id: string, ownerId: string, project: QuillProject, clock: SeedClock, draftComplete = false): ProjectRecord => ({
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
  project: QuillProject,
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
    maya: buildDemoProject("maya", "The Salt Orchard", MAYA_CHAPTERS, clock, historyFor(clock, 26, 640)),
    theo: buildDemoProject("theo", "The Lighthouse Ledger", THEO_CHAPTERS, clock, historyFor(clock, 34, 900), 70000),
    ines: buildDemoProject("ines", "Letters to the Ferry", INES_CHAPTERS, clock, historyFor(clock, 12, 700), 40000),
    ravi: buildDemoProject("ravi", "Night Shift on Ceres", RAVI_CHAPTERS, clock, historyFor(clock, 15, 820), 90000),
    june: buildDemoProject("june", "The Kettle Hour", JUNE_CHAPTERS, clock, historyFor(clock, 60, 350), 30000),
    sol: buildDemoProject("sol", "Thirty Seconds", SOL_CHAPTERS, clock, historyFor(clock, 8, 500), 85000),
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
      blurb: "Every morning at 7:15 Beatriz writes a letter she never sends, until the stranger in the green raincoat turns the page.",
      genres: ["Romance", "Short story"],
      coverColor: "#a33a5f",
      hearts: [maya, june, theo],
      publishedDaysAgo: 18,
    }, clock),
    publishedFrom(WORK_IDS.ceres, ravi, "demo_prj_ravi", projects.ravi, {
      blurb: "On Ceres, night shift is a legal fiction. At 03:12, monitor eleven shows a hand pressed against the inside of the rock.",
      genres: ["Science Fiction", "Short story"],
      coverColor: "#1f5f7a",
      contentNotes: "Isolation, mild peril.",
      hearts: [sol, theo],
      publishedDaysAgo: 11,
    }, clock),
    publishedFrom(WORK_IDS.orchard, maya, "demo_prj_maya", projects.maya, {
      blurb: "The salt came up through the roots in the spring of the drowning year. An excerpt from a fantasy novel in progress.",
      genres: ["Fantasy"],
      coverColor: "#2f6b4f",
      mode: "excerpt",
      excerptChapters: 1,
      hearts: [ines, june, ravi, theo],
      publishedDaysAgo: 6,
    }, clock),
    publishedFrom(WORK_IDS.kettle, june, "demo_prj_june", projects.june, {
      blurb: "Two short essays about a grandmother's kitchen and the hour before anyone else is awake.",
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
    thread("welcome", maya, "Post a sentence you're proud of this week", "If you're new here: hi! I'll go first: \"The orchard kept its own calendar, and it had never once asked us what day it was.\"", 0.2, { pinned: true }),
    thread("chapter3", theo, "Finished chapter three on my break", "1,100 words of The Lighthouse Ledger, one suspicious postmistress, zero sleep. Worth it.", 0.6),
    thread("pov", ines, "Dual POV from the start, or let the second voice arrive halfway?", "Question for romance folks. My heart says halfway. My outline says chapter one.", 1.3),
    thread("sprint", ravi, "Lunch sprint: 25 minutes, 612 words", "The drill on Ceres is warm now and I don't know why yet, which is the best feeling.", 2.1),
    thread("rejection", sol, "Got a form rejection this morning", "Filed it in the folder I call \"proof I'm trying.\" Back to chapter twelve.", 3.4),
    thread("firstline", maya, "Does this first line make you want the second?", "\"The salt came up through the roots in the spring of the drowning year.\"", 4.2),
    thread("tools", theo, "The corkboard is the most underrated tool in this app", "I moved one chapter and the whole middle finally made sense.", 6.5),
    thread("kettle", june, "Kettle Hour is up in the library", "Two short essays. Thank you to everyone who read the rough versions.", 30),
    thread("magic", ravi, "How do you keep a magic system from turning into a spreadsheet?", "Mine has a spreadsheet. The spreadsheet has tabs.", 1.8),
    thread("moons", maya, "My rule for chapter one: explain it in one breath", "If I can't explain it to my nephew in *one breath*, it doesn't go in chapter one. It can go in chapter nine.\n\nWhat survives the cut:\n- what the character **wants**\n- what it costs\n- one strange detail\n\n> Everything else is a spreadsheet tab.\n\nAnd yes, >!the second moon is a ship!<.", 5, { pinned: true }),
    thread("pages1", june, "Day 1,412", "Three pages. Most of it was about a pigeon. That counts.", 0.4),
    thread("herring", sol, "What's the best red herring you've ever fallen for?", "If your reader guesses the herring is a herring, it's just a fish.", 1.1),
    thread("clues", theo, "Planting clues twelve chapters early", "It feels like hiding Easter eggs for a future me who has forgotten everything.", 7),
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
    comment("w1", "welcome", theo, "\"She checked the spelling, found nothing to correct, and became suspicious.\" Still my favorite line I've written this month.", 0.15),
    comment("w2", "welcome", ines, "\"Every ferry is a promise that the other shore is still there.\"", 0.1),
    comment("w3", "welcome", maya, "The postmistress is going to be everyone's favorite. I can feel it.", 0.08, "w1"),
    comment("p1", "pov", maya, "Halfway! The surprise of a second voice is half the fun.", 1.2),
    comment("p2", "pov", june, "Whatever lets you write the next page. You can always move it in revision.", 1.1),
    comment("p3", "pov", ines, "That's two votes for halfway. My outline is outnumbered.", 1.0, "p1"),
    comment("r1", "rejection", maya, "That folder is going to be so thick and so worth it.", 3.3),
    comment("r2", "rejection", ravi, "Chapter twelve is lucky to have you.", 3.2),
    comment("m1", "magic", maya, "The spreadsheet is for you. The story only needs the tab the character is standing in.", 1.7),
    comment("m2", "magic", ravi, "Printing this and taping it above my desk.", 1.6, "m1"),
    comment("h1", "herring", theo, "The vicar. It's always the vicar, except when it isn't, which is why it works.", 1.0),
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
    { id: "demo_act_3", actorId: ines, kind: "draft-complete", projectName: "Letters to the Ferry", cheers: [maya, june], createdAt: clock.ago(9) },
    { id: "demo_act_4", actorId: ravi, kind: "badge", badgeId: "marathon", cheers: [sol], createdAt: clock.ago(2, 3) },
    { id: "demo_act_5", actorId: ines, kind: "joined", cheers: [], createdAt: clock.ago(12) },
    { id: "demo_act_6", actorId: ravi, kind: "published", workId: WORK_IDS.ceres, cheers: [theo, sol], createdAt: clock.ago(11) },
    { id: "demo_act_7", actorId: maya, kind: "badge", badgeId: "first-beta", cheers: [theo], createdAt: clock.ago(4, 2) },
    { id: "demo_act_8", actorId: theo, kind: "draft-complete", projectName: "The Lighthouse Ledger", cheers: [maya, sol, ravi], createdAt: clock.ago(9, 5) },
  ]

  const notes: WorkNote[] = [
    { id: "demo_nte_1", workId: WORK_IDS.ferry, authorId: maya, body: "The pastel de nata as postage made me laugh out loud on the bus.", createdAt: clock.ago(17) },
    { id: "demo_nte_2", workId: WORK_IDS.ceres, authorId: theo, body: "\"Warmth.\" as its own paragraph. Chills.", createdAt: clock.ago(10) },
    { id: "demo_nte_3", workId: WORK_IDS.orchard, authorId: ines, body: "I need to know what the three notes are. Please keep going.", createdAt: clock.ago(5) },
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
