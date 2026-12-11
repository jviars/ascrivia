// Checks accounts, project storage, sharing permissions, badges, and the circle (its board, sprints,
// pages, invites and the people who look after it), in a world of fictional writers
// (scripts/demo-world.ts) who are all in one circle.
// Run with `npm run test:community`. Everything runs against an in-memory copy of the simulated server;
// `npm run test:community:postgres` runs the same checks against a real Postgres (scripts/test-database.ts).

import { createStoryEntity } from "../lib/story-bible"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createId, createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { createPostgresDb } from "../lib/cloud/postgres-db"
import { COMMUNITY_METHODS, SERVER_TROUBLE, SERVICE_METHODS } from "../lib/cloud/remote-protocol"
import { createAccountService, dispatchCloudCall, parseAdminIds } from "../lib/server/cloud-dispatch"
import { addToWritingRecord, EMPTY_ACTIVITY, summarizeWritingRecord, typedShare } from "../lib/writing-record"
import { createLocalProjectStore, ProjectStoreError } from "../lib/cloud/projects"
import { CommunityError } from "../lib/community/api"
import { BADGES, EMPTY_STATS, evaluateBadges, getBadge } from "../lib/community/badges"
import { countGenres, genreKey, rankByInterests } from "../lib/community/genres"
import { createLocalCommunityApi, toUserCard } from "../lib/community/local-api"
import { ensureForum, inviteProblem, redeemInvite } from "../lib/community/forum-setup"
import { announce, followersOf } from "../lib/community/forum-follows"
import {
  CIRCLE_ID,
  CIRCLE_SLUG,
  COMMENT_ROOT_PAGE,
  eventHref,
  HOUSE_USER_ID,
  INVITE_CODE_LENGTH,
  INVITE_DAYS,
  INVITE_USES,
  inviteHref,
  MAX_PINNED_THREADS,
  newKey,
  normalizeComment,
  normalizeThread,
  THREAD_PAGE_SIZE,
  threadHref,
} from "../lib/community/groups"
import { containsTerm, countLinks, extractMentions, parseRichText, toPlainText, type Block, type Inline } from "../lib/community/rich-text"
import { accentContrast, contrastRatio, MIN_ACCENT_CONTRAST, normalizeProfile, PACK_PROFILE_THEMES, profileEffect, profileFrameUrl, PROFILE_THEMES } from "../lib/community/profile"
import { cleanCircleName, DEFAULT_CIRCLE_NAME, SITE_ROLES, siteCan } from "../lib/community/site"
import { DEMO_IDS, ensureDemoWorld, EVENT_ID, SEED_VERSION, WORK_IDS } from "./demo-world"
import { buildShareBook, listShareableChapters } from "../lib/community/share-book"
import { combineWritingStats, projectWritingStats, writerHistory, writerTypedHistory } from "../lib/community/stats"
import { roomMembers } from "../lib/collab/access"
import { createCollabService } from "../lib/collab/service"
import { verifyTicket } from "../lib/collab/ticket"
import { cleanUserText, splitLinks } from "../lib/community/text"
import type { ActivityEvent, Challenge, Feedback, FeedbackInboxKind, Group, GroupInvite, GroupPage, PublishedWork, Submission, Thread, ThreadComment, User } from "../lib/community/types"
import { defaultFollowUp, submissionStats } from "../lib/submissions"
import { exportBook } from "../lib/server/book-export"
import { PDFDocument } from "pdf-lib"
import { deleteScheduledAccounts, purgeUnpublished } from "../lib/community/removal"
import { moveToTrash, restoreFromTrash } from "../lib/binder-trash"
import { readSigned, signValue, SIGNING_LABELS } from "../lib/signing"
import { describeBrowser, feedbackPath, feedbackSections, formatFeedbackEmail } from "../lib/support/feedback-email"
import { GITHUB_URL_MAX, githubIssueUrl } from "../lib/support/github-issue"
import { cleanProblemRequest, mergeProblem, PROBLEM_WRITERS_KEPT, problemId, problemKey } from "../lib/support/problems"
import { buildProjectFile, collectProjectFile, importProjectFile, loadProjectFile } from "../lib/project-io"
import { fingerprintProject } from "../lib/project-fingerprint"
import { createEmptyProject, normalizeProject, type AscriviaProject, type TreeNode } from "../lib/project-types"
import { READER_COVER_ID } from "../lib/reader-book"
import JSZip from "jszip"
import { openTestDatabase, testPrefix } from "./test-database"

const results: { name: string; error?: string }[] = []

// COMMUNITY_TEST_DB=postgres runs every check against a real Postgres (TEST_DATABASE_URL, brought up to
// date first: scripts/test-database.ts), each world under its own throwaway prefix that is cleared
// afterwards (`npm run test:community:postgres`).
const testSql = process.env.COMMUNITY_TEST_DB === "postgres" ? openTestDatabase() : null
const testDbs: CloudDb[] = []
const makeDb = (): CloudDb => {
  if (!testSql) return createMemoryDb()
  const db = createPostgresDb(testSql, { collectionPrefix: testPrefix() })
  testDbs.push(db)
  return db
}

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    // Where in this file it failed, so a long check says which line.
    const where = error instanceof Error ? (error.stack?.split("\n").find((line) => line.includes("community-check.ts"))?.trim() ?? "") : ""
    results.push({ name, error: `${error instanceof Error ? error.message : String(error)}${where ? `\n      ${where}` : ""}` })
  }
}

// One simulated server with a "browser" per writer, each signed in on its own. Seeded, it holds the
// demo world's circle; unseeded, only the circle itself and its own account.
const createWorld = async (seed = true) => {
  const db = makeDb()
  if (seed) await ensureDemoWorld(db)
  else await ensureForum(db)
  // Writers added here are owners of the circle, the way ASCRIVIA_ADMIN_IDS works on the server.
  const admins = new Set<string>()
  const as = (getUserId: () => string | null) => ({
    projects: createLocalProjectStore(db, getUserId),
    community: createLocalCommunityApi(db, getUserId, { isAdmin: (userId) => admins.has(userId), serverOwnerIds: () => Array.from(admins) }),
  })
  // A new account's first sign-in, the way the server makes its profile (lib/server/cloud-dispatch.ts).
  const signUp = async (displayName: string, handle: string) => {
    const user = await createAccountService(db, { userId: createId("usr"), displayName, handle, provisioned: true }).ensureProfile()
    return { id: user.id, ...as(() => user.id) }
  }
  const demo = (userId: string) => ({ id: userId, ...as(() => userId) })
  // A new account that is also an owner of the circle.
  const signUpOwner = async (displayName = "Root", handle = "root_admin") => {
    const writer = await signUp(displayName, handle)
    admins.add(writer.id)
    return writer
  }
  return { db, signUp, signUpOwner, demo, admins }
}

const projectWithChapters = (name: string, chapters: { title: string; html: string }[], extras: TreeNode[] = []): AscriviaProject => {
  const project = createEmptyProject(name)
  const documents: AscriviaProject["documents"] = {}
  const children: TreeNode[] = chapters.map((chapter, index) => {
    const docId = `doc-${index}`
    documents[docId] = { ...Object.values(project.documents)[0], content: chapter.html, wordCount: chapter.html.split(/\s+/).length }
    return { id: `chapter-${index}`, label: chapter.title, type: "folder", sectionType: "chapter", children: [{ id: docId, label: `Scene ${index}`, type: "document" }] }
  })
  for (const extra of extras) {
    documents[extra.id] = { ...Object.values(project.documents)[0], content: `<p>${extra.label} secret text</p>`, wordCount: 3 }
  }
  return normalizeProject({
    ...project,
    treeStructure: [{ id: "root", label: name, type: "folder", children: [...children, ...extras] }],
    documents,
  })
}

const expectError = async (run: () => Promise<unknown>, code: string) => {
  try {
    await run()
  } catch (error) {
    const actual = (error as { code?: string }).code
    assert.equal(actual, code, `expected ${code}, got ${actual}: ${(error as Error).message}`)
    return
  }
  assert.fail(`expected a ${code} error`)
}

async function main() {
  await test("ids made in the same millisecond still sort in the order they were made", () => {
    const ids = Array.from({ length: 500 }, () => createId("mod"))
    assert.deepEqual([...ids].sort(), ids)
    assert.equal(new Set(ids).size, ids.length)
  })

  /* ---------- project store ---------------------------------------------- */
  await test("a saved project reads back exactly as it was saved", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    const record = await writer.projects.create("Ada's Novel")
    const edited = normalizeProject({ ...record.project, metadata: { ...record.project.metadata, name: "Renamed" } })
    const saved = await writer.projects.save(record.id, edited, { baseRevision: record.revision })
    assert.equal(saved.revision, record.revision + 1)
    const readBack = await writer.projects.get(record.id)
    assert.equal(fingerprintProject(readBack.project), fingerprintProject(edited))
  })

  await test("a save based on an older revision is refused", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    const record = await writer.projects.create("Draft")
    await writer.projects.save(record.id, record.project, { baseRevision: record.revision })
    await expectError(() => writer.projects.save(record.id, record.project, { baseRevision: record.revision }), "conflict")
  })

  await test("projects belong to one account", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const record = await ada.projects.create("Private")
    await expectError(() => bo.projects.get(record.id), "forbidden")
    await expectError(() => bo.projects.save(record.id, record.project, { baseRevision: record.revision }), "forbidden")
    assert.equal((await bo.projects.list()).length, 0)
    assert.equal((await ada.projects.list()).length, 1)
  })

  await test("signed-out requests are refused", async () => {
    const db = makeDb()
    const store = createLocalProjectStore(db, () => null)
    await expectError(() => store.list(), "signed-out")
    assert.ok(new ProjectStoreError("signed-out", "x") instanceof Error)
  })

  await test("trash hides a project and restore brings it back", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    const record = await writer.projects.create("Draft")
    await writer.projects.trash(record.id)
    assert.equal((await writer.projects.list()).length, 0)
    assert.equal((await writer.projects.list({ trashed: true })).length, 1)
    await writer.projects.restore(record.id)
    assert.equal((await writer.projects.list()).length, 1)
  })

  await test(".ascrivia files round-trip, a second import becomes its own project, and nothing else is taken", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    const record = await writer.projects.create("Round Trip")
    const services = { projects: writer.projects, community: writer.community }
    const { file } = await collectProjectFile(services, record.id, record.project, record)
    const bytes = new Uint8Array(await (await buildProjectFile(file)).arrayBuffer())
    const loaded = await loadProjectFile(bytes)
    assert.equal(fingerprintProject(loaded.project), fingerprintProject(normalizeProject(record.project)))
    const first = await importProjectFile(services, bytes)
    const second = await importProjectFile(services, bytes)
    assert.notEqual(first.record.id, second.record.id)
    assert.notEqual(first.record.project.metadata.createdAt, second.record.project.metadata.createdAt)
    // A zip with only a project in it, and no ascrivia.json saying what it is, isn't an Ascrivia file.
    const bare = new JSZip()
    bare.file("project.json", JSON.stringify(record.project))
    const bareBytes = await bare.generateAsync({ type: "uint8array" })
    await assert.rejects(() => importProjectFile(services, bareBytes), /isn't an Ascrivia project file/)
    await assert.rejects(() => importProjectFile(services, new Uint8Array([1, 2, 3])), /isn't an Ascrivia project file/)
  })

  await test("a series moves to another circle in .ascrivia files and comes back as it was", async () => {
    // A 1x1 PNG, for the cover.
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"))
    const at = "2026-11-01T10:00:00.000Z"
    const sheet = (id: string, name: string) => ({ id, type: "character" as const, name, aliases: [], summary: `${name}, as the books have them.`, notes: "", createdAt: at, updatedAt: at })

    const here = await createWorld(false)
    const ada = await here.signUp("Ada", "ada")
    const book = projectWithChapters("The Salt Orchard", [{ title: "One", html: "<p>" + "word ".repeat(40) + "</p>" }])
    book.entities = { "ent-mira": sheet("ent-mira", "Mira") }
    book.settings.targetsSettings.dailyWordHistory = { "2026-10-30": 40 }
    const first = await ada.projects.importProject(book)
    const second = await ada.projects.importProject(projectWithChapters("The Salt Winter", [{ title: "One", html: "<p>Snow.</p>" }]))
    const series = await ada.projects.saveSeries({ name: "Salt", projectIds: [first.id, second.id] })
    await ada.projects.saveSeriesEntity(series.id, sheet("ent-gate", "The Gate"))
    await ada.projects.addSnapshots(first.id, [{ documentId: "doc-0", snapshot: { id: "s1", createdAt: at, contentHash: "h1", content: "<p>An earlier draft.</p>", wordCount: 3, trigger: "manual" } }])
    await ada.community.setDraftComplete(first.id, true)
    const cover = await ada.community.saveImage(new Blob([png], { type: "image/png" }), { width: 1, height: 1 }, "cover")
    await ada.projects.setCover(first.id, cover)

    const out = { projects: ada.projects, community: ada.community }
    const fileOf = async (projectId: string) => {
      const record = await ada.projects.get(projectId)
      const { file, missing } = await collectProjectFile(out, projectId, record.project, record)
      assert.deepEqual(missing, [])
      return { record, bytes: new Uint8Array(await (await buildProjectFile(file)).arrayBuffer()) }
    }
    const firstFile = await fileOf(first.id)
    const secondFile = await fileOf(second.id)

    // Another circle, with its own database, and the books brought in last one first.
    const there = await createWorld(false)
    const ada2 = await there.signUp("Ada", "ada")
    const into = { projects: ada2.projects, community: ada2.community }
    const secondThere = await importProjectFile(into, secondFile.bytes)
    const firstThere = await importProjectFile(into, firstFile.bytes)
    assert.deepEqual([firstThere.missing, secondThere.missing], [[], []])

    const moved = await ada2.projects.get(firstThere.record.id)
    assert.equal(fingerprintProject(moved.project), fingerprintProject(normalizeProject(firstFile.record.project)), "the writing, story bible and settings are the same")
    assert.equal(moved.project.entities["ent-mira"]?.name, "Mira")
    assert.deepEqual(moved.project.settings.targetsSettings.dailyWordHistory, { "2026-10-30": 40 })
    assert.equal(moved.draftCompleteAt, firstFile.record.draftCompleteAt)
    assert.equal(moved.importedWords, firstFile.record.importedWords)
    assert.equal((await ada2.projects.getSnapshot(moved.id, "doc-0", "s1"))?.content, "<p>An earlier draft.</p>")
    assert.ok(moved.coverMediaId)
    assert.deepEqual(new Uint8Array(await (await ada2.community.getImage(moved.coverMediaId!))!.arrayBuffer()), png)

    // Both books are in one series, in their order, with the series' story bible.
    const seriesThere = await ada2.projects.listSeries()
    assert.equal(seriesThere.length, 1)
    assert.equal(seriesThere[0].name, "Salt")
    assert.deepEqual(seriesThere[0].projectIds, [firstThere.record.id, secondThere.record.id])
    assert.equal(seriesThere[0].entities["ent-gate"]?.name, "The Gate")
  })

  await test("moving browser drafts keeps their identity and counts their earlier words once", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    const draft = projectWithChapters("Old Draft", [{ title: "One", html: "<p>" + "word ".repeat(300) + "</p>" }])
    draft.settings.targetsSettings.dailyWordHistory = { "2026-01-01": 100 }
    const moved = await writer.projects.importProject(draft, { keepIdentity: true })
    assert.equal(moved.project.metadata.createdAt, draft.metadata.createdAt)
    assert.ok(moved.importedWords >= 200)
    const stats = combineWritingStats([{ project: moved.project, importedWords: moved.importedWords }])
    assert.equal(stats.wordsWritten, 100 + moved.importedWords)
  })

  const DAY = 86_400_000
  const dayKey = (offset = 0) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10)
  const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ")
  // Moves an account's start a season back, as for a writer who has been in the circle a while.
  const startedLongAgo = async (db: CloudDb, userId: string) => {
    const user = await db.get<User>("users", userId)
    assert.ok(user)
    await db.put("users", { ...user, createdAt: new Date(Date.now() - 90 * DAY).toISOString() })
  }
  const ageAccount = async (db: CloudDb, userId: string, days: number) => {
    const user = await db.get<User>("users", userId)
    if (user) await db.put("users", { ...user, createdAt: new Date(Date.now() - days * DAY).toISOString() })
  }

  /* ---------- writing stats and badges ---------------------------------- */
  await test("deleting words never lowers words written", async () => {
    const project = projectWithChapters("Stats", [{ title: "One", html: "<p>one two three</p>" }])
    project.settings.targetsSettings.dailyWordHistory = { "2026-10-01": 500, "2026-10-02": 700 }
    const before = projectWritingStats(project).wordsWritten
    const trimmed = { ...project, documents: Object.fromEntries(Object.entries(project.documents).map(([id, doc]) => [id, { ...doc, wordCount: 0, content: "" }])) }
    assert.equal(projectWritingStats(trimmed).wordsWritten, before)
    assert.equal(before, 1200)
  })

  await test("days written counts distinct days across projects, not streaks", () => {
    const first = projectWithChapters("A", [])
    first.settings.targetsSettings.dailyWordHistory = { "2026-10-01": 10, "2026-10-05": 10 }
    const second = projectWithChapters("B", [])
    second.settings.targetsSettings.dailyWordHistory = { "2026-10-05": 10, "2026-10-09": 10, "2026-10-10": 0 }
    assert.equal(combineWritingStats([{ project: first }, { project: second }]).daysWritten, 3)
  })

  await test("the longest chapter counts manuscript words and skips notes", () => {
    const project = projectWithChapters(
      "Chapters",
      [
        { title: "Short", html: "<p>" + "a ".repeat(200) + "</p>" },
        { title: "Long", html: "<p>" + "b ".repeat(1200) + "</p>" },
      ],
      [{ id: "notes-1", label: "Notes", type: "document", sectionType: "notes" }],
    )
    assert.ok(projectWritingStats(project).largestChapterWords >= 1200)
  })

  await test("badges unlock from stats and every badge is reachable", () => {
    assert.deepEqual(evaluateBadges(EMPTY_STATS), [])
    const earned = evaluateBadges({ ...EMPTY_STATS, typedWords: 150, typedDays: 7 })
    assert.ok(earned.includes("first-words"))
    assert.ok(earned.includes("days-7"))
    assert.ok(!earned.includes("words-10k"))
    // Words written but not typed here (pasted, imported) earn nothing.
    assert.deepEqual(evaluateBadges({ ...EMPTY_STATS, wordsWritten: 100_000, daysWritten: 100, largestChapterWords: 5000 }), [])
    const ids = new Set<string>()
    for (const badge of BADGES) {
      assert.ok(!ids.has(badge.id), `duplicate badge ${badge.id}`)
      ids.add(badge.id)
      assert.ok(badge.progress(EMPTY_STATS).target > 0)
    }
    assert.ok(BADGES.length >= 24)
  })

  await test("syncing badges awards new ones once and posts them to the feed", async () => {
    const world = await createWorld()
    const writer = await world.signUp("Ada", "ada")
    const record = await writer.projects.create("Words")
    const project = { ...record.project }
    project.settings = {
      ...project.settings,
      targetsSettings: {
        ...project.settings.targetsSettings,
        dailyWordHistory: { "2026-10-07": 150 },
        writingRecord: { "2026-10-07": { typed: 150, broughtIn: 0, sessions: 1, minutes: 12 } },
      },
    }
    await writer.projects.save(record.id, project, { baseRevision: record.revision })
    const first = await writer.community.syncBadges()
    assert.ok(first.some((award) => award.badgeId === "first-words"))
    assert.deepEqual(await writer.community.syncBadges(), [])
    const activity = await writer.community.listActivity()
    assert.ok(activity.some((entry) => entry.event.kind === "badge" && entry.event.badgeId === "first-words"))
  })

  await test("the circle's own account can't be blocked, shared with or found among its members", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    await assert.rejects(() => ada.community.block(HOUSE_USER_ID), /can't be blocked/)
    assert.ok(!(await ada.community.listCircleMembers()).some((member) => member.user.id === HOUSE_USER_ID))
    assert.ok(!(await ada.community.suggestMentions("ascri")).some((card) => card.id === HOUSE_USER_ID))
    const record = await ada.projects.create("Private")
    assert.ok(!(await ada.community.getShareSettings(record.id)).friends.some((card) => card.id === HOUSE_USER_ID))
    await expectError(() => ada.community.saveShare(record.id, { grants: [{ userId: HOUSE_USER_ID, role: "reader" }], chapterIds: null }), "invalid")
  })

  /* ---------- sharing ----------------------------------------------------- */

  const setUpShare = async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const maya = world.demo(DEMO_IDS.maya)
    const ravi = world.demo(DEMO_IDS.ravi)
    const record = await ada.projects.create("Shared Book")
    const project = projectWithChapters(
      "Shared Book",
      [
        { title: "Chapter One", html: "<p>The first chapter.</p>" },
        { title: "Chapter Two", html: "<p>The second chapter.</p>" },
      ],
      [
        { id: "notes-1", label: "Plot notes", type: "document", sectionType: "notes" },
        { id: "research-1", label: "Research", type: "document", sectionType: "research" },
      ],
    )
    const saved = await ada.projects.save(record.id, project, { baseRevision: record.revision })
    return { world, ada, maya, ravi, record: saved }
  }

  await test("friends on a share read the latest saved version, without notes or research", async () => {
    const { ada, maya, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
    assert.ok(share)
    const opened = await maya.community.openShare(share.id)
    const text = opened.book.chapters.map((chapter) => chapter.html).join(" ")
    assert.ok(text.includes("The first chapter."))
    assert.ok(!text.includes("secret text"), "notes and research stay private")

    const edited = projectWithChapters("Shared Book", [
      { title: "Chapter One", html: "<p>A rewritten first chapter.</p>" },
      { title: "Chapter Two", html: "<p>The second chapter.</p>" },
    ])
    await ada.projects.save(record.id, edited, { baseRevision: record.revision })
    const reopened = await maya.community.openShare(share.id)
    assert.ok(reopened.book.chapters.some((chapter) => chapter.html.includes("A rewritten first chapter.")))
  })

  await test("people not on a share can't open it", async () => {
    const { ada, ravi, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "reader" }], chapterIds: null })
    assert.ok(share)
    await expectError(() => ravi.community.openShare(share.id), "forbidden")
  })

  await test("anyone in the circle can be added to a share, nobody outside it, and co-writing waits for real accounts", async () => {
    const { ada, ravi, record } = await setUpShare()
    // Ravi was never asked to be Ada's friend: being in the circle is enough.
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.ravi, role: "reader" }, { userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
    assert.ok(share)
    assert.equal(share.grants.length, 2)
    assert.equal((await ravi.community.openShare(share.id)).role, "reader")
    await expectError(() => ada.community.saveShare(record.id, { grants: [{ userId: "usr_stranger", role: "reader" }], chapterIds: null }), "invalid")
    await expectError(() => ada.community.saveShare(record.id, { grants: [{ userId: ada.id, role: "reader" }], chapterIds: null }), "invalid")
    await expectError(() => ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "co-writer" }], chapterIds: null }), "invalid")
    const shelf = await ravi.community.listSharedWithMe()
    assert.deepEqual(shelf.map((view) => [view.owner.id, view.projectName, view.role]), [[ada.id, "Shared Book", "reader"]])
    assert.ok((await ravi.community.listNotifications()).some((view) => view.notification.kind === "share-granted" && view.actor.id === ada.id))
  })

  await test("a notification taken from Lucy is read on every device, and only the writer's own can be marked", async () => {
    const { ada, ravi, record } = await setUpShare()
    await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.ravi, role: "reader" }], chapterIds: null })
    const unread = async () => (await ravi.community.listNotifications()).filter((view) => !view.notification.read).map((view) => view.notification.id)
    const before = await unread()
    assert.ok(before.length >= 1)
    const [taken, ...rest] = before
    // Someone else's id does nothing; their own marks only that one.
    await ada.community.markNotificationsRead([taken])
    assert.deepEqual(await unread(), before)
    await ravi.community.markNotificationsRead([taken])
    assert.deepEqual(await unread(), rest)
    await expectError(() => ravi.community.markNotificationsRead("all" as never), "invalid")
  })

  await test("everyone in the circle is a friend, except anyone who blocked or was blocked, was paused, or is leaving", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const root = await world.signUpOwner()
    const record = await ada.projects.create("Friends Book")
    const friendIds = async () => (await ada.community.getShareSettings(record.id)).friends.map((card) => card.id).sort()
    const everyone = [...Object.values(DEMO_IDS), root.id].sort()
    assert.deepEqual(await friendIds(), everyone, "the whole circle, without Ada and without the circle's own account")

    // Blocking works both ways.
    await ada.community.block(DEMO_IDS.maya)
    assert.ok(!(await friendIds()).includes(DEMO_IDS.maya))
    await world.demo(DEMO_IDS.theo).community.block(ada.id)
    assert.ok(!(await friendIds()).includes(DEMO_IDS.theo))
    await ada.community.unblock(DEMO_IDS.maya)
    assert.ok((await friendIds()).includes(DEMO_IDS.maya))

    // A paused account and one being deleted are not offered as friends.
    await root.community.suspendWriter(DEMO_IDS.sol, { reason: "Spam", days: 3 })
    await world.demo(DEMO_IDS.june).community.deleteMyAccount("thoreau")
    const remaining = await friendIds()
    assert.ok(!remaining.includes(DEMO_IDS.sol) && !remaining.includes(DEMO_IDS.june))
    assert.deepEqual(remaining, [DEMO_IDS.ines, DEMO_IDS.maya, DEMO_IDS.ravi, root.id].sort())
    await expectError(() => ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.sol, role: "reader" }], chapterIds: null }), "invalid")

    // Someone already on a share keeps their place if they're paused afterwards.
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.ravi, role: "reader" }], chapterIds: null })
    assert.ok(share)
    await root.community.suspendWriter(DEMO_IDS.ravi, { reason: "Cooling off", days: 1 })
    assert.equal((await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.ravi, role: "reader" }], chapterIds: null }))?.grants.length, 1)
  })

  await test("cheers and the circle's news follow the same friends, and count toward Cheerleader", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const feed = await ada.community.listActivity()
    const ravisEvent = feed.find((entry) => entry.actor.id === DEMO_IDS.ravi)
    assert.ok(ravisEvent, "everyone's news shows, with nobody to befriend first")
    assert.ok(feed.every((entry, index) => index === 0 || feed[index - 1].event.createdAt >= entry.event.createdAt), "newest first")
    assert.equal(ravisEvent.canCheer, true)
    assert.equal(await ada.community.toggleCheer(ravisEvent.event.id), true)
    assert.equal((await ada.community.getMyStats()).cheersGiven, 1)
    assert.ok((await world.demo(DEMO_IDS.ravi).community.listNotifications()).some((view) => view.notification.kind === "cheer" && view.actor.id === ada.id))
    assert.equal(await ada.community.toggleCheer(ravisEvent.event.id), false, "cheering again takes it back")
    assert.equal((await ada.community.getMyStats()).cheersGiven, 0)

    // Nobody cheers for themselves, or for someone who blocked them or whom they blocked.
    const bo = await world.signUp("Bo", "bo_reads")
    await world.db.put("activity", { id: "act_bo", actorId: bo.id, kind: "joined", cheers: [], createdAt: new Date().toISOString() } satisfies ActivityEvent)
    await expectError(() => bo.community.toggleCheer("act_bo"), "invalid")
    await bo.community.block(ada.id)
    assert.ok(!(await ada.community.listActivity()).some((entry) => entry.actor.id === bo.id), "a blocked writer's news stays out of the feed")
    await expectError(() => ada.community.toggleCheer("act_bo"), "forbidden")

    // Ten cheers earn Cheerleader.
    const events: ActivityEvent[] = Array.from({ length: 10 }, (_, index) => ({ id: `act_more_${index}`, actorId: DEMO_IDS.maya, kind: "joined", cheers: [], createdAt: new Date(Date.now() + index).toISOString() }))
    await world.db.putMany("activity", events)
    for (const event of events) await ada.community.toggleCheer(event.id)
    assert.equal((await ada.community.getMyStats()).cheersGiven, 10)
    assert.ok((await ada.community.syncBadges()).some((award) => award.badgeId === "cheerleader"))
  })

  await test("revoking a grant ends access", async () => {
    const { ada, maya, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "reader" }], chapterIds: null })
    assert.ok(share)
    await ada.community.saveShare(record.id, { grants: [], chapterIds: null })
    await expectError(() => maya.community.openShare(share.id), "not-found")
  })

  await test("blocking removes access in both directions", async () => {
    const { ada, maya, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "reader" }], chapterIds: null })
    assert.ok(share)
    await maya.community.block((await ada.community.getMe()).id)
    await expectError(() => maya.community.openShare(share.id), "not-found")
    assert.equal(await ada.community.getProfile("mary_shelley"), null)
    const threads = await ada.community.listThreads({})
    assert.ok(threads.items.length > 0)
    assert.ok(!threads.items.some((view) => view.thread.authorId === DEMO_IDS.maya), "a blocker's threads stay out of the feed")
  })

  await test("a share can be narrowed to chosen chapters", async () => {
    const { ada, maya, record } = await setUpShare()
    const chapters = listShareableChapters(record.project)
    assert.equal(chapters.length, 2)
    const share = await ada.community.saveShare(record.id, {
      grants: [{ userId: DEMO_IDS.maya, role: "reader" }],
      chapterIds: [chapters[1].id],
    })
    assert.ok(share)
    const opened = await maya.community.openShare(share.id)
    const titles = opened.book.chapters.filter((chapter) => chapter.id !== READER_COVER_ID).map((chapter) => chapter.title)
    assert.deepEqual(titles, ["Chapter Two"])
  })

  await test("commenters can comment, readers can't, and the writer sees every comment", async () => {
    const { ada, maya, world, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
    assert.ok(share)
    const chapter = listShareableChapters(record.project)[0]
    await maya.community.addReaderComment(share.id, { chapterId: chapter.id, quote: "first chapter", text: "Love this opening." })
    const comments = await ada.community.listProjectComments(record.id)
    assert.equal(comments.length, 1)
    assert.equal(comments[0].author.id, DEMO_IDS.maya)

    await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "reader" }], chapterIds: null })
    await expectError(() => maya.community.addReaderComment(share.id, { chapterId: chapter.id, quote: "", text: "Hi" }), "forbidden")
    const theo = world.demo(DEMO_IDS.theo)
    await expectError(() => theo.community.listProjectComments(record.id), "forbidden")
  })

  /* ---------- writing together ------------------------------------------- */

  const ROOM_SECRET = "community-check-room-secret"
  // A writer's services as Ascrivia's server runs them, where writing rooms exist.
  const onServer = (db: CloudDb, userId: string) => ({
    projects: createLocalProjectStore(db, () => userId),
    community: createLocalCommunityApi(db, () => userId, { coWriting: true }),
    collab: createCollabService(db, () => userId, ROOM_SECRET),
  })

  const setUpCoWriting = async () => {
    const shared = await setUpShare()
    const owner = onServer(shared.world.db, shared.ada.id)
    const maya = onServer(shared.world.db, DEMO_IDS.maya)
    const ravi = onServer(shared.world.db, DEMO_IDS.ravi)
    await owner.community.saveShare(shared.record.id, { grants: [{ userId: DEMO_IDS.maya, role: "co-writer" }], chapterIds: null })
    return { ...shared, owner, maya, ravi }
  }

  await test("a co-writer can open and save the project, but only its owner renames, trashes, covers or shares it", async () => {
    const { ada, owner, maya, ravi, record } = await setUpCoWriting()
    const opened = await maya.projects.get(record.id)
    const saved = await maya.projects.save(record.id, opened.project, { baseRevision: opened.revision })
    assert.equal(saved.ownerId, ada.id, "the project still belongs to its owner")
    await expectError(() => maya.projects.rename(record.id, "Mine now"), "forbidden")
    await expectError(() => maya.projects.trash(record.id), "forbidden")
    await expectError(() => maya.projects.setCover(record.id, null), "forbidden")
    await expectError(() => maya.community.saveShare(record.id, { grants: [], chapterIds: null }), "forbidden")
    await expectError(() => ravi.projects.get(record.id), "forbidden")
    assert.equal((await maya.projects.list()).some((summary) => summary.id === record.id), false, "it stays off the co-writer's own shelf")
    // Readers' notes are for everyone writing the book.
    await maya.community.listProjectComments(record.id)
    // As a reader again, the project itself is closed to them.
    await owner.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "reader" }], chapterIds: null })
    await expectError(() => maya.projects.get(record.id), "forbidden")
  })

  await test("a co-writer finds the project in Shared with you and gets a ticket into its room", async () => {
    const { owner, maya, record } = await setUpCoWriting()
    const entry = (await maya.community.listSharedWithMe()).find((view) => view.projectId === record.id)
    assert.ok(entry, "the co-written project is on the shelf with its project id")
    assert.equal(entry.role, "co-writer")
    const notifications = await maya.community.listNotifications()
    assert.ok(notifications.some((view) => view.notification.kind === "co-writer-granted" && view.notification.targetId === record.id))

    const access = await maya.collab.openRoom(record.id)
    assert.ok(access.together)
    assert.equal(access.role, "co-writer")
    const ticket = await verifyTicket(access.ticket, ROOM_SECRET)
    assert.equal(ticket?.room, record.id)
    assert.equal(ticket?.user.id, DEMO_IDS.maya)
    assert.equal(ticket?.user.role, "co-writer")
    assert.match(ticket?.user.color ?? "", /^#[0-9a-f]{6}$/i)
    const ownerAccess = await owner.collab.openRoom(record.id)
    assert.ok(ownerAccess.together && ownerAccess.role === "owner")
  })

  await test("a project nobody else writes in is written alone, without a room", async () => {
    const { ada, record, world } = await setUpShare()
    const owner = onServer(world.db, ada.id)
    assert.deepEqual(await owner.collab.openRoom(record.id), { together: false, role: "owner" })
    await owner.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
    assert.equal((await owner.collab.openRoom(record.id)).together, false, "readers don't make a room")
    await expectError(() => onServer(world.db, DEMO_IDS.maya).collab.openRoom(record.id), "forbidden")
  })

  await test("blocking a co-writer ends their access, and the room's list of who may stay", async () => {
    const { world, owner, maya, record } = await setUpCoWriting()
    assert.deepEqual((await roomMembers(world.db, record.id))?.coWriters, [DEMO_IDS.maya])
    await owner.community.block(DEMO_IDS.maya)
    await expectError(() => maya.projects.get(record.id), "forbidden")
    await expectError(() => maya.collab.openRoom(record.id), "forbidden")
    assert.deepEqual((await roomMembers(world.db, record.id))?.coWriters, [])
  })

  await test("words written together are credited to whoever wrote them", async () => {
    const { owner, maya, record } = await setUpCoWriting()
    const before = { owner: (await owner.community.getMyStats()).wordsWritten, maya: (await maya.community.getMyStats()).wordsWritten }
    const current = await owner.projects.get(record.id)
    const project = structuredClone(current.project)
    project.settings.targetsSettings.dailyWordHistory = { "2026-10-07": 100, "2026-10-08": 40 }
    project.settings.targetsSettings.wordsByWriter = { [DEMO_IDS.maya]: { "2026-10-07": 30 } }
    await owner.projects.save(record.id, project, { baseRevision: current.revision })

    assert.deepEqual(writerHistory(project, { id: "owner", owns: true }), { "2026-10-07": 70, "2026-10-08": 40 })
    assert.deepEqual(writerHistory(project, { id: DEMO_IDS.maya, owns: false }), { "2026-10-07": 30 })
    const after = { owner: (await owner.community.getMyStats()).wordsWritten, maya: (await maya.community.getMyStats()).wordsWritten }
    assert.equal(after.owner - before.owner, 110)
    assert.equal(after.maya - before.maya, 30)
  })

  await test("words typed together are credited to whoever typed them, for keepsakes", async () => {
    const { owner, maya, record } = await setUpCoWriting()
    const current = await owner.projects.get(record.id)
    const project = structuredClone(current.project)
    project.settings.targetsSettings.dailyWordHistory = { "2026-10-07": 300 }
    project.settings.targetsSettings.wordsByWriter = { [DEMO_IDS.maya]: { "2026-10-07": 200 } }
    // Of Maya's 200 words, 50 were typed; the owner typed 90 of theirs and pasted the rest.
    project.settings.targetsSettings.writingRecord = { "2026-10-07": { typed: 140, broughtIn: 160, sessions: 2, minutes: 20 } }
    project.settings.targetsSettings.typedByWriter = { [DEMO_IDS.maya]: { "2026-10-07": 50 } }
    await owner.projects.save(record.id, project, { baseRevision: current.revision })
    assert.deepEqual(writerTypedHistory(project, { id: "owner", owns: true }), { "2026-10-07": 90 })
    assert.deepEqual(writerTypedHistory(project, { id: DEMO_IDS.maya, owns: false }), { "2026-10-07": 50 })
    const mayaStats = await maya.community.getMyStats()
    const ownerStats = await owner.community.getMyStats()
    assert.ok(mayaStats.typedWords >= 50)
    assert.equal(ownerStats.typedWords, 90)
    assert.ok(ownerStats.wordsWritten >= 100, "profiles still count every word")
  })

  await test("the server only offers co-writing where it can sign room tickets", async () => {
    const { world, ada, record } = await setUpShare()
    const identity = { userId: ada.id, displayName: "Ada", handle: "ada" }
    const call = { service: "community", method: "saveShare", args: [record.id, { grants: [{ userId: DEMO_IDS.maya, role: "co-writer" }], chapterIds: null }] }
    const without = await dispatchCloudCall(call, { db: world.db, identity })
    assert.equal(without.ok, false)
    const withRooms = await dispatchCloudCall(call, { db: world.db, identity, collabSecret: ROOM_SECRET })
    assert.equal(withRooms.ok, true)
    const room = await dispatchCloudCall({ service: "collab", method: "openRoom", args: [record.id] }, { db: world.db, identity, collabSecret: ROOM_SECRET })
    assert.ok(room.ok && (room.value as { together: boolean }).together)
  })

  /* ---------- publishing --------------------------------------------------- */
  await test("an excerpt publishes only its first chapters, and edits stay private until an update", async () => {
    const { ada, maya, record } = await setUpShare()
    const work = await ada.community.publish(record.id, {
      title: "Shared Book",
      blurb: "A test.",
      genres: ["Fantasy"],
      contentNotes: "",
      coverColor: "#4b5d8c",
      coverMediaId: null,
      mode: "excerpt",
      excerptChapters: 1,
    })
    assert.equal(work.chapters.filter((chapter) => chapter.kind === "chapter").length, 1)
    const library = await maya.community.listLibrary()
    assert.ok(library.some((entry) => entry.id === work.id))
    assert.equal(library.find((entry) => entry.id === work.id)?.series, undefined, "a book in no series says none")
    const first = await ada.projects.create("Book One")
    await ada.projects.saveSeries({ name: "The Shared Books", projectIds: [first.id, record.id] })
    const listed = (await maya.community.listLibrary()).find((entry) => entry.id === work.id)
    assert.deepEqual([listed?.series, listed?.seriesIndex], ["The Shared Books", 2], "a published book says its series and its place in it, for the Library to bundle")

    const edited = projectWithChapters("Shared Book", [{ title: "Chapter One", html: "<p>Secret revision.</p>" }])
    await ada.projects.save(record.id, edited, { baseRevision: record.revision })
    const detail = await maya.community.getWork(work.id)
    assert.ok(detail && !detail.work.chapters.some((chapter) => chapter.html.includes("Secret revision.")))
  })

  await test("unlisted books stay out of the library but open by link", async () => {
    const { ada, maya, record } = await setUpShare()
    const work = await ada.community.publish(record.id, {
      title: "Quiet Book",
      blurb: "",
      genres: [],
      contentNotes: "",
      coverColor: "#4b5d8c",
      coverMediaId: null,
      mode: "unlisted",
      excerptChapters: 1,
    })
    assert.ok(!(await maya.community.listLibrary()).some((entry) => entry.id === work.id))
    assert.ok(await maya.community.getWork(work.id))
  })

  const publishInput = (overrides: Partial<Parameters<ReturnType<typeof createLocalCommunityApi>["publish"]>[1]> = {}) => ({
    title: "Shared Book",
    blurb: "",
    genres: ["Fantasy"],
    contentNotes: "",
    coverColor: "#4b5d8c",
    coverMediaId: null,
    mode: "full" as const,
    excerptChapters: 1,
    ...overrides,
  })

  await test("the Library is the circle's shelf: newest first, by genre, without blocked writers' books", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const shelf = await ada.community.listLibrary()
    assert.deepEqual(shelf.map((work) => work.id), [WORK_IDS.orchard, WORK_IDS.ceres, WORK_IDS.ferry, WORK_IDS.kettle])
    assert.equal(shelf[0].heartCount, 4)
    assert.equal(shelf[0].hearted, false)
    assert.equal(shelf[0].author.handle, "mary_shelley")
    assert.deepEqual((await ada.community.listLibrary({ genre: "sci-fi" })).map((work) => work.id), [WORK_IDS.ceres], "genres match loosely")
    assert.deepEqual((await ada.community.listLibrary({ genre: "horrors" })).map((work) => work.id), [WORK_IDS.orchard, WORK_IDS.ferry])
    await ada.community.block(DEMO_IDS.ines)
    assert.ok(!(await ada.community.listLibrary()).some((work) => work.id === WORK_IDS.ferry), "a blocked writer's books are out of sight")
    assert.equal(await ada.community.getWork(WORK_IDS.ferry), null)
    await world.demo(DEMO_IDS.ravi).community.block(ada.id)
    assert.ok(!(await ada.community.listLibrary()).some((work) => work.id === WORK_IDS.ceres), "and so are those of a writer who blocked you")
  })

  await test("a book's genres are tidied: one of each however it's spelled, none that are only punctuation", async () => {
    const { ada, record } = await setUpShare()
    const messy = await ada.community.publish(record.id, publishInput({ genres: ["Fantasy", "fantasy", " FANTASY ", "!!!", "Sci-Fi", "science  fiction", "Horror"] }))
    assert.deepEqual(messy.genres, ["Fantasy", "Sci-Fi", "Horror"])
  })

  await test("readers heart books and leave notes; the writer, the note's writer and the owner can delete a note", async () => {
    const { world, ada, maya, ravi, record } = await setUpShare()
    const root = await world.signUpOwner()
    const work = await ada.community.publish(record.id, publishInput())
    assert.equal(await maya.community.toggleWorkHeart(work.id), true)
    assert.equal((await ravi.community.getWork(work.id))?.heartCount, 1)
    assert.equal((await maya.community.getWork(work.id))?.hearted, true)
    assert.equal(await maya.community.toggleWorkHeart(work.id), false)
    assert.equal((await maya.community.getWork(work.id))?.heartCount, 0)

    await expectError(() => maya.community.addWorkNote(work.id, "   "), "invalid")
    const note = await maya.community.addWorkNote(work.id, "Loved the second chapter.")
    assert.ok((await ada.community.listNotifications()).some((view) => view.notification.kind === "work-note" && view.notification.targetId === work.id))
    const seen = await ravi.community.getWork(work.id)
    assert.equal(seen?.notes[0].canDelete, false)
    assert.equal((await maya.community.getWork(work.id))?.notes[0].canDelete, true)
    assert.equal((await ada.community.getWork(work.id))?.notes[0].canDelete, true, "the book's writer")
    assert.equal((await root.community.getWork(work.id))?.notes[0].canDelete, true, "the circle's owner")
    assert.equal(seen?.canRemove, false)
    assert.equal((await root.community.getWork(work.id))?.canRemove, true)
    await expectError(() => ravi.community.deleteWorkNote(note.id), "forbidden")
    await root.community.deleteWorkNote(note.id)
    assert.equal((await ada.community.getWork(work.id))?.notes.length, 0)
    const again = await maya.community.addWorkNote(work.id, "Another.")
    await ada.community.deleteWorkNote(again.id)
    assert.equal(await world.db.get("workNotes", again.id), null)

    // Blocked readers can't heart or note a book they can no longer see.
    await maya.community.block(ada.id)
    await expectError(() => maya.community.toggleWorkHeart(work.id), "not-found")
    await expectError(() => maya.community.addWorkNote(work.id, "Hello?"), "not-found")
  })

  await test("genre matching is loose about spelling but never matches empty genres", () => {
    assert.equal(genreKey("Sci-Fi"), genreKey("science fiction"))
    assert.equal(genreKey("YA"), genreKey("Young Adult"))
    assert.equal(genreKey("Short Stories"), genreKey("short story"))
    assert.equal(genreKey("Essays"), genreKey("essay"))
    assert.equal(genreKey("Fantasía"), genreKey("fantasia"))
    assert.equal(genreKey("Literary"), genreKey("Literary Fiction"))
    assert.equal(genreKey("!!! ---"), "")
    assert.notEqual(genreKey("ファンタジー"), "")
    assert.notEqual(genreKey("Romance"), genreKey("Romantasy"))
    const books = [
      { id: "a", genres: ["!!!"], heartCount: 0, hearted: false, updatedAt: "2026-10-01T00:00:00.000Z" },
      { id: "b", genres: ["Fantasy", "fantasy"], heartCount: 0, hearted: false, updatedAt: "2026-10-01T00:00:00.000Z" },
      { id: "c", genres: ["Fantasy", "Mystery"], heartCount: 0, hearted: false, updatedAt: "2026-09-01T00:00:00.000Z" },
      { id: "d", genres: ["Fantasy"], heartCount: 50, hearted: true, updatedAt: "2026-10-01T00:00:00.000Z" },
    ]
    assert.deepEqual(rankByInterests(books, ["!!!"]), [])
    const ranked = rankByInterests(books, ["fantasy", "mystery"], Date.parse("2026-10-08T00:00:00.000Z"))
    assert.deepEqual(ranked.map((entry) => entry.item.id), ["c", "b", "d"], "more matches first, already-hearted books later")
    assert.deepEqual(ranked[1].matched, ["Fantasy"], "a genre listed twice counts once")
    assert.deepEqual(countGenres([{ genres: ["Sci-Fi", "science fiction"] }, { genres: ["science fiction"] }]), [{ name: "science fiction", count: 2 }])
  })

  await test("malformed calls are refused or cleaned instead of corrupting records", async () => {
    const { world, ada, maya, record } = await setUpShare()
    // A sprint with numbers that aren't numbers can't poison writing stats.
    await ada.community.recordSprint({ projectId: record.id, projectName: "x", minutes: Number.NaN, words: "lots" as unknown as number, startedAt: "never", endedAt: "", endedLocalHour: Number.POSITIVE_INFINITY })
    const stats = await ada.community.getMyStats()
    // Its words read as none, and a sprint with nothing typed in it doesn't count toward keepsakes.
    assert.ok(Number.isFinite(stats.longestSprintMinutes) && stats.longestSprintMinutes === 0)
    assert.equal(stats.sprints, 0)
    assert.equal(stats.lateNightSprints, 0)
    await ada.community.recordSprint({ projectId: record.id, projectName: "x", minutes: 30, words: 120, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), endedLocalHour: 2 })
    const counted = await ada.community.getMyStats()
    assert.equal(counted.sprints, 1)
    assert.equal(counted.longestSprintMinutes, 30)
    assert.equal(counted.lateNightSprints, 1)
    // A save missing the parts every screen reads is refused, so the project list still loads.
    await expectError(() => ada.projects.save(record.id, { metadata: null } as unknown as AscriviaProject, { baseRevision: record.revision }), "invalid")
    await expectError(() => ada.projects.importProject({} as AscriviaProject), "invalid")
    assert.ok((await ada.projects.list()).length > 0)
    const renamed = await ada.projects.rename(record.id, "y".repeat(5000))
    assert.equal(renamed.name.length, 200)
    assert.equal((await ada.projects.rename(record.id, 42 as unknown as string)).name, "Untitled Project")
    // Resolving a comment stores a yes or no, nothing else.
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
    assert.ok(share)
    const comment = await maya.community.addReaderComment(share.id, { chapterId: "chapter-0", quote: "", text: "Lovely." })
    await ada.community.setCommentResolved(comment.id, { evil: true } as unknown as boolean)
    assert.equal((await world.db.get<{ id: string; resolved: unknown }>("readerComments", comment.id))?.resolved, false)
    await expectError(() => ada.community.saveShare(record.id, { grants: "everyone" as never, chapterIds: null }), "invalid")
    await expectError(() => ada.community.saveShare(record.id, { grants: [], chapterIds: "all" as never }), "invalid")
    // Blocked readers can't heart a book they can no longer see.
    const work = await ada.community.publish(record.id, publishInput())
    await maya.community.block(ada.id)
    await expectError(() => maya.community.toggleWorkHeart(work.id), "not-found")
    assert.equal(await maya.community.getProfile(7 as unknown as string), null)
    assert.ok(Array.isArray(await maya.community.listLibrary(undefined as never)))
  })

  /* ---------- profiles ----------------------------------------------------------- */
  await test("profiles are for the circle's members: a blocked writer shows only a name, and your own shows everything", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const maya = await ada.community.getProfile("mary_shelley")
    assert.equal(maya?.relationship, "friends")
    assert.equal(maya?.limited, false)
    assert.ok(maya?.user.bio.startsWith("Started a ghost story"))
    assert.ok(maya?.stats, "stats are shown unless a writer hides them")
    assert.ok((maya?.awards.length ?? 0) > 0)
    assert.deepEqual(maya?.published.map((work) => work.id), [WORK_IDS.orchard])
    assert.equal(maya?.currentlyWriting?.title, "Frankenstein")
    assert.equal(maya?.followerCount, 0)
    assert.deepEqual(maya?.following, { following: false })
    assert.equal(maya?.user.suspension, undefined)
    const self = await ada.community.getProfile("ada")
    assert.equal(self?.relationship, "self")
    assert.equal(self?.following, null)
    assert.equal(await ada.community.getProfile("nobody_here"), null)

    // Nobody outside the circle reads a profile.
    const visitor = createLocalCommunityApi(world.db, () => null)
    assert.equal(await visitor.getProfile("mary_shelley"), null)
    assert.equal(await visitor.getCurrentlyWriting(DEMO_IDS.maya), null)

    // A writer can hide their stats; blocking, either way, closes a profile.
    await world.demo(DEMO_IDS.sol).community.updateMe({ showStats: false })
    assert.equal((await ada.community.getProfile("jane_austen"))?.stats, null)
    assert.ok((await world.demo(DEMO_IDS.sol).community.getProfile("jane_austen"))?.stats, "their own")
    await ada.community.block(DEMO_IDS.maya)
    const limited = await ada.community.getProfile("mary_shelley")
    assert.equal(limited?.relationship, "blocked")
    assert.equal(limited?.limited, true)
    assert.deepEqual([limited?.user.bio, limited?.user.links, limited?.published, limited?.stats, limited?.awards], ["", [], [], null, []])
    assert.equal(await ada.community.getCurrentlyWriting(DEMO_IDS.maya), null)
    await world.demo(DEMO_IDS.theo).community.block(ada.id)
    assert.equal(await ada.community.getProfile("wilkie_collins"), null)
    assert.equal(await ada.community.getCurrentlyWriting(DEMO_IDS.theo), null)
    assert.equal((await ada.community.getCurrentlyWriting(DEMO_IDS.ravi))?.title, "The Time Machine")

    // Someone leaving is out of sight until they keep their account, and in sight to themselves.
    const june = world.demo(DEMO_IDS.june)
    await june.community.deleteMyAccount("thoreau")
    assert.equal(await ada.community.getProfile("thoreau"), null)
    assert.ok(await june.community.getProfile("thoreau"))
    await june.community.cancelAccountDeletion()
    assert.ok(await ada.community.getProfile("thoreau"))
  })

  await test("profiles keep to presets and readable accents", () => {
    for (const theme of PROFILE_THEMES) {
      const profile = normalizeProfile({ themeId: theme.id, accent: "#ffffff" })
      assert.ok(accentContrast(profile.accent, profile.themeId) >= MIN_ACCENT_CONTRAST || profile.accent === "#8a5a44")
    }
    const cleaned = normalizeProfile({ blocks: ["about", "about", "nonsense" as never], themeId: "bogus" as never })
    assert.deepEqual(cleaned.blocks, ["about"])
    assert.equal(cleaned.themeId, "parchment")
    assert.equal(cleaned.frame, null)
    assert.equal(cleaned.effect, null)
  })

  await test("pack profile looks read clearly, and only real looks, frames and effects are kept", () => {
    assert.equal(PACK_PROFILE_THEMES.length, 4)
    for (const look of PACK_PROFILE_THEMES) {
      // Text and the muted small print read on both of the card's grounds; the accent as large text and buttons.
      for (const ground of [look.surface, look.surfaceAlt]) {
        assert.ok(contrastRatio(look.text, ground) >= 7, `${look.id} text`)
        assert.ok(contrastRatio(look.muted, ground) >= 4.5, `${look.id} muted text`)
      }
      assert.ok(look.accent && accentContrast(look.accent, look.id) >= MIN_ACCENT_CONTRAST, `${look.id} accent`)
      assert.ok(look.banner, `${look.id} has banner art`)
      assert.ok(profileEffect(look.id)?.layers.length && profileEffect(look.id)?.name, `${look.id} has an effect`)
      assert.ok(profileFrameUrl(look.id) && profileFrameUrl(look.id, true) !== profileFrameUrl(look.id), `${look.id} has a still and a moving frame`)
      const worn = normalizeProfile({ themeId: look.id, frame: look.id, effect: null, accent: "#ffffff" })
      assert.equal(worn.themeId, look.id)
      assert.equal(worn.frame, look.id)
      assert.equal(worn.effect, null, "an effect can be turned off")
      // Saved before effects could be chosen: the look's own effect.
      assert.equal(normalizeProfile({ themeId: look.id }).effect, look.id)
      // An accent too faint for the look falls back to the look's own.
      assert.equal(worn.accent, look.tone === "dark" ? "#ffffff" : look.accent)
    }
    assert.equal(normalizeProfile({ frame: "ascrivia.classic" as never }).frame, null, "only a profile look's frame")
    assert.equal(normalizeProfile({ effect: "ascrivia.rainfall" as never }).effect, null, "only a profile look's effect")
    // An effect over a plain theme, as over a writer's own banner image.
    assert.equal(normalizeProfile({ themeId: "midnight", effect: "ascrivia.maple-hollow" }).effect, "ascrivia.maple-hollow")
    assert.equal(normalizeProfile({ themeId: "ascrivia.nowhere" as never }).themeId, "parchment")
  })

  await test("any pack's profile look saves for any writer, and its frame reaches their cards", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const warm = await ada.community.updateMe({ profile: { themeId: "ascrivia.hearth", frame: "ascrivia.hearth", accent: "#e8893a" } })
    assert.equal(warm.profile.themeId, "ascrivia.hearth")
    assert.equal(toUserCard(warm).frame, "ascrivia.hearth")
    const green = await ada.community.updateMe({ profile: { themeId: "ascrivia.greenhouse", frame: "ascrivia.hearth", effect: "ascrivia.hearth" } })
    assert.equal(green.profile.themeId, "ascrivia.greenhouse")
    assert.equal(green.profile.frame, "ascrivia.hearth", "frames mix with any look")
    assert.equal(green.profile.effect, "ascrivia.hearth", "and so do effects")
    const plain = await ada.community.updateMe({ profile: { themeId: "ink", effect: "ascrivia.greenhouse" } })
    assert.equal(plain.profile.effect, "ascrivia.greenhouse", "an effect over a plain theme")
    assert.equal((await ada.community.updateMe({ bio: "Rain on glass." })).profile.effect, "ascrivia.greenhouse")
    // Every look is everyone's: another writer wears the same one, with nothing to get first.
    const bo = await world.signUp("Bo", "bo_reads")
    const night = await bo.community.updateMe({ profile: { themeId: "ascrivia.night-train", frame: "ascrivia.greenhouse", effect: "ascrivia.maple-hollow" } })
    assert.deepEqual([night.profile.themeId, night.profile.frame, night.profile.effect], ["ascrivia.night-train", "ascrivia.greenhouse", "ascrivia.maple-hollow"])
    // A look that isn't in the Stationer still doesn't save.
    assert.equal((await bo.community.updateMe({ profile: { frame: "ascrivia.nowhere" as never } })).profile.frame, null)
  })

  await test("handles must be unique and well formed", async () => {
    const world = await createWorld()
    const account = createAccountService(world.db, null)
    assert.match((await account.handleAvailable("mary_shelley")).problem ?? "", /taken/)
    assert.match((await account.handleAvailable("No Spaces!")).problem ?? "", /lowercase/)
  })

  /* ---------- the circle ------------------------------------------------------ */

  await test("a new circle has a name, a board and a first page, and setting it up twice changes nothing", async () => {
    const db = makeDb()
    await ensureForum(db)
    await ensureForum(db)
    const groups = await db.query<Group>("groups", { where: {}, limit: 10 })
    assert.equal(groups.length, 1, "one circle, whatever the setup")
    const circle = groups[0]
    assert.equal(circle.id, CIRCLE_ID)
    assert.equal(circle.slug, CIRCLE_SLUG)
    assert.equal(circle.name, DEFAULT_CIRCLE_NAME)
    assert.equal(circle.house, true)
    assert.equal(circle.ownerId, HOUSE_USER_ID)
    const house = await db.get<User>("users", HOUSE_USER_ID)
    assert.equal(house?.house, true)
    assert.equal(house?.displayName, DEFAULT_CIRCLE_NAME)
    const pages = await db.query<GroupPage>("groupPages", { where: {}, limit: 10 })
    assert.deepEqual(pages.map((page) => page.slug), ["how-we-give-notes"])
    assert.equal(pages[0].updatedBy, HOUSE_USER_ID)
    assert.equal((await db.query<User>("users", { where: { house: true }, limit: 5 })).length, 1)

    // A page edited since survives the setup running again, as it does on every restart.
    await db.put("groupPages", { ...pages[0], body: "Our own words.", revision: 2 })
    await db.delete("meta", "circle")
    await ensureForum(db)
    assert.equal((await db.get<GroupPage>("groupPages", "how-we-give-notes"))?.body, "Our own words.")
    assert.equal((await db.query<Group>("groups", { where: {}, limit: 10 })).length, 1)
  })

  await test("circle names are one tidy line within bounds", () => {
    assert.equal(DEFAULT_CIRCLE_NAME, "Our circle")
    assert.equal(cleanCircleName("  Writers'   Room \n"), "Writers' Room")
    assert.equal(cleanCircleName("A"), null)
    assert.equal(cleanCircleName("   "), null)
    assert.equal(cleanCircleName(7), null)
    assert.equal(cleanCircleName("x".repeat(100))?.length, 60)
    assert.equal(cleanCircleName("Ab"), "Ab")
  })

  await test("the owner and co-owners name the circle, and the name shows on its board, its settings and its own account", async () => {
    const world = await createWorld(false)
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    assert.equal((await bo.community.getSiteInfo()).circleName, "Our circle", "until setup names it")
    assert.equal((await bo.community.getCircle()).circle.name, "Our circle")
    await expectError(() => ada.community.setCircleName("Ada's Place"), "forbidden")

    const settings = await root.community.setCircleName("  The   Writers' Room ")
    assert.equal(settings.circleName, "The Writers' Room")
    assert.equal((await world.db.get<{ id: string; circleName: string }>("siteSettings", "site"))?.circleName, "The Writers' Room")
    assert.equal((await bo.community.getSiteInfo()).circleName, "The Writers' Room")
    const detail = await bo.community.getCircle()
    assert.equal(detail.circle.name, "The Writers' Room")
    assert.equal(detail.circle.slug, CIRCLE_SLUG, "its links never change")
    assert.equal(detail.circle.id, CIRCLE_ID)
    const house = await world.db.get<User>("users", HOUSE_USER_ID)
    assert.equal(house?.displayName, "The Writers' Room")
    assert.ok(house?.bio.includes("The Writers' Room"))
    assert.equal(threadHref("thr_1"), `/groups/${CIRCLE_SLUG}/t/thr_1`)

    // A co-owner can rename it too; nobody else, and not to nothing.
    await root.community.setSiteRole(ada.id, "admin")
    assert.equal((await ada.community.setCircleName("Tuesday Writers")).circleName, "Tuesday Writers")
    assert.equal((await bo.community.getCircle()).circle.name, "Tuesday Writers")
    assert.equal((await world.db.get<User>("users", HOUSE_USER_ID))?.displayName, "Tuesday Writers")
    for (const bad of ["x", "   ", 42 as unknown as string, null as unknown as string]) await expectError(() => ada.community.setCircleName(bad), "invalid")
    assert.equal((await bo.community.getSiteInfo()).circleName, "Tuesday Writers", "a refused name changes nothing")
    assert.equal((await root.community.setCircleName("y".repeat(200))).circleName.length, 60)

    // Renaming leaves the owner's note to everyone alone, and an invite shows the new name.
    await root.community.updateSiteSettings({ announcement: { text: "Hello", link: null, tone: "info" } })
    await root.community.setCircleName("Our Kitchen Table")
    assert.equal((await bo.community.getSiteInfo()).announcement?.text, "Hello")
    const invite = await root.community.createInvite({ days: 7, maxUses: 1 })
    assert.equal((await createLocalCommunityApi(world.db, () => null).getInvite(invite.invite.id))?.circle.name, "Our Kitchen Table")
  })

  await test("the circle's members: everyone but you, with who looks after it, who is writing now, and nobody who blocked you", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const root = await world.signUpOwner()
    await root.community.setSiteRole(DEMO_IDS.ines, "admin")
    const members = await ada.community.listCircleMembers()
    assert.equal(members.length, 7, "the demo writers and the owner, not Ada herself or the circle's own account")
    assert.ok(members.every((member) => member.user.id !== ada.id && member.user.id !== HOUSE_USER_ID))
    assert.equal(members.find((member) => member.user.id === root.id)?.role, "owner")
    assert.equal(members.find((member) => member.user.id === DEMO_IDS.ines)?.role, "admin")
    assert.equal(members.find((member) => member.user.id === DEMO_IDS.maya)?.role, null)
    assert.equal(members.find((member) => member.user.id === DEMO_IDS.maya)?.writingNow, false, "saved hours ago")
    assert.equal(members.find((member) => member.user.id === DEMO_IDS.maya)?.currentlyWriting?.title, "Frankenstein")
    const detail = await ada.community.getCircle()
    assert.equal(detail.memberCount, 8, "the viewer counts")
    assert.equal(detail.canModerate, false)
    assert.equal((await root.community.getCircle()).canModerate, true)

    // Whoever saved a project they chose to show a few minutes ago is writing now, and comes first.
    const bo = await world.signUp("Bo", "bo_reads")
    const mine = await bo.projects.create("Right Now")
    await bo.community.updateMe({ profile: { currentProjectId: mine.id, currentGenre: "Fantasy" } })
    const seen = await ada.community.listCircleMembers()
    assert.equal(seen[0].user.id, bo.id)
    assert.equal(seen[0].writingNow, true)
    assert.equal(seen[0].currentlyWriting?.title, "Right Now")
    assert.equal(seen.filter((member) => member.writingNow).length, 1)

    // Blocks hide people both ways; leaving hides them too.
    await ada.community.block(DEMO_IDS.maya)
    await world.demo(DEMO_IDS.theo).community.block(ada.id)
    const after = (await ada.community.listCircleMembers()).map((member) => member.user.id)
    assert.ok(!after.includes(DEMO_IDS.maya) && !after.includes(DEMO_IDS.theo))
    const before = (await ada.community.getCircle()).memberCount
    await world.demo(DEMO_IDS.june).community.deleteMyAccount("thoreau")
    assert.ok(!(await ada.community.listCircleMembers()).some((member) => member.user.id === DEMO_IDS.june))
    assert.equal((await ada.community.getCircle()).memberCount, before - 1, "and the count follows")

    // Only the circle's own people see any of it.
    const visitor = createLocalCommunityApi(world.db, () => null)
    await expectError(() => visitor.getCircle(), "not-found")
    await expectError(() => visitor.listCircleMembers(), "not-found")
  })

  await test("a new account is in the circle at once: it can post, and its news says hello", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    assert.equal((await bo.community.getCircle()).memberCount, 2)
    assert.deepEqual((await ada.community.listCircleMembers()).map((member) => member.user.id), [bo.id])
    const thread = await bo.community.createThread({ title: "Hello from Bo", body: "Nothing to join first." })
    assert.equal((await ada.community.listThreads({})).items[0].thread.id, thread.id)
    const joined = await ada.community.listActivity()
    assert.ok(joined.some((entry) => entry.event.kind === "joined" && entry.actor.id === bo.id), "friends see who came in")
    assert.equal(await world.db.count("activity", { kind: "joined" }), 2)
  })

  /* ---------- the board: threads and replies -------------------------------------- */

  await test("everyone in the circle starts with a board that isn't empty, with its pinned threads and pages", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const feed = await ada.community.listThreads({})
    assert.ok(feed.items.length > 0, "the board isn't empty on day one")
    assert.ok(feed.items.every((view, index) => index === 0 || feed.items[index - 1].thread.newKey > view.thread.newKey), "newest first")
    const pinned = await ada.community.listPinnedThreads()
    assert.deepEqual(pinned.map((view) => view.thread.title).sort(), ["My rule for chapter one: explain it in one breath", "Post a sentence you're proud of this week"])
    const pages = await ada.community.listGroupPages()
    assert.deepEqual(pages.pages.map((page) => page.slug), ["how-we-give-notes", "start-here"])
    assert.equal((await ada.community.getGroupPage("start-here"))?.updatedBy.id, DEMO_IDS.maya)
    assert.equal(await ada.community.getGroupPage("missing"), null)
  })

  await test("anyone in the circle posts a thread, edits it, and deletes it; a thread needs a title, and guests see nothing", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const thread = await ada.community.createThread({ title: "Hello,\n  circle", body: "First time here." })
    assert.equal(thread.title, "Hello, circle", "a title is one line")
    assert.equal(thread.authorId, ada.id)
    assert.equal(thread.state, "visible")
    assert.equal((await ada.community.createThread({ title: "t".repeat(300), body: "" })).title.length, 160)
    await expectError(() => ada.community.createThread({ title: "Hi", body: "" }), "invalid")
    const listed = (await bo.community.listThreads({})).items.find((view) => view.thread.id === thread.id)
    assert.equal(listed?.author?.id, ada.id)
    assert.equal(listed?.canEdit, false)
    assert.equal(listed?.following, false)
    assert.equal((await ada.community.listThreads({})).items.find((view) => view.thread.id === thread.id)?.following, true, "writers follow their own threads")

    // Only the writer edits or deletes; deleting keeps the place but not the words.
    await expectError(() => bo.community.editThread(thread.id, { body: "Mine now" }), "forbidden")
    await expectError(() => bo.community.deleteThread(thread.id), "forbidden")
    const edited = await ada.community.editThread(thread.id, { body: "Edited." })
    assert.equal(edited.body, "Edited.")
    assert.ok(edited.editedAt)
    await ada.community.deleteThread(thread.id)
    const gone = await bo.community.getThread(thread.id)
    assert.equal(gone?.thread.state, "deleted")
    assert.equal(gone?.thread.body, "")
    assert.equal(gone?.author, null)
    assert.ok(!(await bo.community.listThreads({})).items.some((view) => view.thread.id === thread.id))
    await expectError(() => ada.community.editThread(thread.id, { body: "Back?" }), "invalid")

    // Someone who isn't in the circle sees nothing of it.
    const visitor = createLocalCommunityApi(world.db, () => null)
    assert.equal(await visitor.getThread(thread.id), null)
    assert.equal(await visitor.getThread("demo_thr_welcome"), null)
    await expectError(() => visitor.listThreads({}), "not-found")
    await expectError(() => visitor.createThread({ title: "Let me in", body: "" }), "signed-out")
  })

  await test("threads come newest first and page without repeats", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const base = Date.parse("2026-09-01T00:00:00.000Z")
    const threads: Thread[] = Array.from({ length: 40 }, (_, index) => {
      const id = `thr_page_${String(index).padStart(2, "0")}`
      const createdAt = new Date(base + index * 3_600_000).toISOString()
      return normalizeThread({ id, authorId: ada.id, title: `Thread ${index}`, body: "", newKey: newKey(createdAt, id), lastActivityAt: createdAt, createdAt })
    })
    await world.db.putMany("threads", threads)
    const seen: Thread[] = []
    let cursor: string | null = null
    do {
      const page = await ada.community.listThreads({ cursor })
      assert.ok(page.items.length <= THREAD_PAGE_SIZE)
      seen.push(...page.items.map((view) => view.thread))
      cursor = page.next
    } while (cursor)
    assert.equal(seen.length, 40, "every thread arrives")
    assert.equal(new Set(seen.map((thread) => thread.id)).size, 40, "none twice")
    for (let index = 1; index < seen.length; index += 1) assert.ok(seen[index - 1].newKey > seen[index].newKey, "in order")
    assert.equal(seen[0].title, "Thread 39")
  })

  await test("the board can be searched, and an edit keeps a thread findable by its new words", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const found = await ada.community.listThreads({ search: "spreadsheet" })
    assert.ok(found.items.some((view) => view.thread.id === "demo_thr_magic"))
    assert.ok(found.items.every((view) => view.thread.searchText.includes("spreadsheet")))
    assert.equal((await ada.community.listThreads({ search: "zzzz-nothing" })).items.length, 0)
    assert.equal((await ada.community.listThreads({ search: "  SPREADSHEET   " })).items.length, found.items.length, "case and spacing don't matter")
    const mine = await ada.community.createThread({ title: "Lighthouses", body: "Gulls." })
    await ada.community.editThread(mine.id, { body: "Foghorns and gulls." })
    assert.equal((await ada.community.listThreads({ search: "foghorns" })).items[0]?.thread.id, mine.id)
  })

  await test("replies nest, tell the right people, and stop when a thread is locked", async () => {
    const world = await createWorld()
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const thread = await ada.community.createThread({ title: "Dragons: overdone?", body: "Asking for a friend." })
    const first = await bo.community.createComment(thread.id, { parentId: null, body: "Never." })
    const answer = await ada.community.createComment(thread.id, { parentId: first.id, body: "Thank you, friend." })
    assert.equal(answer.depth, 1)
    assert.equal(answer.parentId, first.id)
    assert.equal(answer.rootId, first.id)
    const adaNotes = await ada.community.listNotifications()
    assert.ok(adaNotes.some((view) => view.notification.kind === "thread-reply" && view.notification.link?.includes(thread.id)))
    const boNotes = await bo.community.listNotifications()
    assert.ok(boNotes.some((view) => view.notification.kind === "comment-reply"))
    assert.equal((await bo.community.getThread(thread.id))?.thread.commentCount, 2)
    assert.equal((await world.db.get<ThreadComment>("threadComments", first.id))?.replyCount, 1)

    await bo.community.deleteComment(first.id)
    const afterDelete = await ada.community.getThread(thread.id)
    const gone = afterDelete?.comments.find((view) => view.comment.id === first.id)
    assert.equal(gone?.comment.body, "")
    assert.equal(gone?.author, null)
    assert.equal(afterDelete?.thread.commentCount, 1)
    await expectError(() => ada.community.createComment(thread.id, { parentId: first.id, body: "Hello?" }), "invalid")
    await expectError(() => ada.community.createComment(thread.id, { parentId: null, body: "   " }), "invalid")
    await expectError(() => ada.community.createComment(thread.id, { parentId: "cmt_nowhere", body: "Hello?" }), "not-found")
    await expectError(() => bo.community.editComment(answer.id, "Mine now"), "forbidden")
    assert.equal((await ada.community.editComment(answer.id, "Thanks, friend.")).body, "Thanks, friend.")

    await root.community.moderateThread(thread.id, "lock")
    await expectError(() => bo.community.createComment(thread.id, { parentId: null, body: "One more" }), "forbidden")
    await root.community.createComment(thread.id, { parentId: null, body: "Locking this one; it's run its course." })
    const locked = await bo.community.getThread(thread.id)
    assert.equal(locked?.canReply, false)
    assert.match(locked?.replyBlocker ?? "", /locked/)
    assert.equal((await root.community.getThread(thread.id))?.canReply, true, "the owner still can")
  })

  await test("too many threads or replies in a few minutes are slowed down", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    for (let index = 0; index < 5; index += 1) await ada.community.createThread({ title: `Thread number ${index}`, body: "" })
    await expectError(() => ada.community.createThread({ title: "One too many", body: "" }), "slow-down")
    const thread = await world.demo(DEMO_IDS.maya).community.createThread({ title: "A quiet place", body: "" })
    for (let index = 0; index < 20; index += 1) await ada.community.createComment(thread.id, { parentId: null, body: `Reply ${index}` })
    await expectError(() => ada.community.createComment(thread.id, { parentId: null, body: "Reply 21" }), "slow-down")
  })

  await test("the owner and co-owners remove, restore, lock and pin; no one else can, and the writer is told why", async () => {
    const world = await createWorld(false)
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const cy = await world.signUp("Cy", "cy_writes")
    await root.community.setSiteRole(ada.id, "admin")
    const spam = await bo.community.createThread({ title: "Buy my course", body: "Link in bio" })
    await expectError(() => cy.community.moderateThread(spam.id, "remove", "Spam"), "forbidden")
    await expectError(() => bo.community.moderateThread(spam.id, "lock"), "forbidden")
    await expectError(() => root.community.moderateThread(spam.id, "burn" as never), "invalid")
    await ada.community.moderateThread(spam.id, "remove", "Spam or self-promotion")

    const asReader = await cy.community.getThread(spam.id)
    assert.equal(asReader?.thread.state, "removed")
    assert.equal(asReader?.thread.body, "")
    assert.equal(asReader?.thread.removal?.reason, "", "the reason is the writer's and the owners'")
    assert.equal(asReader?.canModerate, false)
    const asWriter = await bo.community.getThread(spam.id)
    assert.equal(asWriter?.thread.body, "Link in bio")
    assert.equal(asWriter?.thread.removal?.reason, "Spam or self-promotion")
    assert.equal((await root.community.getThread(spam.id))?.canModerate, true)
    const told = (await bo.community.listNotifications()).find((view) => view.notification.kind === "content-removed")
    assert.ok(told && told.notification.label.includes("Spam or self-promotion") && told.notification.link === threadHref(spam.id))
    assert.ok(!(await bo.community.listThreads({})).items.some((view) => view.thread.id === spam.id))
    await expectError(() => cy.community.createComment(spam.id, { parentId: null, body: "Hello?" }), "invalid")
    await root.community.moderateThread(spam.id, "restore")
    assert.ok((await cy.community.listThreads({})).items.some((view) => view.thread.id === spam.id))

    // A reply taken down: its words are hidden from everyone but its writer and the owners.
    const reply = await cy.community.createComment(spam.id, { parentId: null, body: "Rude words" })
    await expectError(() => bo.community.moderateComment(reply.id, "remove"), "forbidden")
    await ada.community.moderateComment(reply.id, "remove", "Unkind")
    assert.equal((await bo.community.getThread(spam.id))?.comments[0].comment.body, "")
    assert.equal((await cy.community.getThread(spam.id))?.comments[0].comment.body, "Rude words")
    assert.equal((await bo.community.getThread(spam.id))?.thread.commentCount, 0)
    assert.ok((await cy.community.listNotifications()).some((view) => view.notification.kind === "content-removed" && view.notification.label.includes("Unkind")))
    await root.community.moderateComment(reply.id, "restore")
    assert.equal((await bo.community.getThread(spam.id))?.thread.commentCount, 1)
    await expectError(() => root.community.moderateComment(reply.id, "lock" as never), "invalid")

    // Pins are limited, locks can be undone, and deleting a thread unpins it.
    const made: Thread[] = []
    for (let index = 0; index < MAX_PINNED_THREADS + 1; index += 1) made.push(await bo.community.createThread({ title: `Pin candidate ${index}`, body: "" }))
    for (const thread of made.slice(0, MAX_PINNED_THREADS)) await ada.community.moderateThread(thread.id, "pin")
    await expectError(() => ada.community.moderateThread(made[MAX_PINNED_THREADS].id, "pin"), "invalid")
    assert.equal((await cy.community.listPinnedThreads()).length, MAX_PINNED_THREADS)
    await ada.community.moderateThread(made[0].id, "unpin")
    await ada.community.moderateThread(made[MAX_PINNED_THREADS].id, "pin")
    await bo.community.deleteThread(made[1].id)
    assert.equal((await cy.community.listPinnedThreads()).length, MAX_PINNED_THREADS - 1)
    await root.community.moderateThread(made[2].id, "lock")
    await root.community.moderateThread(made[2].id, "lock")
    assert.equal((await bo.community.getThread(made[2].id))?.thread.locked, true)
    await root.community.moderateThread(made[2].id, "unlock")
    assert.equal((await bo.community.getThread(made[2].id))?.thread.locked, false)
  })

  await test("following a thread tells you about every reply, and reading it clears what's new", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const cy = await world.signUp("Cy", "cy_writes")
    const thread = await ada.community.createThread({ title: "What are you reading this week?", body: "" })
    assert.equal(await bo.community.followThread(thread.id, true), true)
    const first = await cy.community.createComment(thread.id, { parentId: null, body: "Rereading Earthsea." })
    assert.ok((await ada.community.listNotifications()).some((view) => view.notification.kind === "thread-reply"))
    assert.ok((await bo.community.listNotifications()).some((view) => view.notification.kind === "followed-reply"))
    assert.equal((await ada.community.getThread(thread.id))?.following, true, "writers follow their own threads")

    await bo.community.markThreadRead(thread.id)
    await new Promise((resolve) => setTimeout(resolve, 5))
    const second = await cy.community.createComment(thread.id, { parentId: null, body: "And a book on lighthouses." })
    const listed = (await bo.community.listThreads({})).items.find((view) => view.thread.id === thread.id)
    assert.equal(listed?.newReplies, 1)
    const detail = await bo.community.getThread(thread.id)
    assert.equal(detail?.comments.find((view) => view.comment.id === second.id)?.isNew, true)
    assert.equal(detail?.comments.find((view) => view.comment.id === first.id)?.isNew, false)

    await bo.community.followThread(thread.id, false)
    assert.equal((await bo.community.getThread(thread.id))?.following, false)
    const before = (await bo.community.listNotifications()).length
    await cy.community.createComment(thread.id, { parentId: null, body: "Last one, promise." })
    assert.equal((await bo.community.listNotifications()).length, before)
  })

  await test("mentions tell the writers mentioned, once, and only people in the circle", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const cy = await world.signUp("Cy", "cy_writes")
    const thread = await ada.community.createThread({ title: "Thanks to my critique partners", body: "@bo_reads and @nobody_here, you're the best." })
    const mentions = async (writer: typeof bo) => (await writer.community.listNotifications()).filter((view) => view.notification.kind === "mention").length
    assert.equal(await mentions(bo), 1)
    await ada.community.editThread(thread.id, { body: "@bo_reads and @cy_writes, you're the best." })
    assert.equal(await mentions(bo), 1, "editing doesn't mention them twice")
    assert.equal(await mentions(cy), 1)
    // Someone who blocked the writer isn't told, nor suggested to them.
    await cy.community.block(ada.id)
    await ada.community.createComment(thread.id, { parentId: null, body: "@cy_writes again!" })
    assert.equal(await world.db.count("notifications", { userId: cy.id, kind: "mention" }), 1, "nothing new was kept for her")
    assert.ok((await ada.community.suggestMentions("bo_")).some((card) => card.id === bo.id))
    assert.ok(!(await ada.community.suggestMentions("cy_")).some((card) => card.id === cy.id))
    assert.ok(!(await ada.community.suggestMentions("")).some((card) => card.id === HOUSE_USER_ID || card.id === ada.id))
  })

  /* ---------- paused accounts, the circle's people and its settings ---------------- */

  await test("owners and co-owners can pause an account: the writer can read and write but not post, until it lifts", async () => {
    const world = await createWorld()
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    await expectError(() => bo.community.getAdminOverview(), "forbidden")
    await expectError(() => bo.community.suspendWriter(ada.id, { reason: "x", days: 1 }), "forbidden")
    await root.community.suspendWriter(bo.id, { reason: "Spamming the board.", days: 3 })
    await expectError(() => bo.community.createThread({ title: "Still here", body: "" }), "forbidden")
    await expectError(() => bo.community.createComment("demo_thr_welcome", { parentId: null, body: "Hi" }), "forbidden")
    await expectError(() => bo.community.createGroupEvent({ title: "My sprint", description: "", startsAt: new Date(Date.now() + 3_600_000).toISOString(), minutes: 25 }), "forbidden")
    await expectError(() => bo.community.saveGroupPage({ title: "Mine", body: "" }), "forbidden")
    await bo.projects.create("Still writing")
    assert.match((await bo.community.getMe()).suspension?.reason ?? "", /Spamming/)
    assert.equal((await root.community.listSuspended())[0]?.user.id, bo.id)
    assert.ok((await root.community.adminFindWriters("bo_")).some((writer) => writer.suspension))
    assert.equal((await ada.community.getProfile("bo_reads"))?.user.suspension, undefined, "why is for the owners")

    // Every writer, newest first, without the circle's own account; only the owners can list them.
    const everyone = await root.community.adminListWriters()
    assert.ok(everyone.items.every((writer, index) => index === 0 || writer.createdAt <= everyone.items[index - 1].createdAt))
    assert.ok([ada.id, bo.id].every((id) => everyone.items.some((writer) => writer.user.id === id)))
    assert.ok(everyone.items.every((writer) => writer.user.handle !== "ascrivia"))
    const overview = await root.community.getAdminOverview()
    assert.ok(overview.newWriters >= 3 && overview.newWriters <= overview.writers)
    assert.equal(overview.suspended, 1)
    await expectError(() => bo.community.adminListWriters(), "forbidden")
    await expectError(() => root.community.suspendWriter(root.id, { reason: "", days: null }), "invalid")
    await root.community.setSiteRole(ada.id, "admin")
    await expectError(() => root.community.suspendWriter(ada.id, { reason: "", days: null }), "invalid")
    await expectError(() => root.community.suspendWriter(HOUSE_USER_ID, { reason: "", days: null }), "not-found")
    await root.community.unsuspendWriter(bo.id)
    await bo.community.createThread({ title: "Back, and sorry", body: "" })
    assert.equal((await root.community.getAdminOverview()).suspended, 0)
  })

  await test("the circle's owners live in the database: owners choose co-owners, co-owners look after the circle, and nobody else can", async () => {
    const world = await createWorld()
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const cy = await world.signUp("Cy", "cy_writes")
    assert.deepEqual(SITE_ROLES, ["owner", "admin"])
    assert.equal(siteCan("admin", "manage"), true)
    assert.equal(siteCan("admin", "owners"), false)
    assert.equal(siteCan(null, "manage"), false)
    await expectError(() => ada.community.setSiteRole(bo.id, "admin"), "forbidden")
    await root.community.setSiteRole(ada.id, "admin")
    assert.equal((await world.db.get<{ id: string; role: string }>("siteRoles", ada.id))?.role, "admin", "kept in the database")
    assert.deepEqual(await ada.community.getMyAccess(), { admin: true, role: "admin" })
    assert.deepEqual(await bo.community.getMyAccess(), { admin: false, role: null })
    assert.deepEqual(await root.community.getMyAccess(), { admin: true, role: "owner" })
    assert.ok((await ada.community.listNotifications()).some((view) => view.notification.kind === "role-changed" && /co-owner/.test(view.notification.label)))

    // A co-owner looks after the circle but doesn't choose who else does.
    await ada.community.getAdminOverview()
    await ada.community.moderateThread("demo_thr_herring", "lock")
    await expectError(() => ada.community.setSiteRole(cy.id, "admin"), "forbidden")
    await expectError(() => ada.community.adminDeleteAccount(cy.id, "cy_writes"), "forbidden")
    await expectError(() => root.community.setSiteRole(bo.id, "staff" as never), "invalid")
    await expectError(() => root.community.setSiteRole(root.id, null), "invalid")
    await expectError(() => root.community.setSiteRole(HOUSE_USER_ID, "admin"), "not-found")
    await expectError(() => root.community.setSiteRole("usr_nobody", "admin"), "not-found")
    await root.community.suspendWriter(cy.id, { reason: "x", days: 1 })
    await expectError(() => root.community.setSiteRole(cy.id, "admin"), "invalid")

    // Owners beyond the one on the server are in the database, and can step down while others remain.
    await root.community.setSiteRole(bo.id, "owner")
    const team = await root.community.listSiteTeam()
    assert.deepEqual(team.map((member) => [member.user.id, member.role, member.fromServer]), [
      [bo.id, "owner", false],
      [root.id, "owner", true],
      [ada.id, "admin", false],
    ])
    await bo.community.setSiteRole(bo.id, null)
    await expectError(() => bo.community.getAdminOverview(), "forbidden")
    await root.community.setSiteRole(ada.id, null)
    await expectError(() => ada.community.getSiteSettings(), "forbidden")

    // The only owner can't step down and leave the circle with none.
    const lonely = await createWorld(false)
    const solo = await lonely.signUp("Solo", "solo_writer")
    await lonely.db.put("siteRoles", { id: solo.id, userId: solo.id, role: "owner", grantedBy: null, grantedAt: new Date().toISOString() })
    await expectError(() => solo.community.setSiteRole(solo.id, "admin"), "invalid")
    await expectError(() => solo.community.setSiteRole(solo.id, null), "invalid")
    assert.equal((await solo.community.getMyAccess()).role, "owner")
  })

  await test("the owner's note to everyone is kept in the settings, and only the owner and co-owners change it", async () => {
    const world = await createWorld(false)
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const cy = await world.signUp("Cy", "cy_writes")
    await root.community.setSiteRole(ada.id, "admin")
    assert.equal((await cy.community.getSiteInfo()).announcement, null)
    const set = await ada.community.updateSiteSettings({ announcement: { text: "  Sprint   Tuesday!  ", link: "/community", tone: "celebrate" } })
    assert.equal(set.announcement?.text, "Sprint Tuesday!")
    assert.equal(set.announcement?.link, "/community")
    assert.equal(set.announcement?.tone, "celebrate")
    const info = await cy.community.getSiteInfo()
    assert.equal(info.announcement?.text, "Sprint Tuesday!")
    assert.equal(info.role, null)
    assert.equal((await ada.community.getSiteInfo()).role, "admin")

    // The same note keeps its id, so a dismissed banner stays dismissed; a changed one comes back.
    const same = await root.community.updateSiteSettings({ announcement: { text: "Sprint Tuesday!", link: "/community", tone: "celebrate" } })
    assert.equal(same.announcement?.id, set.announcement?.id)
    const changed = await root.community.updateSiteSettings({ announcement: { text: "Sprint Wednesday!", link: "/community", tone: "celebrate" } })
    assert.notEqual(changed.announcement?.id, set.announcement?.id)
    const odd = await root.community.updateSiteSettings({ announcement: { text: "x".repeat(400), link: "javascript:alert(1)", tone: "loud" as never } })
    assert.equal(odd.announcement?.text.length, 280)
    assert.equal(odd.announcement?.link, null, "only links on this site or the web")
    assert.equal(odd.announcement?.tone, "info")

    await expectError(() => cy.community.updateSiteSettings({ announcement: null }), "forbidden")
    await expectError(() => cy.community.getSiteSettings(), "forbidden")
    await expectError(() => root.community.updateSiteSettings(null as never), "invalid")
    assert.equal((await root.community.getSiteSettings()).announcement?.id, odd.announcement?.id)
    assert.equal((await root.community.updateSiteSettings({ announcement: { text: "   ", link: null, tone: "info" } })).announcement, null, "an empty note clears it")
    assert.equal((await cy.community.getSiteInfo()).announcement, null)
    // The circle's name is left alone by settings changes.
    assert.equal((await cy.community.getSiteInfo()).circleName, DEFAULT_CIRCLE_NAME)

    // "How to chip in": plain text up to 500 characters that everyone in the circle reads, set by the owner or a co-owner.
    assert.equal((await cy.community.getSiteInfo()).chipIn, null, "nothing until the owner says something")
    const chip = await ada.community.updateSiteSettings({ chipIn: "  Send me a few dollars a month on Venmo, @sam.\n\n\n\nThanks!  " })
    assert.equal(chip.chipIn, "Send me a few dollars a month on Venmo, @sam.\n\nThanks!")
    assert.equal((await cy.community.getSiteInfo()).chipIn, chip.chipIn)
    assert.equal(chip.announcement, null, "settings that aren't in the patch are left alone")
    assert.equal((await root.community.updateSiteSettings({ chipIn: "x".repeat(500) })).chipIn?.length, 500)
    await expectError(() => root.community.updateSiteSettings({ chipIn: "x".repeat(501) }), "invalid")
    await expectError(() => root.community.updateSiteSettings({ chipIn: 5 as never }), "invalid")
    await expectError(() => cy.community.updateSiteSettings({ chipIn: "Pay me" }), "forbidden")
    assert.equal((await root.community.getSiteSettings()).chipIn?.length, 500, "a refused note changes nothing")
    assert.equal((await root.community.updateSiteSettings({ chipIn: "   " })).chipIn, null, "an empty note takes it down")
    assert.equal((await cy.community.getSiteInfo()).chipIn, null)
    // Members are listed with when they last saved writing, for the owners' People list.
    await cy.projects.create("A first page")
    const listed = await root.community.adminListWriters()
    assert.ok(listed.items.find((writer) => writer.user.id === cy.id)?.lastActiveAt, "someone who has saved writing has a time")
    assert.equal(listed.items.find((writer) => writer.user.id === ada.id)?.lastActiveAt, null, "someone who hasn't, none")
  })

  /* ---------- invite links ---------------------------------------------------- */

  await test("invite links: the owner and co-owners make and take them back, anyone holding one sees whose it is", async () => {
    assert.deepEqual([...INVITE_DAYS], [1, 7, 30])
    assert.deepEqual([...INVITE_USES], [1, 5, 15])
    assert.ok(INVITE_CODE_LENGTH >= 20, "codes let people in, so nobody should guess one")
    const world = await createWorld(false)
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    await expectError(() => ada.community.createInvite({ days: 7, maxUses: 1 }), "forbidden")
    await expectError(() => ada.community.listInvites(), "forbidden")
    await expectError(() => ada.community.revokeInvite("anything"), "forbidden")

    const made = await root.community.createInvite({ days: 30, maxUses: 5 })
    assert.equal(made.invite.id.length, INVITE_CODE_LENGTH)
    assert.match(made.invite.id, /^[0-9a-f]+$/)
    assert.equal(made.link, inviteHref(made.invite.id))
    assert.equal(made.active, true)
    assert.equal(made.invite.maxUses, 5)
    assert.equal(made.invite.uses, 0)
    assert.equal(made.createdBy.id, root.id)
    const lasts = Date.parse(made.invite.expiresAt ?? "") - Date.parse(made.invite.createdAt)
    assert.ok(Math.abs(lasts - 30 * 86_400_000) < 5000, "a month, as asked")

    // Anything else asked for falls back to a week and one friend.
    const odd = await root.community.createInvite({ days: 400, maxUses: 1000 })
    assert.equal(odd.invite.maxUses, 1)
    assert.ok(Math.abs(Date.parse(odd.invite.expiresAt ?? "") - Date.parse(odd.invite.createdAt) - 7 * 86_400_000) < 5000)
    assert.notEqual(odd.invite.id, made.invite.id)

    // A co-owner makes and takes back invites too, and sees everyone's.
    await root.community.setSiteRole(ada.id, "admin")
    const mine = await ada.community.createInvite({ days: 1, maxUses: 1 })
    const listed = await ada.community.listInvites()
    assert.deepEqual(listed.map((view) => view.invite.id).sort(), [made.invite.id, mine.invite.id, odd.invite.id].sort())
    assert.ok(listed.every((view) => view.active && view.link === inviteHref(view.invite.id)))
    assert.equal(listed.find((view) => view.invite.id === mine.invite.id)?.createdBy.id, ada.id)

    // Someone holding a link, with no account, sees whose it is; a stranger's code shows nothing.
    const visitor = createLocalCommunityApi(world.db, () => null)
    const preview = await visitor.getInvite(made.invite.id)
    assert.equal(preview?.code, made.invite.id)
    assert.equal(preview?.circle.name, DEFAULT_CIRCLE_NAME)
    assert.equal(preview?.circle.memberCount, 3, "Root, Ada and Bo")
    assert.equal(preview?.invitedBy.id, root.id)
    assert.equal(preview?.problem, null)
    assert.equal(preview?.member, false)
    assert.equal((await bo.community.getInvite(made.invite.id))?.member, true, "a member opening it is already in")
    assert.equal(await visitor.getInvite("no-such-invite"), null)
    assert.equal(await visitor.getInvite(42 as unknown as string), null)

    // Taken back, a link says so and never lets anyone in.
    await expectError(() => bo.community.revokeInvite(made.invite.id), "forbidden")
    await ada.community.revokeInvite(made.invite.id)
    await ada.community.revokeInvite(made.invite.id)
    await expectError(() => root.community.revokeInvite("no-such-invite"), "not-found")
    const taken = await visitor.getInvite(made.invite.id)
    assert.match(taken?.problem ?? "", /taken back/)
    assert.equal((await root.community.listInvites()).find((view) => view.invite.id === made.invite.id)?.active, false)
    assert.equal((await redeemInvite(world.db, made.invite.id)).invite?.uses, 0)
    assert.match((await redeemInvite(world.db, made.invite.id)).problem ?? "", /taken back/)
  })

  await test("an invite can be used until it runs out, expires or is taken back, and a link with one use left lets one person in", async () => {
    const world = await createWorld(false)
    const root = await world.signUpOwner()
    const at = "2026-10-22T12:00:00.000Z"
    const base: GroupInvite = { id: "inv_base", createdBy: root.id, createdAt: at, expiresAt: "2026-10-29T12:00:00.000Z", maxUses: 2, uses: 0, revokedAt: null, revision: 1 }
    assert.equal(inviteProblem(base, at), null)
    assert.match(inviteProblem({ ...base, revokedAt: at }, at) ?? "", /taken back/)
    assert.match(inviteProblem({ ...base, expiresAt: at }, at) ?? "", /run out/)
    assert.match(inviteProblem({ ...base, uses: 2 }, at) ?? "", /as many times/)
    assert.equal(inviteProblem({ ...base, expiresAt: null, maxUses: null, uses: 400 }, at), null, "no end and no limit")

    // Using one counts it, and past its limit it's refused.
    const three = await root.community.createInvite({ days: 7, maxUses: 5 })
    const first = await redeemInvite(world.db, three.invite.id)
    assert.equal(first.problem, null)
    assert.equal(first.invite?.uses, 1)
    assert.equal((await root.community.listInvites())[0].invite.uses, 1)
    assert.match((await redeemInvite(world.db, "no-such-invite")).problem ?? "", /isn't here/)
    assert.equal((await redeemInvite(world.db, 42 as unknown as string)).invite, null)

    // A link with one use left, tried by two people at once, lets in one.
    const one = await root.community.createInvite({ days: 7, maxUses: 1 })
    const both = await Promise.all([redeemInvite(world.db, one.invite.id), redeemInvite(world.db, one.invite.id)])
    assert.equal(both.filter((result) => result.problem === null).length, 1)
    assert.equal(both.filter((result) => result.problem !== null).length, 1)
    assert.match(both.find((result) => result.problem)?.problem ?? "", /as many times/)
    assert.equal((await world.db.get<GroupInvite>("groupInvites", one.invite.id))?.uses, 1)

    // And five people at once, on a link for three, let in three.
    await world.db.put("groupInvites", { ...(await world.db.get<GroupInvite>("groupInvites", three.invite.id))!, maxUses: 3, uses: 0, revision: 9 })
    const crowd = await Promise.all(Array.from({ length: 5 }, () => redeemInvite(world.db, three.invite.id)))
    assert.equal(crowd.filter((result) => result.problem === null).length, 3)
    assert.equal((await world.db.get<GroupInvite>("groupInvites", three.invite.id))?.uses, 3)

    // An expired link is refused, and the people it let in before stay.
    const stale = await root.community.createInvite({ days: 1, maxUses: 5 })
    await world.db.put("groupInvites", { ...(await world.db.get<GroupInvite>("groupInvites", stale.invite.id))!, expiresAt: new Date(Date.now() - 1000).toISOString() })
    assert.match((await redeemInvite(world.db, stale.invite.id)).problem ?? "", /run out/)
    assert.match((await createLocalCommunityApi(world.db, () => null).getInvite(stale.invite.id))?.problem ?? "", /run out/)
    assert.equal((await root.community.listInvites()).find((view) => view.invite.id === stale.invite.id)?.active, false)
  })

  await test("formatting reads as safe pieces, and previews hide spoilers", () => {
    const blocks = parseRichText(
      "**Bold** and *soft* and >!the twist!<\n\n> a quoted line\n\n- one\n- two\n\n***\n\n<script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.com) @Maya_Writes snake_case_word",
    )
    assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "quote", "list", "break", "paragraph"])
    const first = blocks[0] as Extract<Block, { type: "paragraph" }>
    assert.deepEqual(first.children.map((node) => node.type), ["strong", "text", "em", "text", "spoiler"])
    assert.equal((blocks[2] as Extract<Block, { type: "list" }>).items.length, 2)
    const last = blocks[4] as Extract<Block, { type: "paragraph" }>
    const links = last.children.filter((node): node is Extract<Inline, { type: "link" }> => node.type === "link")
    assert.deepEqual(links.map((link) => link.href), ["https://example.com"], "only http(s) links become links")
    assert.ok(last.children.some((node) => node.type === "mention" && node.handle === "maya_writes"))
    const text = last.children.filter((node) => node.type === "text").map((node) => (node as { value: string }).value).join("")
    assert.ok(text.includes("<script>"), "markup stays as text")
    assert.ok(text.includes("snake_case_word"), "underscores inside words aren't italics")
    assert.equal(toPlainText(">!the twist!< is coming"), "[spoiler] is coming")
    assert.deepEqual(extractMentions("hi @Maya_Writes, again @maya_writes, and a@b.com"), ["maya_writes"])
    assert.equal(countLinks("see https://a.example and [b](https://b.example)"), 2)
    assert.ok(containsTerm("Buy NOW, please", "buy now"))
    assert.ok(!containsTerm("buynow", "buy now"))
    const started = Date.now()
    parseRichText(`${"*".repeat(10_000)}${"_".repeat(10_000)}${">!".repeat(3000)}`)
    assert.ok(Date.now() - started < 2000, "long runs of markers stay quick")
  })

  await test("replies come a page of top-level replies at a time, and a link to a deep reply still finds it", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const thread = await ada.community.createThread({ title: "A very busy thread", body: "" })
    const base = Date.parse("2026-09-01T00:00:00.000Z")
    const roots = Array.from({ length: 45 }, (_, index) => {
      const id = `cmt_root_${String(index).padStart(2, "0")}`
      const createdAt = new Date(base + index * 60_000).toISOString()
      return normalizeComment({ id, threadId: thread.id, parentId: null, rootId: id, authorId: bo.id, body: `Root ${index}`, createdAt })
    })
    const deep = normalizeComment({ id: "cmt_deep", threadId: thread.id, parentId: "cmt_root_44", rootId: "cmt_root_44", authorId: ada.id, body: "Deep in the thread", depth: 1, createdAt: new Date(base + 50 * 60_000).toISOString() })
    await world.db.putMany("threadComments", [...roots.map((root) => (root.id === "cmt_root_44" ? { ...root, replyCount: 1 } : root)), deep])

    const first = await ada.community.getThread(thread.id, { sort: "old" })
    const firstRoots = first?.comments.filter((view) => !view.comment.parentId) ?? []
    assert.ok(firstRoots.length <= COMMENT_ROOT_PAGE && firstRoots.length > 0)
    assert.equal(firstRoots[0].comment.id, "cmt_root_00")
    assert.ok(first?.nextComments)
    assert.ok(!first?.comments.some((view) => view.comment.id === "cmt_deep"))
    const rest = await ada.community.listComments(thread.id, { sort: "old", cursor: first?.nextComments ?? "" })
    const all = new Set([...firstRoots, ...rest.items.filter((view) => !view.comment.parentId)].map((view) => view.comment.id))
    assert.equal(all.size, 45, "every top-level reply arrives once")
    assert.ok(rest.items.some((view) => view.comment.id === "cmt_deep"), "branches come with their top-level reply")

    const focused = await ada.community.getThread(thread.id, { sort: "old", focus: "cmt_deep" })
    assert.ok(focused?.comments.some((view) => view.comment.id === "cmt_deep"), "a link to a reply brings its branch along")
    assert.deepEqual((await ada.community.getCommentBranch("cmt_deep")).map((view) => view.comment.id).sort(), ["cmt_deep", "cmt_root_44"])

    const answer = await ada.community.createComment(thread.id, { parentId: "cmt_root_03", body: "Answering an early one." })
    assert.equal(answer.rootId, "cmt_root_03")
    assert.equal((await world.db.get<ThreadComment>("threadComments", "cmt_root_03"))?.replyCount, 1)
  })

  /* ---------- problems and errors for the owners ------------------------------------- */
  await test("problems reach the circle's owner and co-owners, and only them", async () => {
    const world = await createWorld()
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    await root.community.setSiteRole(bo.id, "admin")
    const make = (id: string, kind: FeedbackInboxKind, createdAt: string, userId: string | null): Feedback => ({
      id,
      kind,
      message: `${kind} ${id}`,
      userId,
      account: { verified: Boolean(userId), userId },
      replyTo: userId ? "ada@example.com" : null,
      connection: { userAgent: "Mozilla/5.0" },
      details: { where: { url: "https://circle.example/write/p_1?draft=2" }, recentProblems: [{ at: createdAt, kind: "console-error", message: "Save failed" }] },
      emailed: false,
      status: "open",
      createdAt,
      sortKey: `${createdAt}${id}`,
    })
    await world.db.put("feedback", make("fb_1", "problem", "2026-10-01T10:00:00.000Z", ada.id))
    await world.db.put("feedback", make("fb_2", "problem", "2026-10-02T10:00:00.000Z", null))

    // Writers can't read what others sent, or change it.
    await expectError(() => ada.community.listFeedback({ kind: "problem" }), "forbidden")
    await expectError(() => ada.community.setFeedbackStatus("fb_1", "done"), "forbidden")
    await expectError(() => bo.community.listFeedback({ kind: "everything" as FeedbackInboxKind }), "invalid")
    await expectError(() => bo.community.listFeedback({ kind: "idea" as FeedbackInboxKind }), "invalid")

    // The owners answer it: newest first, with the writer when there is one.
    const problems = await bo.community.listFeedback({ kind: "problem" })
    assert.deepEqual(problems.items.map((view) => view.feedback.id), ["fb_2", "fb_1"])
    assert.equal(problems.items[0].writer, null)
    assert.equal(problems.items[1].writer?.id, ada.id)
    assert.equal((await root.community.getAdminOverview()).problems, 2)

    // Done moves it out of the open list, says who, and can be undone.
    await bo.community.setFeedbackStatus("fb_1", "done")
    assert.deepEqual((await bo.community.listFeedback({ kind: "problem" })).items.map((view) => view.feedback.id), ["fb_2"])
    const done = (await bo.community.listFeedback({ kind: "problem", status: "done" })).items[0].feedback
    assert.equal(done.doneBy, bo.id)
    assert.equal((await root.community.getAdminOverview()).problems, 1)
    await bo.community.setFeedbackStatus("fb_1", "open")
    assert.equal((await bo.community.listFeedback({ kind: "problem", status: "done" })).items.length, 0)
    await expectError(() => bo.community.setFeedbackStatus("fb_missing", "done"), "not-found")
    await expectError(() => bo.community.setFeedbackStatus("fb_1", "sleeping" as never), "invalid")

    // Long lists come a page at a time.
    for (let index = 0; index < 30; index += 1) {
      await world.db.put("feedback", make(`fb_many_${String(index).padStart(2, "0")}`, "problem", `2026-10-04T10:${String(index).padStart(2, "0")}:00.000Z`, null))
    }
    const first = await root.community.listFeedback({ kind: "problem" })
    const second = await root.community.listFeedback({ kind: "problem", cursor: first.next })
    assert.equal(first.items.length, 25)
    assert.equal(second.next, null)
    assert.equal(new Set([...first.items, ...second.items].map((view) => view.feedback.id)).size, 32)

    // The email and the inbox read the same details; what the writer typed is escaped in the HTML.
    const email = formatFeedbackEmail({ ...make("fb_x", "problem", "2026-10-05T10:00:00.000Z", null), message: "<b>Index cards</b> please" })
    assert.ok(email.subject.startsWith("Problem report from someone not signed in"))
    assert.ok(email.html.includes("&lt;b&gt;Index cards&lt;/b&gt;") && !email.html.includes("<b>Index cards"))
    assert.equal(feedbackPath(make("fb_y", "problem", "2026-10-05T10:00:00.000Z", null)), "/write/p_1?draft=2")
    assert.ok(feedbackSections(make("fb_z", "problem", "2026-10-05T10:00:00.000Z", null)).some((section) => section.title === "Errors seen (newest first)"))
    assert.equal(
      describeBrowser({ browser: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1" } }),
      "Safari 18 on iOS 18.6",
    )
  })

  await test("errors in writers' browsers are grouped, counted, open again when they come back, and reach only the circle's owners", async () => {
    // What a browser sends is checked and cut to size; anything else isn't an error report.
    assert.equal(cleanProblemRequest({ kind: "console-error", message: "Nope" }), null)
    assert.equal(cleanProblemRequest({ kind: "error", message: "   " }), null)
    assert.equal(cleanProblemRequest("error"), null)
    const cleaned = cleanProblemRequest({ kind: "save-failed", message: "x".repeat(900), path: "/write/p_1", app: { version: "0.4.0", commit: 7 }, extra: "dropped" })
    assert.equal(cleaned?.message.length, 500)
    assert.deepEqual(cleaned?.app, { version: "0.4.0", commit: null })
    assert.equal(cleaned?.stack, null)
    assert.ok(cleaned && !("extra" in cleaned))

    // The same error about another project, chapter or count is the same error; another kind isn't.
    assert.equal(
      problemKey("save-failed", "Couldn't save “The Salt Orchard”: revision 41 of p_abc123def is older"),
      problemKey("save-failed", "Couldn't save “Brine”: revision 7 of p_zz99yy88xx is older"),
    )
    assert.notEqual(problemKey("error", "Cannot read properties of undefined"), problemKey("unhandled-rejection", "Cannot read properties of undefined"))
    const id = await problemId(problemKey("error", "Cannot read properties of undefined (reading 'title')"))
    assert.match(id, /^err_[0-9a-f]{20}$/)
    assert.equal(id, await problemId(problemKey("error", "Cannot read properties of undefined (reading 'title')")))

    const world = await createWorld()
    const root = await world.signUp("Root", "root_admin")
    world.admins.add(root.id)
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    await root.community.setSiteRole(bo.id, "admin")
    const sighting = (at: string, userId: string | null): Feedback => ({
      id,
      kind: "error",
      message: "Cannot read properties of undefined (reading 'title')",
      userId,
      account: { verified: Boolean(userId), userId },
      replyTo: null,
      connection: { country: "US" },
      details: { problem: { kind: "error", stack: "at Binder (app.js:1:2)" }, where: { url: "/write/p_1" }, browser: { userAgent: "Mozilla/5.0 Firefox/141.0" } },
      emailed: false,
      status: "open",
      createdAt: at,
      lastSeenAt: at,
      sortKey: `${at}${id}`,
      count: 1,
      writers: userId ? [userId] : [],
    })

    // The first time, the inbox hears about it; after that it only counts.
    const first = mergeProblem(null, sighting("2026-10-12T10:00:00.000Z", ada.id))
    assert.equal(first.announce, "new")
    await world.db.put("feedback", { ...first.record, emailed: true })
    const again = mergeProblem(await world.db.get<Feedback>("feedback", id), sighting("2026-10-12T11:00:00.000Z", bo.id))
    assert.equal(again.announce, null)
    assert.equal(again.record.count, 2)
    assert.deepEqual(again.record.writers, [ada.id, bo.id])
    assert.equal(again.record.createdAt, "2026-10-12T10:00:00.000Z", "first seen stays")
    assert.equal(again.record.lastSeenAt, "2026-10-12T11:00:00.000Z")
    assert.equal(again.record.emailed, true)
    await world.db.put("feedback", again.record)
    const anonymous = mergeProblem(again.record, sighting("2026-10-12T11:30:00.000Z", null))
    assert.deepEqual([anonymous.record.count, anonymous.record.writers?.length], [3, 2], "counted, without a writer to add")

    // Only the owner and co-owners read them, beside problems.
    await expectError(() => ada.community.listFeedback({ kind: "error" }), "forbidden")
    const errors = await bo.community.listFeedback({ kind: "error" })
    assert.deepEqual(errors.items.map((view) => view.feedback.id), [id])
    assert.equal(errors.items[0].writer?.id, bo.id, "the writer it last happened to")
    assert.equal((await root.community.getAdminOverview()).errors, 1)
    assert.equal((await bo.community.listFeedback({ kind: "problem" })).items.length, 0)

    // Marked done, it leaves the open list, and opens again (and the inbox hears) if it comes back.
    await bo.community.setFeedbackStatus(id, "done")
    assert.equal((await root.community.getAdminOverview()).errors, 0)
    const back = mergeProblem(await world.db.get<Feedback>("feedback", id), sighting("2026-10-13T09:00:00.000Z", ada.id))
    assert.equal(back.announce, "back")
    assert.deepEqual([back.record.status, back.record.doneBy, back.record.emailed, back.record.count], ["open", null, false, 3])

    // Only so many writers are kept on one error.
    let crowded = back.record
    for (let index = 0; index < PROBLEM_WRITERS_KEPT + 5; index += 1) crowded = mergeProblem(crowded, sighting("2026-10-13T10:00:00.000Z", `u_${index}`)).record
    assert.equal(crowded.writers?.length, PROBLEM_WRITERS_KEPT)

    // The email says it's an error, and when one comes back.
    const email = formatFeedbackEmail(again.record, "new")
    assert.ok(email.subject.startsWith("New error: “Cannot read properties"))
    assert.ok(email.text.includes("The error:") && email.text.includes("2 times, by 2 signed-in writers"))
    assert.ok(formatFeedbackEmail(back.record, "back").subject.startsWith("Error came back"))
    assert.ok(feedbackSections(again.record).some((section) => section.title === "The error"))

    // A page a browser names never leads off the circle.
    const at = (url: string) => feedbackPath({ details: { where: { url } } })
    assert.equal(at("//elsewhere.example/steal"), "/steal")
    assert.equal(at("/\\elsewhere.example"), "/")
    assert.equal(at("https://elsewhere.example/a?b=1"), "/a?b=1")
    assert.equal(at("an unknown page"), "an unknown page")
  })

  await test("a problem posted on GitHub carries what helps fix it, and nothing about the circle or who sent it", async () => {
    const circle = "https://salt-orchard-x7k2.up.railway.app"
    const stack = `at Binder (${circle}/_next/static/chunks/app-4f2a.js:10:5)\nat save@${circle}/_next/static/chunks/editor.js:3:9`
    const report = {
      kind: "problem" as const,
      message: `Saving “The Salt Orchard” went blank. ada@example.com saw it too, @maya_writes said. ${circle}/write/p_mf3k2x9a1b2c3d4e5f`,
      count: undefined,
      writers: undefined,
      details: {
        where: { url: `${circle}/write/p_mf3k2x9a1b2c3d4e5f`, title: "Chapter Nine — Ascrivia" },
        app: { version: "0.1.2", commit: "d8d8f8c0123456789" },
        browser: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7; rv:141.0) Gecko/20100101 Firefox/141.0" },
        screens: { editor: { project: "The Salt Orchard", chapter: "Chapter Nine", words: "She opened the gate." } },
        look: { preferences: { penName: "Ada Quill" } },
        recentPages: [{ at: "2026-12-07T10:00:00Z", path: "/u/ada" }],
        recentProblems: [
          { kind: "save-failed", message: "Couldn't save “Chapter Nine” for user 3f2b8c1e-9a4d-4e2f-8b7c-1d2e3f4a5b6c", stack },
          { kind: "console-error", message: "Draft text: She opened the gate." },
          { kind: "shown", message: "Shared with Ada Quill" },
          { kind: "error", message: "TypeError: Cannot read properties of undefined (reading 'title')", source: `${circle}/_next/static/chunks/app-4f2a.js:10:5`, stack },
        ],
      },
    }
    const url = new URL(githubIssueUrl(report))
    assert.equal(`${url.origin}${url.pathname}`, "https://github.com/jviars/ascrivia/issues/new")
    assert.equal(url.searchParams.get("template"), "bug_report.yml")
    // Every field it fills is a field of the issue form.
    const formIds = [...readFileSync(new URL("../.github/ISSUE_TEMPLATE/bug_report.yml", import.meta.url), "utf8").matchAll(/^\s+id: (\S+)$/gm)].map((match) => match[1])
    for (const key of url.searchParams.keys()) if (key !== "template" && key !== "title") assert.ok(formIds.includes(key), `${key} is a field of the form`)

    const all = decodeURIComponent(url.search)
    for (const secret of ["salt-orchard-x7k2", "railway.app", "ada@example.com", "maya_writes", "p_mf3k2x9a1b2c3d4e5f", "3f2b8c1e", "The Salt Orchard", "Chapter Nine", "She opened the gate", "Ada Quill", "/u/ada"]) {
      assert.ok(!all.includes(secret), `leaves out ${secret}`)
    }
    assert.ok(url.searchParams.get("what-happened")?.startsWith("Saving “…” went blank. [email] saw it too, @[someone] said. /write/[id]"))
    assert.equal(url.searchParams.get("version"), "0.1.2 (d8d8f8c01234)")
    assert.equal(url.searchParams.get("browser"), "Firefox 141 on macOS")
    const errors = url.searchParams.get("errors") ?? ""
    assert.ok(errors.startsWith("[save-failed] Couldn't save “…” for user [id]\nat Binder (/_next/static/chunks/app-4f2a.js:10:5)\nat save@/_next/static/chunks/editor.js:3:9"))
    assert.ok(errors.includes("[error] TypeError: Cannot read properties of undefined (reading 'title')\nat /_next/static/chunks/app-4f2a.js:10:5"))
    assert.ok(!errors.includes("console-error") && !errors.includes("[shown]"), "console messages and toasts stay in the circle")

    // A long report is cut to fit: the oldest errors first, then stacks, then the words, never past the limit.
    const long = githubIssueUrl({
      ...report,
      message: `${"🙂 It froze. ".repeat(400)}`,
      details: { ...report.details, recentProblems: Array.from({ length: 25 }, (_, index) => ({ kind: "error", message: `Error ${index}`, stack: "at x\n".repeat(400) })) },
    })
    assert.ok(long.length <= GITHUB_URL_MAX, `${long.length} fits`)
    const longUrl = new URL(long)
    assert.ok(longUrl.searchParams.get("what-happened")?.startsWith("🙂 It froze."))
    assert.equal(longUrl.searchParams.get("template"), "bug_report.yml")

    // An error the app hit says so, how often, and where in the code; not who it happened to.
    const error = new URL(
      githubIssueUrl({
        kind: "error",
        message: "Cannot read properties of undefined (reading 'title')",
        count: 3,
        writers: ["u_mf3k2x9a1b2c3d4e5f", "u_mf3k2x9a1b2c3d4e6a"],
        details: { problem: { kind: "error", source: `${circle}/_next/static/chunks/app.js:1:2`, stack }, where: { url: "/write/p_1" }, app: { version: "0.1.2" } },
      }),
    )
    assert.equal(error.searchParams.get("title"), "Error: Cannot read properties of undefined (reading 'title')")
    assert.match(error.searchParams.get("what-happened") ?? "", /on its own, 3 times, by 2 signed-in writers/)
    assert.ok(error.searchParams.get("errors")?.includes("at Binder (/_next/static/chunks/app-4f2a.js:10:5)"))
    assert.ok(!decodeURIComponent(error.search).includes("u_mf3k2x9a1b2c3d4e5f") && !decodeURIComponent(error.search).includes("railway.app"))
  })

  await test("pages attached to a thread are the chosen chapters only, and replies quote only their words", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const record = await ada.projects.create("Excerpted")
    const project = projectWithChapters(
      "Excerpted",
      [
        { title: "One", html: "<p>The tide came in sideways that year.</p>" },
        { title: "Two", html: "<p>Nobody spoke of the second chapter.</p>" },
      ],
      [{ id: "notes-1", label: "Notes", type: "document", sectionType: "notes" }],
    )
    await ada.projects.save(record.id, project, { baseRevision: record.revision })
    const thread = await ada.community.createThread({ title: "Does this opening work?", body: "", excerpt: { projectId: record.id, chapterIds: ["chapter-0"] } })
    assert.ok(thread.excerpt?.html.includes("tide came in sideways"))
    assert.ok(!thread.excerpt?.html.includes("second chapter"))
    assert.ok(!thread.excerpt?.html.includes("secret text"), "notes never come along")
    const quoted = await bo.community.createComment(thread.id, { parentId: null, body: "This line!", quote: "came in sideways" })
    assert.equal(quoted.quote, "came in sideways")
    await expectError(() => bo.community.createComment(thread.id, { parentId: null, body: "Hmm", quote: "words that aren't there" }), "invalid")
    await expectError(() => bo.community.createThread({ title: "Borrowing Ada's pages", body: "", excerpt: { projectId: record.id, chapterIds: ["chapter-0"] } }), "forbidden")
    const long = await ada.projects.create("Too Long")
    await ada.projects.save(long.id, projectWithChapters("Too Long", [{ title: "Huge", html: `<p>${words(7000)}</p>` }]), { baseRevision: long.revision })
    await expectError(() => ada.community.createThread({ title: "All of it", body: "", excerpt: { projectId: long.id, chapterIds: ["chapter-0"] } }), "invalid")
  })

  /* ---------- the owner's "Remove", sprints together and the circle's pages --------------- */

  await test("the owner and co-owners take down books, notes and challenges, and the writer is told why", async () => {
    const { world, ada, maya, ravi, record } = await setUpShare()
    const root = await world.signUpOwner()
    const work = await ada.community.publish(record.id, publishInput())
    const note = await maya.community.addWorkNote(work.id, "Spam, spam, spam.")
    await expectError(() => maya.community.takeDownBook(work.id, "No"), "forbidden")
    await expectError(() => root.community.takeDownBook("wrk_missing", "No"), "not-found")
    await expectError(() => root.community.takeDownBook(42 as unknown as string, "No"), "not-found")

    await root.community.deleteWorkNote(note.id)
    assert.equal((await ada.community.getWork(work.id))?.notes.length, 0)
    await maya.community.addWorkNote(work.id, "Another one.")
    await root.community.takeDownBook(work.id, "Copyright notice")
    assert.equal(await ada.community.getWork(work.id), null)
    assert.equal(await world.db.count("workNotes", { workId: work.id }), 0, "its notes go with it")
    assert.ok(!(await ravi.community.listLibrary()).some((entry) => entry.id === work.id))
    assert.ok(await ada.projects.get(record.id), "the writer keeps the project")
    const told = (await ada.community.listNotifications()).find((view) => view.notification.kind === "content-removed")
    assert.ok(told && told.notification.label.includes("Copyright notice") && told.notification.label.includes("Your project is still yours"))
    assert.equal(told.actor.id, HOUSE_USER_ID, "it comes from the circle, not from one person")

    // A challenge started by one writer is taken down by an owner, who tells the writer.
    const challenge = await ada.community.createChallenge({ title: "Buy my course", description: "", target: 100, startsOn: dayKey(), endsOn: dayKey(3) })
    assert.equal((await ravi.community.getChallenge(challenge.id))?.canManage, false)
    assert.equal((await root.community.getChallenge(challenge.id))?.canManage, true)
    assert.equal((await ada.community.getChallenge(challenge.id))?.canManage, true)
    await expectError(() => ravi.community.deleteChallenge(challenge.id), "forbidden")
    await root.community.deleteChallenge(challenge.id)
    assert.equal(await ada.community.getChallenge(challenge.id), null)
    assert.equal(await world.db.count("challengeEntries", { challengeId: challenge.id }), 0)
    assert.ok((await ada.community.listNotifications()).some((view) => view.notification.kind === "content-removed" && view.notification.label.includes("Buy my course")))
    // Taking down your own challenge tells nobody.
    const own = await ada.community.createChallenge({ title: "Mine", description: "", target: 100, startsOn: dayKey(), endsOn: dayKey(3) })
    const toldBefore = (await ada.community.listNotifications()).length
    await ada.community.deleteChallenge(own.id)
    assert.equal((await ada.community.listNotifications()).length, toldBefore)
    await ada.community.deleteChallenge(own.id)
  })

  await test("sprints together: anyone plans them, members join, reminders come once, and typed sprint words count", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const root = await world.signUpOwner()
    const record = await ada.projects.create("Sprint Book")
    const maya = world.demo(DEMO_IDS.maya)
    const soon = new Date(Date.now() + 10 * 60_000).toISOString()
    const plan = (title: string, startsAt: string, minutes: number) => ada.community.createGroupEvent({ title, description: "", startsAt, minutes })
    await expectError(() => plan("Hi", soon, 25), "invalid")
    await expectError(() => plan("Odd length", soon, 17), "invalid")
    await expectError(() => plan("Yesterday", new Date(Date.now() - 86_400_000).toISOString(), 25), "invalid")
    await expectError(() => plan("Far away", new Date(Date.now() + 200 * 86_400_000).toISOString(), 25), "invalid")
    await expectError(() => plan("No time", "someday", 25), "invalid")

    // The demo circle already has one planned, and anyone in the circle can plan another.
    const upcoming = await ada.community.listGroupEvents()
    assert.equal(upcoming[0]?.event.id, EVENT_ID)
    assert.equal(upcoming[0].status, "upcoming")
    assert.equal(upcoming[0].going, false)
    assert.equal(upcoming[0].host.id, DEMO_IDS.june)
    const event = await maya.community.createGroupEvent({ title: "Lunch sprint", description: "Words on.", startsAt: soon, minutes: 25 })
    assert.equal(event.goingCount, 1)
    await ada.community.rsvpGroupEvent(event.id, true)
    await ada.community.rsvpGroupEvent(event.id, true)
    assert.equal((await ada.community.listGroupEvents()).find((view) => view.event.id === event.id)?.going, true)
    assert.equal((await ada.community.getGroupEvent(event.id))?.event.goingCount, 2)
    assert.ok((await ada.community.listMyEvents()).some((view) => view.event.id === event.id))
    assert.ok(!(await ada.community.listMyEvents()).some((view) => view.event.id === EVENT_ID), "only the ones she's going to")
    const reminders = async () => (await ada.community.listNotifications()).filter((view) => view.notification.kind === "event-starting").length
    assert.equal(await reminders(), 1)
    assert.equal(await reminders(), 1, "reminded once")
    const reminder = (await ada.community.listNotifications()).find((view) => view.notification.kind === "event-starting")
    assert.equal(reminder?.notification.link, eventHref(event.id))
    assert.match(reminder?.notification.label ?? "", /starts in \d+ minutes?|has started/)
    assert.equal(reminder?.actor.id, HOUSE_USER_ID, "it comes from the circle's own account")

    await expectError(() => maya.community.rsvpGroupEvent(event.id, false), "invalid")
    await ada.community.rsvpGroupEvent(EVENT_ID, true)
    await ada.community.rsvpGroupEvent(EVENT_ID, false)
    assert.equal((await ada.community.getGroupEvent(EVENT_ID))?.event.goingCount, 3)

    await world.db.put("groupEvents", { ...event, startsAt: new Date(Date.now() - 5 * 60_000).toISOString() })
    await ada.community.recordSprint({ projectId: record.id, projectName: "Sprint Book", minutes: 5, words: 300, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), endedLocalHour: 12, eventId: event.id })
    await ada.community.recordSprint({ projectId: record.id, projectName: "Sprint Book", minutes: 5, words: 900, startedAt: new Date().toISOString(), endedAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(), endedLocalHour: 12, eventId: event.id })
    const detail = await ada.community.getGroupEvent(event.id)
    assert.equal(detail?.status, "live")
    assert.equal(detail?.participants.find((participant) => participant.user.id === ada.id)?.words, 300, "a sprint from before the event doesn't count")
    assert.equal(detail?.canManage, false)
    assert.equal((await maya.community.getGroupEvent(event.id))?.canManage, true)
    assert.equal((await root.community.getGroupEvent(event.id))?.canManage, true, "and so does the owner")

    // Whoever planned it, or the owner, cancels it, and the people going hear.
    await expectError(() => ada.community.cancelGroupEvent(event.id), "forbidden")
    await maya.community.cancelGroupEvent(event.id)
    assert.equal((await ada.community.getGroupEvent(event.id))?.status, "cancelled")
    assert.ok((await ada.community.listNotifications()).some((view) => view.notification.kind === "event-starting" && /cancelled the sprint/.test(view.notification.label)))
    await expectError(() => ada.community.rsvpGroupEvent(event.id, true), "invalid")
    await root.community.cancelGroupEvent(EVENT_ID)
    assert.equal((await ada.community.getGroupEvent(EVENT_ID))?.status, "cancelled")
    assert.equal(await ada.community.getGroupEvent("evt_missing"), null)
    assert.ok((await ada.community.listGroupEvents({ past: true })).some((view) => view.event.id === event.id), "cancelled ones go to the past")
  })

  await test("the circle's pages keep their history, anyone can write them, and an edit made from an old version is refused", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const root = await world.signUpOwner()
    const maya = world.demo(DEMO_IDS.maya)
    const page = await maya.community.saveGroupPage({ title: "Reading list", body: "**Start** here" })
    assert.equal(page.slug, "reading-list")
    assert.equal(page.revision, 1)
    assert.equal((await maya.community.saveGroupPage({ title: "Reading list", body: "Another" })).slug, "reading-list-2")
    await expectError(() => ada.community.saveGroupPage({ title: "   ", body: "No title" }), "invalid")

    // Anyone in the circle edits it, starting from the version they saw.
    const edited = await ada.community.saveGroupPage({ slug: "reading-list", title: "Reading list", body: "Earthsea first.", baseRevision: 1 })
    assert.equal(edited.revision, 2)
    assert.equal(edited.updatedBy, ada.id)
    assert.equal(edited.history[0].body, "**Start** here")
    await expectError(() => maya.community.saveGroupPage({ slug: "reading-list", title: "Reading list", body: "Stale", baseRevision: 1 }), "invalid")
    await expectError(() => ada.community.saveGroupPage({ slug: "nowhere", title: "Missing", body: "x" }), "not-found")
    assert.equal((await ada.community.saveGroupPage({ slug: "reading-list", title: "Reading list", body: "Earthsea first.", baseRevision: 2 })).revision, 2, "saving what's already there changes nothing")
    const read = await bo.community.getGroupPage("reading-list")
    assert.equal(read?.page.history.length, 1)
    assert.equal(read?.updatedBy.id, ada.id)
    assert.equal(read?.canDelete, false)
    assert.equal((await root.community.getGroupPage("reading-list"))?.canDelete, true)
    assert.deepEqual((await bo.community.listGroupPages()).pages.map((entry) => entry.slug), ["how-we-give-notes", "start-here", "reading-list", "reading-list-2"])

    // Only the owner and co-owners delete one.
    await expectError(() => ada.community.deleteGroupPage("reading-list-2"), "forbidden")
    await root.community.deleteGroupPage("reading-list-2")
    await root.community.deleteGroupPage("reading-list-2")
    assert.equal((await bo.community.listGroupPages()).pages.length, 3)
    assert.equal(await bo.community.getGroupPage("reading-list-2"), null)
  })

  await test("user text is plain text and only http(s) links become links", () => {
    const segments = splitLinks("See https://example.com/path. Not javascript:alert(1) or <b>bold</b>")
    const links = segments.filter((segment) => segment.kind === "link")
    assert.equal(links.length, 1)
    assert.equal(links[0].kind === "link" && links[0].href, "https://example.com/path")
    assert.ok(segments.some((segment) => segment.kind === "text" && segment.value.includes("<b>bold</b>")))
    assert.equal(cleanUserText("  hi\n\n\n\nthere  ", 100), "hi\n\nthere")
    assert.equal(cleanUserText("x".repeat(50), 10).length, 10)
  })

  /* ---------- demo world ---------------------------------------------------- */

  await test("the demo world seeds once and holds together", async () => {
    const db: CloudDb = makeDb()
    await ensureDemoWorld(db)
    const users = await db.getAll<User>("users")
    await ensureDemoWorld(db)
    assert.equal((await db.getAll<User>("users")).length, users.length)
    assert.equal(users.filter((user) => !user.house).length, 6)
    assert.equal(users.filter((user) => user.house).map((user) => user.id).join(), HOUSE_USER_ID, "the circle's own account")
    const ids = new Set(users.map((user) => user.id))
    for (const user of users) {
      for (const badgeId of user.profile.featuredBadges) assert.ok(getBadge(badgeId), `unknown badge ${badgeId}`)
      if (user.profile.currentProjectId) assert.ok(await db.get("projects", user.profile.currentProjectId))
    }
    for (const award of await db.getAll<{ id: string; badgeId: string }>("badgeAwards")) assert.ok(getBadge(award.badgeId), `unknown keepsake ${award.badgeId}`)
    const works = await db.getAll<{ id: string; ownerId: string; chapters: unknown[] }>("published")
    assert.ok(works.every((work) => ids.has(work.ownerId) && work.chapters.length > 1))
    assert.ok(Object.values(WORK_IDS).every((id) => works.some((work) => work.id === id)))
    const meta = await db.get<{ id: string; version: number }>("meta", "seed")
    assert.equal(meta?.version, SEED_VERSION)

    // One circle: its board, a sprint together and its pages, all with people who exist.
    const groups = await db.getAll<Group>("groups")
    assert.deepEqual(groups.map((group) => group.id), [CIRCLE_ID])
    const threads = await db.getAll<Thread>("threads")
    const comments = await db.getAll<ThreadComment>("threadComments")
    assert.ok(threads.length >= 10 && comments.length >= 10)
    assert.ok(threads.every((thread) => ids.has(thread.authorId)))
    assert.ok(comments.every((comment) => ids.has(comment.authorId) && threads.some((thread) => thread.id === comment.threadId)))
    for (const thread of threads) assert.equal(thread.commentCount, comments.filter((comment) => comment.threadId === thread.id).length, thread.title)
    assert.equal((await db.getAll("groupEvents")).length, 1)
    assert.equal((await db.getAll("eventRsvps")).length, 3)
    assert.deepEqual((await db.getAll<GroupPage>("groupPages")).map((page) => page.slug).sort(), ["how-we-give-notes", "start-here"])
    // Nothing of a world of many groups is left over: no friends, memberships or pen names to find.
    for (const collection of ["blocks", "shares", "notifications", "challenges", "siteRoles"] as const) assert.equal((await db.getAll(collection)).length, 0, collection)
  })

  await test("demo books never include their writers' private notes", async () => {
    const db = makeDb()
    await ensureDemoWorld(db)
    const listed = await db.getAll<{ id: string }>("published")
    assert.ok(listed.length > 0)
    for (const { id } of listed) {
      const work = await db.get<{ id: string; chapters: { html: string }[] }>("published", id)
      assert.ok(work && !work.chapters.some((chapter) => chapter.html.includes("never shared")))
    }
    const record = await db.get<{ id: string; project: AscriviaProject }>("projects", "demo_prj_theo")
    assert.ok(record)
    assert.ok(!buildShareBook(record.project, null).chapters.some((chapter) => chapter.html.includes("never shared")))
  })

  await test("community errors carry a code the UI can act on", () => {
    const error = new CommunityError("forbidden", "No")
    assert.equal(error.code, "forbidden")
  })

  /* ---------- the writing record ------------------------------------------ */
  await test("the writing record splits typed from brought-in words and counts sittings", () => {
    const start = Date.parse("2026-03-01T09:00:00Z")
    let state = { record: {}, activity: EMPTY_ACTIVITY } as ReturnType<typeof addToWritingRecord>
    state = addToWritingRecord(state.record, "2026-03-01", { typed: 100, broughtIn: 0 }, state.activity, start)
    state = addToWritingRecord(state.record, "2026-03-01", { typed: 50, broughtIn: 0 }, state.activity, start + 20_000)
    state = addToWritingRecord(state.record, "2026-03-01", { typed: 0, broughtIn: 200 }, state.activity, start + 120_000)
    // Two hours later is a new sitting.
    state = addToWritingRecord(state.record, "2026-03-01", { typed: 50, broughtIn: 0 }, state.activity, start + 2 * 3_600_000)
    assert.deepEqual(state.record["2026-03-01"], { typed: 200, broughtIn: 200, sessions: 2, minutes: 3 })

    const project = createEmptyProject("Record")
    project.settings.targetsSettings.writingRecord = state.record
    project.settings.targetsSettings.dailyWordHistory = { "2026-02-20": 1000, "2026-03-01": 400 }
    const summary = summarizeWritingRecord(project, 250)
    assert.equal(summary.daysWritten, 2)
    assert.equal(summary.typedWords, 200)
    assert.equal(summary.broughtInWords, 200)
    // Words from before the record began, plus the words the project arrived with.
    assert.equal(summary.earlierWords, 1000 + 250)
    assert.equal(typedShare(summary), 0.5)
    assert.equal(summary.recordSince, "2026-03-01")
    // The record survives normalizing, and junk in it doesn't.
    const normalized = normalizeProject({ ...project, settings: { ...project.settings, targetsSettings: { ...project.settings.targetsSettings, writingRecord: { ...state.record, nonsense: { typed: 5 }, "2026-03-02": { typed: -4 } } } } })
    assert.deepEqual(Object.keys(normalized.settings.targetsSettings.writingRecord), ["2026-03-01"])
  })

  await test("a published book shows how it was written only when the writer chooses", async () => {
    const { ada, maya, record } = await setUpShare()
    const project = structuredClone(record.project)
    project.settings.targetsSettings.dailyWordHistory = { [dayKey()]: 120 }
    project.settings.targetsSettings.writingRecord = { [dayKey()]: { typed: 100, broughtIn: 20, sessions: 1, minutes: 30 } }
    const saved = await ada.projects.save(record.id, project, { baseRevision: record.revision })
    const input = { title: "Shared Book", blurb: "", genres: [], contentNotes: "", coverColor: "#4b5d8c", coverMediaId: null, mode: "full" as const, excerptChapters: 1 }
    const work = await ada.community.publish(saved.id, { ...input, showWritingRecord: true })
    assert.equal(work.writingRecord?.typedWords, 100)
    assert.equal((await maya.community.getWork(work.id))?.work.writingRecord?.sessions, 1)
    const hidden = await ada.community.publish(saved.id, { ...input, showWritingRecord: false })
    assert.equal(hidden.writingRecord, null)
  })

  /* ---------- how friends read ---------------------------------------------- */
  await test("readers' reactions and how far they got reach the writer, and nobody else", async () => {
    const { ada, maya, world, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
    assert.ok(share)
    const [first, second] = listShareableChapters(record.project)
    assert.equal(await ada.community.getReadingReport(record.id).then((report) => report?.readers.length), 0)

    await maya.community.addReaderReaction(share.id, { chapterId: first.id, quote: "first chapter", kind: "loved" })
    await maya.community.addReaderReaction(share.id, { chapterId: first.id, quote: "first chapter", kind: "loved" })
    await expectError(() => maya.community.addReaderReaction(share.id, { chapterId: first.id, quote: "first", kind: "angry" as never }), "invalid")
    await expectError(() => maya.community.addReaderReaction(share.id, { chapterId: first.id, quote: "", kind: "laughed" }), "invalid")

    await maya.community.recordReadingProgress(share.id, { chapterId: first.id, fraction: 0.5 })
    await maya.community.recordReadingProgress(share.id, { chapterId: first.id, fraction: 0.2 })
    let report = await ada.community.getReadingReport(record.id)
    assert.equal(report?.readers[0].chapters[first.id], 0.5, "going back a page doesn't undo reading")
    assert.equal(report?.readers[0].finished, false)
    await maya.community.recordReadingProgress(share.id, { chapterId: second.id, fraction: 1 })
    report = await ada.community.getReadingReport(record.id)
    assert.equal(report?.readers[0].finished, true)
    assert.equal(report?.readers[0].lastChapterId, second.id)
    assert.equal(report?.reactions.length, 1)
    assert.equal(report?.reactions[0].reaction.kind, "loved")
    assert.ok(report?.reactions[0].position !== null && (report?.reactions[0].position ?? -1) >= 0)
    assert.equal((await maya.community.getMyStats()).manuscriptsReadThrough, 1)

    // Readers on a read-only share can't react, but their reading still counts.
    await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "reader" }], chapterIds: null })
    await expectError(() => maya.community.addReaderReaction(share.id, { chapterId: first.id, quote: "first chapter", kind: "laughed" }), "forbidden")
    await maya.community.recordReadingProgress(share.id, { chapterId: first.id, fraction: 1 })
    // People not on the share can't record reading or see the report.
    const theo = world.demo(DEMO_IDS.theo)
    await expectError(() => theo.community.recordReadingProgress(share.id, { chapterId: first.id, fraction: 1 }), "forbidden")
    await expectError(() => theo.community.getReadingReport(record.id), "forbidden")
  })

  /* ---------- challenges ------------------------------------------------- */
  await test("challenges count words added between their dates, across a writer's projects", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const challenge = await ada.community.createChallenge({ title: "Week of words", description: "", target: 100, startsOn: dayKey(), endsOn: dayKey(6) })
    // Words typed count; words pasted in ("broughtIn") never do.
    const withHistory = async (name: string, history: Record<string, number>, pasted = 0) => {
      const created = await ada.projects.create(name)
      const project = structuredClone(created.project)
      project.settings.targetsSettings.dailyWordHistory = Object.fromEntries(Object.entries(history).map(([day, words]) => [day, words + (day === dayKey() ? pasted : 0)]))
      project.settings.targetsSettings.writingRecord = Object.fromEntries(
        Object.entries(history).map(([day, words]) => [day, { typed: words, broughtIn: day === dayKey() ? pasted : 0, sessions: 1, minutes: 5 }]),
      )
      await ada.projects.save(created.id, project, { baseRevision: created.revision })
    }
    await withHistory("One", { [dayKey()]: 60, [dayKey(-3)]: 500 }, 4000)
    await withHistory("Two", { [dayKey()]: 50 })

    const finished = await ada.community.syncChallengeProgress()
    assert.equal(finished.length, 1)
    assert.equal(finished[0].words, 110, "words from before the challenge, and pasted words, don't count")
    assert.deepEqual(await ada.community.syncChallengeProgress(), [])
    const feed = await ada.community.listActivity()
    assert.ok(feed.some((view) => view.event.kind === "challenge-finished" && view.event.challengeId === challenge.id))
    assert.equal((await ada.community.getMyStats()).challengesFinished, 1)

    await bo.community.joinChallenge(challenge.id)
    const detail = await bo.community.getChallenge(challenge.id)
    assert.equal(detail?.participantCount, 2)
    assert.equal(detail?.totalWords, 110)
    assert.equal(detail?.mine?.words, 0)
    assert.equal(detail?.status, "running")
    assert.equal(detail?.participants[0].finished, true)
    await bo.community.leaveChallenge(challenge.id)
    assert.equal((await bo.community.getChallenge(challenge.id))?.participantCount, 1)

    await expectError(() => bo.community.deleteChallenge(challenge.id), "forbidden")
    await ada.community.deleteChallenge(challenge.id)
    assert.equal(await bo.community.getChallenge(challenge.id), null)

    for (const bad of [
      { target: 50, startsOn: dayKey(), endsOn: dayKey(3) },
      { target: 1000, startsOn: dayKey(3), endsOn: dayKey() },
      { target: 1000, startsOn: dayKey(-9), endsOn: dayKey(-3) },
      { target: 1000, startsOn: dayKey(), endsOn: dayKey(400) },
      { target: 1000, startsOn: "soon", endsOn: dayKey(3) },
    ]) {
      await expectError(() => ada.community.createChallenge({ title: "Bad", description: "", ...bad }), "invalid")
    }
  })

  await test("challenges belong to the circle: everyone sees them and can join, and the starter or an owner takes them down", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const cy = await world.signUp("Cy", "cy_writes")
    const challenge = await ada.community.createChallenge({ title: "Owl month", description: "We write after midnight.", target: 1000, startsOn: dayKey(), endsOn: dayKey(29) })
    const seen = (await bo.community.listChallenges()).find((view) => view.challenge.id === challenge.id)
    assert.equal(seen?.host.id, ada.id)
    assert.equal(seen?.status, "running")
    assert.equal(seen?.participantCount, 1)
    assert.equal(seen?.mine, null)
    assert.equal(seen?.canManage, false)
    assert.equal(seen && "group" in seen, false, "it isn't in a group; the whole circle can see it")
    assert.equal((await bo.community.getChallenge(challenge.id))?.challenge.description, "We write after midnight.")
    assert.equal("groupId" in challenge, false)

    await bo.community.joinChallenge(challenge.id)
    await bo.community.joinChallenge(challenge.id)
    assert.equal((await cy.community.getChallenge(challenge.id))?.participantCount, 2)
    assert.equal((await bo.community.listChallenges())[0].mine?.userId, bo.id)

    // Blocking either way hides it, and an ended one can't be joined.
    await cy.community.block(ada.id)
    assert.ok(!(await cy.community.listChallenges()).some((view) => view.challenge.id === challenge.id))
    assert.equal(await cy.community.getChallenge(challenge.id), null)
    await expectError(() => cy.community.joinChallenge(challenge.id), "forbidden")
    await world.db.put("challenges", { ...challenge, id: "chl_over", startsOn: dayKey(-9), endsOn: dayKey(-3) })
    await expectError(() => bo.community.joinChallenge("chl_over"), "invalid")
    await expectError(() => bo.community.joinChallenge("chl_missing"), "not-found")
    assert.equal((await bo.community.listChallenges()).at(-1)?.status, "ended")

    // A paused writer doesn't start one.
    const root = await world.signUpOwner()
    await root.community.suspendWriter(bo.id, { reason: "Spam", days: 3 })
    await expectError(() => bo.community.createChallenge({ title: "Spam week", description: "", target: 100, startsOn: dayKey(), endsOn: dayKey(3) }), "forbidden")
  })

  /* ---------- the account server (app/api/cloud) ------------------------ */
  await test("the owner ids set on the server are read from a list, and only the server signs its own housekeeping calls", async () => {
    assert.deepEqual(Array.from(parseAdminIds(" a1, b2\nc3 ,, ")), ["a1", "b2", "c3"])
    assert.deepEqual(Array.from(parseAdminIds(undefined)), [])
    const token = await signValue("secret", SIGNING_LABELS.cron, "maintenance")
    assert.equal(await readSigned("secret", SIGNING_LABELS.cron, token), "maintenance")
    assert.equal(await readSigned("other", SIGNING_LABELS.cron, token), null, "another server's secret")
    assert.equal(await readSigned("secret", SIGNING_LABELS.cron, `${token}x`), null, "a changed signature")
    assert.equal(await readSigned("secret", SIGNING_LABELS.cron, null), null)
    // Owners from the server are owners whatever the database says, and show as set on the server.
    const world = await createWorld(false)
    const root = await world.signUpOwner()
    const ada = await world.signUp("Ada", "ada")
    assert.deepEqual(await root.community.getMyAccess(), { admin: true, role: "owner" })
    assert.equal((await root.community.listSiteTeam())[0].fromServer, true)
    assert.equal(await world.db.get("siteRoles", root.id), null, "nothing is kept in the database for it")
    assert.deepEqual(await ada.community.getMyAccess(), { admin: false, role: null })
  })

  await test("ids and dates are only taken as text, and a removed account's sign-in gets nothing", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_text")
    const mallory = await world.signUp("Mallory", "mallory_text")
    const mine = await mallory.projects.create("Mine")
    const theirs = await ada.projects.importProject(projectWithChapters("Private", [{ title: "One", html: "<p>Nobody else reads this.</p>" }]))
    await ada.community.publish(theirs.id, { title: "Private", blurb: "", genres: [], contentNotes: "", coverColor: "#4b5d8c", coverMediaId: null, mode: "unlisted", excerptChapters: 1 })
    // An object where an id belongs would be read as a range taking in Ada's book.
    await expectError(() => mallory.community.getPublishedForProject({ gte: mine.id } as never), "not-found")

    const dates = { title: "Week", description: "", target: 100, startsOn: dayKey(), endsOn: dayKey(3) }
    await expectError(() => ada.community.createChallenge({ ...dates, startsOn: [dayKey()], endsOn: [dayKey(3)] } as never), "invalid")
    // One kept before that check leaves the board working.
    await ada.community.createChallenge(dates)
    await ada.community.createChallenge({ ...dates, title: "Another" })
    const [kept] = await world.db.getAll<Challenge>("challenges")
    await world.db.put("challenges", { ...kept, startsOn: [kept.startsOn] } as never)
    assert.equal((await ada.community.listChallenges()).length, 1)

    // A project needs its settings.
    const held = await ada.projects.get(theirs.id)
    const { settings: _settings, ...bare } = held.project
    await expectError(() => ada.projects.save(theirs.id, bare as never, { baseRevision: held.revision }), "invalid")

    const gone = await dispatchCloudCall({ service: "projects", method: "list", args: [] }, { db: world.db, identity: { userId: "usr_removed", displayName: null, handle: null } })
    assert.equal(!gone.ok && gone.error.code, "signed-out")
  })

  await test("the server only runs listed methods", async () => {
    const db = makeDb()
    const identity = { userId: "usr_server_a", displayName: "Ada", handle: "ada_server" }
    for (const call of [
      { service: "community", method: "saveImage", args: [] },
      { service: "community", method: "constructor", args: [] },
      { service: "projects", method: "__proto__", args: [] },
      { service: "admin", method: "list", args: [] },
      { service: "projects", method: "list", args: "not an array" },
      null,
    ]) {
      const result = await dispatchCloudCall(call, { db, identity })
      assert.equal(result.ok, false)
      if (!result.ok) assert.equal(result.error.code, "invalid")
    }
  })

  await test("none of the hosted site's features reach the server: groups, friend requests, Discover, critique, beta readers, messages, pen names, serials, plans or ink", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_always")
    const removed = [
      // Groups, and looking after many of them.
      "listGroups", "listSuggestedGroups", "listMyGroups", "getGroup", "createGroup", "updateGroup", "closeGroup", "reopenGroup", "joinGroup", "leaveGroup", "markGroupSeen",
      "listMembers", "approveMember", "removeMember", "setMemberRole", "setMemberFlair", "transferGroup", "banFromGroup", "unbanFromGroup", "listGroupBans", "setGroupAutoJoin",
      "createGroupInvite", "listGroupInvites", "revokeGroupInvite", "acceptInvite", "adminListGroups", "clearGroupPictures",
      // Friends: everyone in the circle is one.
      "searchUsers", "listFriends", "listFriendRequests", "sendFriendRequest", "respondToFriendRequest", "cancelFriendRequest", "unfriend",
      // Votes, saved posts, reports, held posts, the moderators' log and notes, messages to moderators.
      "voteThread", "voteComment", "saveItem", "listSaved", "listFollowing", "report", "listReports", "resolveReport", "listModLog", "listHeld", "reviewHeld", "getMemberHistory", "addModNote", "deleteModNote",
      "listModmail", "listMyModmail", "getModmail", "startModmail", "replyModmail", "setModmailStatus", "takeDown", "clearProfile",
      // Critique credits, beta readers, Discover, pen names, serials.
      "getCritiqueWallet", "markCritiqueHelpful", "grantCredits", "volunteerForBeta", "withdrawBetaOffer", "listBetaOffers", "respondToBetaOffer", "setBetaOpen", "listBetaBoard",
      "listDiscover", "setWorkDiscoverable", "listMyPenNames", "savePenName", "deletePenName", "getPenName", "getSerial", "releaseNextChapter", "setSerialPaused",
      // Plans, the trial, ink and billing.
      "getMyPlan", "chooseKeptProject", "getAdminPlans", "grantPlus", "revokePlusGrant", "openBillingPortal", "getPlusLosses", "getInk", "buyPack", "listBoughtPacks", "grantInk", "syncEarnings",
    ]
    for (const method of removed) {
      assert.ok(!(COMMUNITY_METHODS as readonly string[]).includes(method), `${method} is still listed`)
      const result = await dispatchCloudCall({ service: "community", method, args: [] }, { db: world.db, identity: { userId: ada.id, displayName: "Ada", handle: "ada_always" } })
      assert.equal(result.ok, false, method)
      assert.equal(!result.ok && result.error.code, "invalid", method)
    }
    await ada.projects.create("First book")
    await ada.projects.create("Second book")
    for (const days of [25, 30, 31]) {
      await world.db.put("users", { ...(await world.db.get<User>("users", ada.id))!, createdAt: new Date(Date.now() - days * 86_400_000).toISOString() })
      const notes = (await ada.community.listNotifications()).map((view) => view.notification)
      assert.ok(!notes.some((notification) => notification.id.startsWith("ntf_trial-")), `nothing about a trial ${days} days in`)
    }
    // What's left is the circle: every listed method is real, and there are no repeats.
    assert.equal(new Set(COMMUNITY_METHODS).size, COMMUNITY_METHODS.length)
    for (const method of ["getCircle", "listCircleMembers", "setCircleName", "createInvite", "listInvites", "revokeInvite", "getInvite", "takeDownBook"]) {
      assert.ok((COMMUNITY_METHODS as readonly string[]).includes(method), `${method} should be listed`)
    }
  })

  await test("signed-out calls to the server are refused, except what joining a circle needs", async () => {
    const { db } = await createWorld()
    const refused = await dispatchCloudCall({ service: "projects", method: "list", args: [] }, { db, identity: null })
    assert.ok(!refused.ok && refused.error.code === "signed-out" && refused.error.kind === "ProjectStoreError")
    // Nothing in a circle is open to visitors: not its books, profiles, challenges, board or settings.
    for (const [method, args] of [
      ["listLibrary", []],
      ["getWork", [WORK_IDS.orchard]],
      ["getProfile", ["mary_shelley"]],
      ["getChallenge", ["chl_open"]],
      ["listChallenges", []],
      ["getCircle", []],
      ["listThreads", [{}]],
      ["getThread", ["demo_thr_welcome"]],
      ["getSiteInfo", []],
      ["listInvites", []],
    ] as const) {
      const visitor = await dispatchCloudCall({ service: "community", method, args }, { db, identity: null })
      assert.ok(!visitor.ok && visitor.error.code === "signed-out" && visitor.error.kind === "CommunityError", method)
    }
    // Every other method of every service is refused the same way.
    const allowed = new Set(["community.getInvite", "account.handleAvailable"])
    for (const [service, methods] of Object.entries(SERVICE_METHODS)) {
      for (const method of methods) {
        if (allowed.has(`${service}.${method}`)) continue
        const result = await dispatchCloudCall({ service, method, args: [] }, { db, identity: null })
        assert.ok(!result.ok && result.error.code === "signed-out", `${service}.${method}`)
      }
    }
    // Someone holding an invite link sees whose it is, and picks a handle, before they have an account.
    const invite = await dispatchCloudCall({ service: "community", method: "getInvite", args: ["no-such-invite"] }, { db, identity: null })
    assert.ok(invite.ok && invite.value === null)
    const handle = await dispatchCloudCall({ service: "account", method: "handleAvailable", args: ["fresh_handle"] }, { db, identity: null })
    assert.ok(handle.ok && (handle.value as { available: boolean }).available)
  })

  await test("a new account gets its profile on first sign-in, once, and is in the circle with a hello", async () => {
    const db = makeDb()
    await ensureForum(db)
    const identity = { userId: "usr_new_writer", displayName: "Nell Ward", handle: "nell_writes", provisioned: true }
    const first = await createAccountService(db, identity).ensureProfile()
    assert.equal(first.id, identity.userId)
    assert.equal(first.handle, "nell_writes")
    assert.equal(first.displayName, "Nell Ward")
    assert.equal(first.house, undefined)
    const again = await createAccountService(db, identity).ensureProfile()
    assert.equal(again.createdAt, first.createdAt)
    assert.equal((await db.find("users", { handle: "nell_writes" })).length, 1)
    // Nothing to join: she is in the circle at once, and her coming in is one piece of news, once.
    const joined = await db.find<ActivityEvent>("activity", { actorId: identity.userId, kind: "joined" })
    assert.equal(joined.length, 1)
    assert.equal(joined[0].createdAt, first.createdAt)
    assert.equal((await createLocalCommunityApi(db, () => identity.userId).getCircle()).memberCount, 1)
    // Someone who asked for the same handle, which was taken in the meantime, gets one close to it.
    const second = await createAccountService(db, { userId: "usr_second", displayName: "Nell Two", handle: "nell_writes", provisioned: true }).ensureProfile()
    assert.notEqual(second.handle, "nell_writes")
    assert.ok(second.handle.startsWith("nell_writes"))
    assert.equal(await db.count("activity", { kind: "joined" }), 2)
    await expectError(() => createAccountService(db, null).ensureProfile(), "signed-out")
  })

  await test("handle checks at sign-up catch taken, reserved and malformed handles", async () => {
    const db = makeDb()
    await createAccountService(db, { userId: "usr_taken", displayName: "Taken", handle: "taken_handle", provisioned: true }).ensureProfile()
    const account = createAccountService(db, null)
    assert.deepEqual(await account.handleAvailable("fresh_handle"), { available: true, problem: null })
    assert.equal((await account.handleAvailable("Taken_Handle")).available, false)
    assert.equal((await account.handleAvailable("ascrivia_team")).available, false)
    assert.equal((await account.handleAvailable("admin")).available, false)
    assert.equal((await account.handleAvailable("no spaces")).available, false)
  })

  await test("unexpected server errors reach the browser as a plain message, never the details", async () => {
    const fail = async (): Promise<never> => {
      throw new Error("relation public.records password=hunter2 does not exist")
    }
    const working = createMemoryDb()
    await working.put("users", { id: "usr_x" })
    const broken: CloudDb = { ...working, find: fail, query: fail }
    const logged: unknown[] = []
    const result = await dispatchCloudCall(
      { service: "projects", method: "list", args: [] },
      { db: broken, identity: { userId: "usr_x", displayName: null, handle: null }, onUnexpectedError: (error) => logged.push(error) },
    )
    assert.ok(!result.ok)
    if (!result.ok) {
      assert.equal(result.error.message, SERVER_TROUBLE)
      assert.ok(!JSON.stringify(result).includes("hunter2"))
    }
    assert.equal(logged.length, 1)
  })

  await test("images round-trip, and only their owner's account can store them", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    // A 1x1 PNG.
    const png = Uint8Array.from(
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
    )
    const mediaId = await writer.community.saveImage(new Blob([png], { type: "image/png" }), { width: 1, height: 1 }, "avatar")
    const back = await writer.community.getImage(mediaId)
    assert.ok(back)
    assert.deepEqual(new Uint8Array(await back.arrayBuffer()), png)
    await expectError(() => writer.community.saveImage(new Blob(["<svg/>"], { type: "image/svg+xml" }), { width: 1, height: 1 }, "avatar"), "invalid")
    // Another writer can't wear someone else's image.
    const other = await world.signUp("Bo", "bo_reads")
    await expectError(() => other.community.updateMe({ avatarMediaId: mediaId }), "invalid")
    // Books uploaded to read keep their files as media too, but don't use up the hour's pictures.
    for (let index = 0; index < 40; index += 1) {
      await world.db.put("media", { id: `file_${index}`, ownerId: writer.id, blob: new Blob(["%PDF-1.7"], { type: "application/pdf" }), mime: "application/pdf", width: 0, height: 0, createdAt: new Date().toISOString() })
    }
    assert.ok(await writer.community.saveImage(new Blob([png], { type: "image/png" }), { width: 1, height: 1 }, "cover"))
  })

  await test("a project's cover picture shows on its shelf, outlasts saves, and can go back to the title", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    const png = Uint8Array.from(
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
    )
    const record = await writer.projects.create("Lighthouse")
    assert.equal((await writer.projects.list())[0].coverMediaId, null)
    const mediaId = await writer.community.saveImage(new Blob([png], { type: "image/png" }), { width: 1, height: 1 }, "cover")
    const covered = await writer.projects.setCover(record.id, mediaId)
    assert.equal(covered.revision, record.revision, "an open editor keeps saving from the revision it has")
    assert.equal((await writer.projects.list())[0].coverMediaId, mediaId)
    // The editor saves the manuscript without knowing about the cover.
    const saved = await writer.projects.save(record.id, record.project, { baseRevision: record.revision })
    assert.equal(saved.coverMediaId, mediaId)
    assert.equal((await writer.projects.get(record.id)).coverMediaId, mediaId)
    // Nobody else's picture, and nobody else's project.
    const other = await world.signUp("Bo", "bo_reads")
    const theirs = await other.community.saveImage(new Blob([png], { type: "image/png" }), { width: 1, height: 1 }, "cover")
    await expectError(() => writer.projects.setCover(record.id, theirs), "invalid")
    await expectError(() => writer.projects.setCover(record.id, "img_missing"), "invalid")
    await expectError(() => writer.projects.setCover(record.id, 42 as unknown as string), "invalid")
    await expectError(() => other.projects.setCover(record.id, theirs), "forbidden")
    await writer.projects.setCover(record.id, null)
    assert.equal((await writer.projects.list())[0].coverMediaId, null)
  })

  await test("two saves from the same revision: one lands, the other is a conflict", async () => {
    const world = await createWorld(false)
    const writer = await world.signUp("Ada", "ada")
    const record = await writer.projects.create("Race")
    const outcomes = await Promise.allSettled([
      writer.projects.save(record.id, record.project, { baseRevision: record.revision }),
      writer.projects.save(record.id, record.project, { baseRevision: record.revision }),
    ])
    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1)
    const rejected = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult | undefined
    assert.equal((rejected?.reason as { code?: string } | undefined)?.code, "conflict")
    assert.equal((await writer.projects.get(record.id)).revision, record.revision + 1)
  })

  /* ---------- paused accounts, and deleting things for good ---------- */
  const onePixelPng = () =>
    new Blob([Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"))], { type: "image/png" })

  await test("a suspension stops publishing, notes, hearts and profile changes, but not private settings or writing", async () => {
    const { world, ada, record } = await setUpShare()
    const root = await world.signUp("Root", "root_admin")
    world.admins.add(root.id)
    await root.community.suspendWriter(ada.id, { reason: "Spam", days: 3 })
    await expectError(() => ada.community.publish(record.id, publishInput()), "forbidden")
    await expectError(() => ada.community.addWorkNote(WORK_IDS.ferry, "Buy my thing"), "forbidden")
    await expectError(() => ada.community.toggleWorkHeart(WORK_IDS.ferry), "forbidden")
    await expectError(() => ada.community.updateMe({ bio: "Visit spam.example" }), "forbidden")
    await expectError(() => ada.community.saveImage(onePixelPng(), { width: 1, height: 1 }, "avatar"), "forbidden")
    await expectError(() => ada.community.createChallenge({ title: "Spam week", description: "", target: 100, startsOn: dayKey(), endsOn: dayKey(3) }), "forbidden")
    // Whether stats show can still change, and sending the profile back as it is changes nothing.
    const me = await ada.community.getMe()
    await ada.community.updateMe({ showStats: false, displayName: me.displayName, bio: me.bio, profile: me.profile })
    assert.equal((await ada.community.getMe()).showStats, false)
    // Writing goes on.
    await ada.projects.rename(record.id, "Still writing")
    await root.community.unsuspendWriter(ada.id)
    await ada.community.addWorkNote(WORK_IDS.ferry, "Loved the ending.")
  })

  await test("images must be what they say, and an account can only add so many in an hour", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    await expectError(() => ada.community.saveImage(new Blob(["<html><script>alert(1)</script>"], { type: "image/png" }), { width: 1, height: 1 }, "avatar"), "invalid")
    // A real image sent with the wrong type, as phones' photo pickers sometimes do, is kept as what it is.
    const relabeled = await ada.community.saveImage(new Blob([await onePixelPng().arrayBuffer()], { type: "image/jpeg" }), { width: 1, height: 1 }, "avatar")
    assert.equal((await ada.community.getImage(relabeled))?.type, "image/png")
    for (let count = 1; count < 30; count += 1) await ada.community.saveImage(onePixelPng(), { width: 1, height: 1 }, "moodboard")
    await expectError(() => ada.community.saveImage(onePixelPng(), { width: 1, height: 1 }, "moodboard"), "slow-down")
  })

  await test("a day's new projects are limited, so a script can't fill the storage", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    let made = (await ada.projects.list()).length
    while (made < 40) {
      await ada.projects.create(`Draft ${made}`)
      made += 1
    }
    await expectError(() => ada.projects.create("One more"), "invalid")
  })

  await test("deleting an account removes everything only theirs and leaves everyone else's", async () => {
    const { world, ada, maya, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
    assert.ok(share)
    await maya.community.addReaderComment(share.id, { chapterId: listShareableChapters(record.project)[0].id, quote: "", text: "Nice." })
    const work = await ada.community.publish(record.id, publishInput())
    const image = await ada.community.saveImage(onePixelPng(), { width: 1, height: 1 }, "cover")
    const thread = await ada.community.createThread({ title: "Hello all", body: "My own words." })
    const reply = await maya.community.createComment(thread.id, { parentId: null, body: "Welcome!" })
    await ada.community.createComment(thread.id, { parentId: reply.id, body: "Thank you!" })
    const challenge = await ada.community.createChallenge({ title: "Owl month", description: "", target: 1000, startsOn: dayKey(), endsOn: dayKey(29) })
    await maya.community.joinChallenge(challenge.id)
    const sprint = await ada.community.createGroupEvent({ title: "Ada's sprint", description: "", startsAt: new Date(Date.now() + 3_600_000).toISOString(), minutes: 25 })

    await expectError(() => ada.community.deleteMyAccount("not_ada"), "invalid")
    await ada.community.deleteMyAccount("@Ada")
    // Hidden at once, kept a while: their profile and books are out of sight.
    assert.ok(await world.db.get("users", ada.id))
    assert.equal(await maya.community.getProfile("ada"), null)
    assert.equal(await maya.community.getWork(work.id), null)
    // Keeping it brings everything back as it was.
    await ada.community.cancelAccountDeletion()
    assert.ok(await maya.community.getProfile("ada"))
    assert.equal((await maya.community.getWork(work.id))?.id, work.id)
    const { deletesOn } = await ada.community.deleteMyAccount("@Ada")
    assert.equal(await deleteScheduledAccounts(world.db, { at: Date.parse(deletesOn) - 86_400_000 }), 0, "not before its day")
    const closed: string[] = []
    assert.equal(await deleteScheduledAccounts(world.db, { at: Date.parse(deletesOn) + 1000, deleteSignIn: async (userId) => void closed.push(userId) }), 1)
    assert.deepEqual(closed, [ada.id])

    assert.equal(await world.db.get("users", ada.id), null)
    assert.equal((await world.db.find("projects", { ownerId: ada.id })).length, 0)
    assert.equal((await world.db.find("projectDocs", { projectId: record.id })).length, 0)
    assert.equal(await world.db.get("shares", share.id), null)
    assert.equal((await world.db.find("readerComments", { projectId: record.id })).length, 0)
    assert.equal(await world.db.get("published", work.id), null)
    assert.equal(await world.db.get("unpublished", work.id), null)
    assert.equal(await world.db.get("media", image), null)
    assert.equal(await world.db.get("challenges", challenge.id), null)
    assert.equal((await world.db.find("challengeEntries", { challengeId: challenge.id })).length, 0, "and who took part in it")
    assert.equal(await world.db.get("groupEvents", sprint.id), null)
    assert.equal((await world.db.find("eventRsvps", { eventId: sprint.id })).length, 0)
    assert.equal((await world.db.find("activity", { actorId: ada.id })).length, 0)
    assert.equal((await world.db.find("notifications", { actorId: ada.id })).length, 0)
    // Their thread stays up under "[deleted]", words and all, and Maya's reply in it stays too.
    const kept = normalizeThread((await world.db.get<Thread>("threads", thread.id))!)
    assert.equal(kept.state, "visible")
    assert.equal(kept.body, "My own words.")
    assert.equal((await maya.community.getThread(thread.id))?.author, null)
    assert.equal(normalizeComment((await world.db.get<ThreadComment>("threadComments", reply.id))!).body, "Welcome!")
    // The circle carries on without them, and everyone else stays in it.
    assert.ok(await world.db.get("users", DEMO_IDS.maya))
    assert.ok(!(await maya.community.listCircleMembers()).some((member) => member.user.id === ada.id))
    assert.equal((await world.db.get<Group>("groups", CIRCLE_ID))?.ownerId, HOUSE_USER_ID)
  })

  await test("a deleted writer's threads keep their words but not their manuscript pages, unless they asked for everything erased", async () => {
    const world = await createWorld()
    const ada = await world.signUp("Ada", "ada")
    const bo = await world.signUp("Bo", "bo_reads")
    const cy = await world.signUp("Cy", "cy_writes")
    const record = await ada.projects.create("Excerpted")
    await ada.projects.save(record.id, projectWithChapters("Excerpted", [{ title: "One", html: "<p>The tide came in sideways that year.</p>" }]), {
      baseRevision: record.revision,
    })
    const thread = await ada.community.createThread({ title: "Does this opening work?", body: "Be honest.", excerpt: { projectId: record.id, chapterIds: ["chapter-0"] } })
    const critique = await bo.community.createComment(thread.id, { parentId: null, body: "This line!", quote: "came in sideways" })
    const thanks = await ada.community.createComment(thread.id, { parentId: critique.id, body: "Thank you!" })
    const cyThread = await cy.community.createThread({ title: "What hooks you?", body: "First lines, please." })
    const boAnswer = await bo.community.createComment(cyThread.id, { parentId: null, body: "A voice I trust." })
    const cyAnswer = await cy.community.createComment(cyThread.id, { parentId: boAnswer.id, body: "Same here." })

    await ada.community.deleteMyAccount("ada")
    await cy.community.deleteMyAccount("cy_writes", { erasePosts: true })
    assert.equal(await deleteScheduledAccounts(world.db, { at: Date.now() + 31 * 86_400_000 }), 2)

    // Ada's thread and reply stay, without her manuscript pages or the lines Bo quoted from them.
    const kept = normalizeThread((await world.db.get<Thread>("threads", thread.id))!)
    assert.equal(kept.state, "visible")
    assert.equal(kept.body, "Be honest.")
    assert.equal(kept.excerpt, null)
    const keptCritique = normalizeComment((await world.db.get<ThreadComment>("threadComments", critique.id))!)
    assert.equal(keptCritique.body, "This line!")
    assert.equal(keptCritique.quote, null)
    assert.equal(normalizeComment((await world.db.get<ThreadComment>("threadComments", thanks.id))!).body, "Thank you!")
    // Nobody is told about a reply to a writer who's gone.
    await bo.community.createComment(thread.id, { parentId: thanks.id, body: "Any time." })
    assert.equal((await world.db.find("notifications", { userId: ada.id })).length, 0)

    // Cy asked for hers erased; Bo's answer in her thread stays.
    const erased = normalizeThread((await world.db.get<Thread>("threads", cyThread.id))!)
    assert.equal(erased.state, "deleted")
    assert.equal(erased.body, "")
    assert.equal(normalizeComment((await world.db.get<ThreadComment>("threadComments", cyAnswer.id))!).state, "deleted")
    assert.equal(normalizeComment((await world.db.get<ThreadComment>("threadComments", boAnswer.id))!).body, "A voice I trust.")
  })

  await test("only owners delete someone else's account, and the server closes the sign-in and the writing rooms", async () => {
    const world = await createWorld(false)
    const root = await world.signUp("Root", "root_admin")
    world.admins.add(root.id)
    const bo = await world.signUp("Bo", "bo_reads")
    const cy = await world.signUp("Cy", "cy_writes")
    await expectError(() => cy.community.adminDeleteAccount(bo.id, "bo_reads"), "forbidden")
    await expectError(() => root.community.adminDeleteAccount(bo.id, "bo"), "invalid")
    await root.community.adminDeleteAccount(bo.id, "bo_reads")
    assert.equal(await world.db.get("users", bo.id), null)
    // The circle's owners step down before deleting their own account.
    await expectError(() => root.community.deleteMyAccount("root_admin"), "invalid")

    const project = await cy.projects.create("Mine")
    const closed: string[] = []
    const forgotten: string[] = []
    const result = await dispatchCloudCall(
      { service: "community", method: "deleteMyAccount", args: ["cy_writes"] },
      { db: world.db, identity: { userId: cy.id, displayName: "Cy", handle: "cy_writes" } },
    )
    assert.ok(result.ok)
    // The scheduled run lets it go once its days are up, closing the sign-in and the rooms.
    await deleteScheduledAccounts(world.db, {
      at: Date.now() + 31 * 86_400_000,
      deleteSignIn: async (userId) => void closed.push(userId),
      forgetRooms: (projectIds) => void forgotten.push(...projectIds),
    })
    assert.deepEqual(closed, [cy.id])
    assert.deepEqual(forgotten, [project.id])
  })

  await test("a deleted account's leftover sign-in can't make its profile again", async () => {
    const world = await createWorld(false)
    const identity = { userId: "gone-writer", displayName: "Gone", handle: "gone_writer", provisioned: true }
    const call = { service: "account", method: "ensureProfile", args: [] }
    const refused = await dispatchCloudCall(call, { db: world.db, identity, signInExists: async () => false })
    assert.ok(!refused.ok && refused.error.code === "signed-out")
    assert.equal(await world.db.get("users", "gone-writer"), null)
    const made = await dispatchCloudCall(call, { db: world.db, identity, signInExists: async () => true })
    assert.ok(made.ok)
  })

  await test("a project deleted forever from the trash takes its pages and shares with it", async () => {
    const { world, ada, maya, record } = await setUpShare()
    const share = await ada.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "reader" }], chapterIds: null })
    assert.ok(share)
    await expectError(() => ada.projects.deleteForever(record.id), "invalid")
    await ada.projects.trash(record.id)
    await expectError(() => maya.projects.deleteForever(record.id), "forbidden")
    await ada.projects.deleteForever(record.id)
    assert.equal((await ada.projects.list({ trashed: true })).length, 0)
    assert.equal((await world.db.find("projectDocs", { projectId: record.id })).length, 0)
    assert.equal((await world.db.find("snapshots", { projectId: record.id })).length, 0)
    assert.equal(await world.db.get("shares", share.id), null)
    await expectError(() => maya.community.openShare(share.id), "not-found")
  })

  /* ---------- every tool for everyone in the circle ---------- */
  await test("any writer adds co-writers and editors and sees how friends read, however long they've been here", async () => {
    const { world, ada, record } = await setUpShare()
    const writingTogether = createLocalCommunityApi(world.db, () => ada.id, { coWriting: true })
    await startedLongAgo(world.db, ada.id)
    await writingTogether.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "co-writer" }], chapterIds: null })
    assert.ok(await writingTogether.getReadingReport(record.id))
    await writingTogether.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "editor" }], chapterIds: null })
    await writingTogether.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "commenter" }], chapterIds: null })
  })

  await test("an editor opens the project in its room as an editor, leaves notes on the shared book, and can become a co-writer", async () => {
    const shared = await setUpShare()
    const { world, record } = shared
    const owner = onServer(world.db, shared.ada.id)
    const maya = onServer(world.db, DEMO_IDS.maya)
    await owner.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "editor" }], chapterIds: null })

    const entry = (await maya.community.listSharedWithMe()).find((view) => view.projectId === record.id)
    assert.ok(entry, "an editor opens the project itself from Shared with you")
    assert.equal(entry.role, "editor")
    assert.ok((await maya.community.listNotifications()).some((view) => view.notification.kind === "co-writer-granted" && /suggesting changes/.test(view.notification.label)))

    // In the room as an editor, which the page reads to make every change a suggestion.
    const access = await maya.collab.openRoom(record.id)
    assert.ok(access.together)
    assert.equal(access.role, "editor")
    assert.equal((await verifyTicket(access.ticket, ROOM_SECRET))?.user.role, "editor")
    assert.deepEqual((await roomMembers(world.db, record.id))?.coWriters, [DEMO_IDS.maya])
    assert.equal((await maya.projects.get(record.id)).role, "editor")

    // Notes on the shared book, but nothing only the owner does.
    const opened = await maya.community.openShare(entry.shareId)
    assert.equal(opened.role, "editor")
    const chapter = opened.book.chapters.find((candidate) => candidate.kind === "chapter")
    assert.ok(chapter)
    await maya.community.addReaderComment(entry.shareId, { chapterId: chapter.id, quote: "", text: "Tighten this opening?" })
    await expectError(() => maya.projects.rename(record.id, "Mine now"), "forbidden")
    await expectError(() => maya.community.saveShare(record.id, { grants: [], chapterIds: null }), "forbidden")

    // Their own saves change the writing, but never remove a page or rename the book, whatever they send.
    const held = await maya.projects.get(record.id)
    const every = Object.keys(held.project.documents)
    const saving = (project: AscriviaProject, documentIds: string[]) => () => maya.projects.saveChanges(record.id, { project, documentIds }, { baseRevision: held.revision })
    await expectError(saving({ ...held.project, documents: {} }, []), "forbidden")
    await expectError(saving({ ...held.project, metadata: { ...held.project.metadata, name: "Mine now" }, documents: {} }, every), "forbidden")
    await saving({ ...held.project, documents: {} }, every)()

    // However long the owner has written here, an editor can become a co-writer, and back again.
    await startedLongAgo(world.db, shared.ada.id)
    await owner.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "co-writer" }], chapterIds: null })
    assert.equal((await maya.projects.get(record.id)).role, "co-writer")
    await owner.community.saveShare(record.id, { grants: [{ userId: DEMO_IDS.maya, role: "editor" }], chapterIds: null })
    assert.equal((await maya.collab.openRoom(record.id)).role, "editor")
  })

  await test("a series bible: a writer gathers their books, a book is in one series, co-writers read it, and a book deleted for good leaves it", async () => {
    const shared = await setUpCoWriting()
    const { world, record, owner, maya, ravi } = shared
    const second = await owner.projects.create("Book Two")
    const series = await owner.projects.saveSeries({ name: "The Lamplighter Books", projectIds: [record.id, second.id] })
    assert.deepEqual(series.books?.map((book) => book.name), ["Shared Book", "Book Two"])
    assert.equal(series.canEdit, true)
    await expectError(() => owner.projects.saveSeries({ name: " ", projectIds: [] }), "invalid")

    const mara = createStoryEntity("character", "Mara Venn", { aliases: ["Mara"] })
    const withMara = await owner.projects.saveSeriesEntity(series.id, { ...mara, facts: [{ label: "Eyes", value: "green" }] })
    assert.equal(withMara.entities[mara.id].facts?.[0].value, "green")
    assert.equal((await owner.projects.getSeriesFor(second.id))?.entities[mara.id]?.name, "Mara Venn", "every book in the series sees the sheet")

    // One series per book.
    const third = await owner.projects.create("Elsewhere")
    await expectError(() => owner.projects.saveSeries({ name: "Other", projectIds: [second.id, third.id] }), "invalid")
    assert.equal(await owner.projects.getSeriesFor(third.id), null)

    // Co-writers read the bible, not the owner's other books, and can't change it; others can't see it.
    const seen = await maya.projects.getSeriesFor(record.id)
    assert.equal(seen?.books, null)
    assert.equal(seen?.canEdit, false)
    assert.ok(seen?.entities[mara.id])
    await expectError(() => maya.projects.deleteSeriesEntity(series.id, mara.id), "not-found")
    await expectError(() => ravi.projects.getSeriesFor(record.id), "forbidden")

    assert.equal((await owner.projects.deleteSeriesEntity(series.id, mara.id)).entities[mara.id], undefined)
    // A book deleted for good leaves its series.
    await owner.projects.trash(second.id)
    await owner.projects.deleteForever(second.id)
    assert.deepEqual((await owner.projects.getSeriesFor(record.id))?.projectIds, [record.id])

    // However long the writer has been here, the series stays theirs to change.
    await startedLongAgo(world.db, shared.ada.id)
    const renamed = await owner.projects.saveSeries({ id: series.id, name: "Renamed", projectIds: [record.id] })
    assert.equal(renamed.name, "Renamed")
    assert.equal((await owner.projects.saveSeriesEntity(series.id, mara)).entities[mara.id]?.name, "Mara Venn")
    assert.equal((await owner.projects.getSeriesFor(record.id))?.canEdit, true)
  })

  await test("writing rooms open for any owner's co-writers, however long the owner has been here", async () => {
    const { world, ada, record } = await setUpShare()
    await world.db.put("shares", {
      id: "shr_room",
      ownerId: ada.id,
      projectId: record.id,
      chapterIds: null,
      grants: [{ userId: DEMO_IDS.maya, role: "co-writer", grantedAt: new Date().toISOString() }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    const rooms = createCollabService(world.db, () => ada.id, "a-test-secret-that-is-long-enough-1234")
    assert.equal((await rooms.openRoom(record.id)).together, true)
    await startedLongAgo(world.db, ada.id)
    assert.equal((await rooms.openRoom(record.id)).together, true)
  })

  await test("following: books and writers, once each, never your own; Lucy tells followers about new books and chapters, and the shelf shows what's new", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_follow")
    const bo = await world.signUp("Bo", "bo_follow")
    const cy = await world.signUp("Cy", "cy_follow")
    const dee = await world.signUp("Dee", "dee_follow")

    // Following a writer: free, once, never yourself or the circle's own account.
    await expectError(() => ada.community.setFollow({ kind: "writer", targetId: ada.id, following: true }), "invalid")
    await expectError(() => ada.community.setFollow({ kind: "writer", targetId: HOUSE_USER_ID, following: true }), "not-found")
    await expectError(() => ada.community.setFollow({ kind: "pen" as never, targetId: "pen_1", following: true }), "invalid")
    await expectError(() => ada.community.setFollow({ kind: "work", targetId: "wrk_missing", following: true }), "not-found")
    assert.deepEqual(await bo.community.setFollow({ kind: "writer", targetId: ada.id, following: true }), { following: true, followerCount: 1 })
    assert.deepEqual(await bo.community.setFollow({ kind: "writer", targetId: ada.id, following: true }), { following: true, followerCount: 1 })
    assert.equal((await cy.community.getProfile("ada_follow"))?.following?.following, false)
    assert.equal((await bo.community.getProfile("ada_follow"))?.following?.following, true)
    assert.equal((await bo.community.getProfile("ada_follow"))?.followerCount, 1)
    assert.equal((await ada.community.getProfile("ada_follow"))?.following, null, "your own profile has nothing to follow")

    // A new book reaches the writer's followers through Lucy.
    const record = await ada.projects.create("The Long Road")
    const chapters = [1, 2, 3, 4].map((number) => ({ title: `Chapter ${number}`, html: `<p>Words of chapter ${number}, unique-${number}.</p>` }))
    const saved = await ada.projects.save(record.id, projectWithChapters("The Long Road", chapters.slice(0, 2)), { baseRevision: record.revision })
    const input = { title: "The Long Road", blurb: "", genres: [], contentNotes: "", coverColor: "#4b5d8c", coverMediaId: null, mode: "full" as const, excerptChapters: 1 }
    const work = await ada.community.publish(saved.id, input)
    const news = async (reader: typeof bo, kind: "new-book" | "new-chapter") => (await reader.community.listNotifications()).filter((view) => view.notification.kind === kind)
    const arrived = await news(bo, "new-book")
    assert.equal(arrived.length, 1)
    assert.match(arrived[0].notification.label, /published a new book, “The Long Road”/)
    assert.equal(arrived[0].notification.link, `/books/${work.id}`)
    assert.equal(arrived[0].actor.id, ada.id)
    assert.equal((await news(cy, "new-book")).length, 0, "nobody who doesn't follow hears")
    assert.equal((await news(ada, "new-book")).length, 0, "nor the writer")

    // Following a book: its writer can't, others can, and unfollowing is as easy.
    await expectError(() => ada.community.setFollow({ kind: "work", targetId: work.id, following: true }), "invalid")
    assert.deepEqual(await cy.community.setFollow({ kind: "work", targetId: work.id, following: true }), { following: true, followerCount: 1 })
    assert.deepEqual(await cy.community.getWork(work.id).then((detail) => detail?.following), { work: true, author: false })
    assert.deepEqual(await bo.community.getWork(work.id).then((detail) => detail?.following), { work: false, author: true })
    assert.equal((await ada.community.getWork(work.id))?.following, null)
    assert.equal((await ada.community.getWork(work.id))?.followerCount, 1)
    await dee.community.setFollow({ kind: "work", targetId: work.id, following: true })
    assert.deepEqual(await dee.community.setFollow({ kind: "work", targetId: work.id, following: false }), { following: false, followerCount: 1 })

    // More chapters out with an update reach those who follow the book and those who follow the writer,
    // once each, and an update with nothing new says nothing.
    await new Promise((resolve) => setTimeout(resolve, 5))
    const longer = await ada.projects.save(record.id, projectWithChapters("The Long Road", chapters), { baseRevision: saved.revision })
    await ada.community.publish(longer.id, input)
    for (const reader of [bo, cy]) {
      const brought = await news(reader, "new-chapter")
      assert.equal(brought.length, 1)
      assert.match(brought[0].notification.label, /published 2 new chapters of “The Long Road”\./)
      assert.equal(brought[0].notification.link, `/books/${work.id}`)
    }
    assert.equal((await news(dee, "new-chapter")).length, 0, "she unfollowed")
    const updated = await ada.community.publish(longer.id, input)
    assert.equal((await news(bo, "new-chapter")).length, 1, "nothing new to tell")
    assert.equal(updated.updateCount, 2)
    assert.equal(Object.keys(updated.chapterDates ?? {}).length, 4)
    assert.equal(updated.lastChapterAt, (await ada.community.getWork(work.id))?.work.lastChapterAt)

    // The shelf: books followed, or by writers followed, newest chapter first, with what's new.
    const shelf = await cy.community.listFollowedBooks()
    assert.deepEqual(shelf.works.map((entry) => [entry.id, entry.followed]), [[work.id, true]])
    assert.deepEqual(shelf.works[0].newChapters.map((chapter) => chapter.title), ["Chapter 3", "Chapter 4"])
    assert.deepEqual(shelf.writers, [])
    const viaWriter = await bo.community.listFollowedBooks()
    assert.deepEqual(viaWriter.works.map((entry) => [entry.id, entry.followed]), [[work.id, false]])
    assert.deepEqual(viaWriter.writers.map((card) => card.id), [ada.id])
    assert.equal((await ada.community.listFollowedBooks()).works.length, 0, "never your own")

    // Unlisted books go only to those who follow the book itself, and blocked readers hear nothing.
    const quiet = await ada.projects.importProject(projectWithChapters("Quiet", [{ title: "One", html: "<p>Hush.</p>" }]))
    const unlisted = await ada.community.publish(quiet.id, { ...input, title: "Quiet", mode: "unlisted" })
    assert.equal((await news(bo, "new-book")).length, 1, "followers of the writer aren't told of an unlisted book")
    assert.deepEqual(await followersOf(world.db, (await world.db.get<PublishedWork>("published", unlisted.id))!), [])
    await cy.community.block(ada.id)
    assert.deepEqual(await followersOf(world.db, (await world.db.get<PublishedWork>("published", work.id))!), [bo.id], "blocked either way, they're left out")
    await announce(world.db, (await world.db.get<PublishedWork>("published", work.id))!, { kind: "new-chapter", chapterIds: ["chapter-3"] })
    await announce(world.db, (await world.db.get<PublishedWork>("published", work.id))!, { kind: "new-chapter", chapterIds: ["chapter-3"] })
    assert.equal((await news(bo, "new-chapter")).length, 2, "telling twice about the same chapter tells once")
    assert.equal(await world.db.count("notifications", { userId: cy.id, kind: "new-chapter" }), 1, "and none for the reader who blocked her")

    // Reading counts: once per step, and only counts reach the writer.
    await dee.community.recordBookReading(work.id, { chapterId: "chapter-0", fraction: 1 })
    await dee.community.recordBookReading(work.id, { chapterId: "chapter-1", fraction: 0.3 })
    await dee.community.recordBookReading(work.id, { chapterId: "chapter-1", fraction: 0.1 })
    await ada.community.recordBookReading(work.id, { chapterId: "chapter-0", fraction: 1 })
    await dee.community.recordBookReading(work.id, { chapterId: "not-a-chapter", fraction: 1 })
    const report = await ada.community.getBookReport(work.id)
    assert.equal(report.readers, 1, "the writer's own reading isn't counted")
    assert.deepEqual(report.chapters.slice(0, 2).map((chapter) => [chapter.reached, chapter.finished]), [[1, 1], [1, 0]])
    assert.deepEqual({ total: report.followers.total, byName: report.followers.byName }, { total: 1, byName: 1 })
    assert.equal(report.followers.weekly.length, 12)
    assert.equal(report.followers.weekly[11].total, 1)
    assert.equal("email" in report.followers, false, "no emails to count")
    await expectError(() => bo.community.getBookReport(work.id), "forbidden")

    // Unpublishing keeps its followers a while, out of sight; after that they go with it.
    await ada.community.unpublish(work.id)
    assert.equal(await bo.community.getWork(work.id), null)
    assert.equal(await world.db.count("follows", { kind: "work", targetId: work.id }), 1)
    assert.equal(await purgeUnpublished(world.db, Date.now() + 31 * DAY), 1)
    assert.equal(await world.db.count("follows", { kind: "work", targetId: work.id }), 0)
    assert.equal(await world.db.count("bookReads", { workId: work.id }), 0)
  })

  /* ---------- the year in writing and the rest of a writer's tools ---------- */
  const bookProject = (name: string) => projectWithChapters(name, [{ title: "Chapter One", html: "<p>Once upon a time, on a quiet shore.</p>" }])
  await test("the submission tracker: anyone logs and changes queries, replies add up, and Lucy reminds once when a follow-up is due", async () => {
    const stats = submissionStats([
      { status: "sent", sentOn: "2026-01-01", respondedOn: null, history: [{ status: "sent", on: "2026-01-01" }] },
      { status: "declined", sentOn: "2026-01-01", respondedOn: "2026-01-11", history: [{ status: "sent", on: "2026-01-01" }, { status: "declined", on: "2026-01-11" }] },
      { status: "declined", sentOn: "2026-01-01", respondedOn: "2026-01-21", history: [{ status: "sent", on: "2026-01-01" }, { status: "requested", on: "2026-01-05" }, { status: "declined", on: "2026-01-21" }] },
      { status: "offer", sentOn: "2026-01-01", respondedOn: "2026-01-31", history: [{ status: "sent", on: "2026-01-01" }, { status: "offer", on: "2026-01-31" }] },
      { status: "withdrawn", sentOn: "2026-01-01", respondedOn: null, history: [] },
    ] as unknown as Submission[])
    assert.deepEqual(stats, { sent: 4, waiting: 1, responses: 3, responseRate: 75, requests: 2, requestRate: 50, offers: 1, averageReplyDays: 20 })
    assert.equal(defaultFollowUp("agent", "2026-01-01"), "2026-02-26")
    assert.equal(defaultFollowUp("contest", "2026-01-01"), null)

    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_queries")
    const bo = await world.signUp("Bo", "bo_queries")
    const book = await ada.projects.create("The Lantern Keeper")
    const longAgo = new Date(Date.now() - 70 * DAY).toISOString().slice(0, 10)
    const logged = await ada.community.saveSubmission({ kind: "agent", projectId: book.id, recipient: "Jane Doe", outlet: "Doe Literary", materials: ["query", "sample"], sentOn: longAgo, followUpOn: defaultFollowUp("agent", longAgo) })
    assert.equal(logged.title, "The Lantern Keeper", "the manuscript's name when no title is given")
    assert.equal(logged.status, "sent")
    assert.equal(logged.nudgeOn, logged.followUpOn)
    await expectError(() => ada.community.saveSubmission({ kind: "agent", sentOn: longAgo }), "invalid")
    await expectError(() => ada.community.saveSubmission({ kind: "agent", recipient: "X", title: "Y", sentOn: "2999-01-01" }), "invalid")
    await expectError(() => bo.community.saveSubmission({ ...logged, notes: "mine now" }), "not-found")
    await expectError(() => bo.community.deleteSubmission(logged.id), "not-found")
    assert.equal((await bo.community.listSubmissions()).length, 0, "nobody else sees them")

    // The follow-up day passed: Lucy brings one reminder, however often the bell is opened.
    const reminders = async () => (await ada.community.listNotifications()).filter((view) => view.notification.kind === "submission-follow-up")
    const first = await reminders()
    assert.equal(first.length, 1)
    assert.match(first[0].notification.label, /since you sent “The Lantern Keeper” to Jane Doe/)
    assert.equal(first[0].notification.link, `/submissions#${logged.id}`)
    assert.equal((await reminders()).length, 1)
    // A new follow-up day brings a new reminder; an answer ends them.
    const requested = await ada.community.saveSubmission({ ...logged, status: "requested", followUpOn: new Date(Date.now() - DAY).toISOString().slice(0, 10) })
    assert.ok(requested.respondedOn, "asking for more is an answer")
    assert.deepEqual(requested.history.map((entry) => entry.status), ["sent", "requested"])
    assert.equal((await reminders()).length, 2)
    await ada.community.saveSubmission({ ...requested, status: "declined", followUpOn: new Date(Date.now() - DAY).toISOString().slice(0, 10) })
    assert.equal((await world.db.get<Submission>("submissions", logged.id))?.nudgeOn, null)

    // However long the writer has been here, the tracker takes more, and deleting clears it.
    await startedLongAgo(world.db, ada.id)
    await ada.community.saveSubmission({ kind: "magazine", recipient: "Ed", title: "A story", sentOn: longAgo })
    assert.equal((await ada.community.listSubmissions()).length, 2)
    await ada.community.deleteSubmission(logged.id)
    assert.equal((await ada.community.listSubmissions()).length, 1)
  })

  await test("books for the phone: the server makes the print PDF, the plain one and the EPUB, for whoever can open the book", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_books")
    const cy = await world.signUp("Cy", "cy_books")
    const book = await ada.projects.importProject(
      projectWithChapters("The Lantern", [
        { title: "One", html: "<p>The tide came in <em>early</em> that year.</p>" },
        { title: "Two", html: "<p>“Who’s there?” she said—and waited…</p>" },
      ]),
    )

    // A book size: 6 × 9 inches, with the book's own name.
    const print = await exportBook(world.db, ada.id, { projectId: book.id, format: "pdf", trim: "6x9" })
    assert.equal(print.contentType, "application/pdf")
    assert.equal(print.fileName, "The Lantern.pdf")
    const printed = await PDFDocument.load(print.bytes)
    assert.equal(printed.getPage(0).getWidth(), 6 * 72)
    assert.equal(printed.getPage(0).getHeight(), 9 * 72)

    const epub = await JSZip.loadAsync((await exportBook(world.db, ada.id, { projectId: book.id, format: "epub" })).bytes)
    assert.equal(await epub.file("mimetype")?.async("string"), "application/epub+zip")

    // Someone the book isn't shared with gets nothing.
    await expectError(() => exportBook(world.db, cy.id, { projectId: book.id, format: "epub" }), "forbidden")

    // However long the writer has been here: a book size, the manuscript-size PDF and the EPUB alike.
    await startedLongAgo(world.db, ada.id)
    assert.equal((await PDFDocument.load((await exportBook(world.db, ada.id, { projectId: book.id, format: "pdf", trim: "6x9" })).bytes)).getPage(0).getWidth(), 6 * 72)
    const letter = await PDFDocument.load((await exportBook(world.db, ada.id, { projectId: book.id, format: "pdf", trim: "letter" })).bytes)
    assert.equal(letter.getPage(0).getWidth(), 8.5 * 72)
    assert.ok((await exportBook(world.db, ada.id, { projectId: book.id, format: "epub" })).bytes.length > 1000)

    // Anything else is refused before a book is opened.
    await expectError(() => exportBook(world.db, ada.id, { projectId: book.id, format: "docx" }), "invalid")
    await expectError(() => exportBook(world.db, ada.id, { format: "pdf" }), "invalid")
  })

  await test("an unpublished book comes back with its hearts, notes and followers if published again within its days", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_again")
    const bo = await world.signUp("Bo", "bo_again")
    const record = await ada.projects.create("Second Thoughts")
    await ada.projects.save(record.id, projectWithChapters("Second Thoughts", [{ title: "One", html: "<p>One.</p>" }, { title: "Two", html: "<p>Two.</p>" }]), { baseRevision: record.revision })
    const input = { title: "Second Thoughts", blurb: "", genres: [], contentNotes: "", coverColor: "#4b5d8c", coverMediaId: null, mode: "full" as const, excerptChapters: 1 }
    const work = await ada.community.publish(record.id, input)
    await bo.community.toggleWorkHeart(work.id)
    await bo.community.addWorkNote(work.id, "Loved it.")
    await bo.community.setFollow({ kind: "work", targetId: work.id, following: true })

    await ada.community.unpublish(work.id)
    assert.equal(await bo.community.getWork(work.id), null)
    assert.ok(!(await bo.community.listLibrary()).some((entry) => entry.id === work.id))
    assert.equal((await bo.community.listFollowedBooks()).works.length, 0)
    const waiting = await ada.community.getPublishedForProject(record.id)
    assert.ok(waiting?.unpublishedAt, "its writer sees it's waiting to come back")

    const back = await ada.community.publish(record.id, input)
    assert.equal(back.id, work.id)
    assert.deepEqual(back.hearts, [bo.id])
    const detail = await bo.community.getWork(work.id)
    assert.equal(detail?.notes.length, 1)
    assert.equal(detail?.following?.work, true)
    assert.equal(await world.db.get("unpublished", work.id), null)
    assert.equal((await ada.community.getPublishedForProject(record.id))?.unpublishedAt, undefined)

    // Past its days it's gone for good, and publishing makes a new book page.
    await ada.community.unpublish(work.id)
    assert.equal(await purgeUnpublished(world.db, Date.now() + 29 * DAY), 0)
    assert.equal(await purgeUnpublished(world.db, Date.now() + 31 * DAY), 1)
    assert.equal(await world.db.count("workNotes", { workId: work.id }), 0)
    const fresh = await ada.community.publish(record.id, input)
    assert.notEqual(fresh.id, work.id)
    assert.deepEqual(fresh.hearts, [])
  })

  await test("the binder's Trash keeps deleted pages out of the book, puts them back where they were, and lets them go after 30 days", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_trash")
    const record = await ada.projects.create("Kept Pages")
    const chapters = [{ title: "One", html: "<p>one one one</p>" }, { title: "Two", html: "<p>two two</p>" }, { title: "Three", html: "<p>three</p>" }]
    const saved = await ada.projects.save(record.id, projectWithChapters("Kept Pages", chapters), { baseRevision: record.revision })
    const loaded = await ada.projects.get(record.id)
    const trashed = moveToTrash({ treeStructure: loaded.project.treeStructure, settings: loaded.project.settings }, "chapter-1")
    assert.ok(trashed)
    const inTrash = normalizeProject({ ...loaded.project, ...trashed })
    assert.ok(inTrash.documents["doc-1"], "its page stays in the project")
    assert.deepEqual(listShareableChapters(inTrash).map((chapter) => chapter.title), ["One", "Three"], "and out of the book")
    const second = await ada.projects.save(record.id, inTrash, { baseRevision: saved.revision })
    assert.equal((await ada.projects.list()).find((entry) => entry.id === record.id)?.wordCount, 4, "and out of the word count")
    const reread = await ada.projects.get(record.id)
    assert.equal(reread.project.settings.binderTrash?.[0]?.node.label, "Two")
    assert.ok(reread.project.documents["doc-1"]?.content.includes("two two"))

    // Put back where it was.
    const restored = restoreFromTrash({ treeStructure: reread.project.treeStructure, settings: reread.project.settings }, "chapter-1")
    assert.ok(restored)
    assert.deepEqual(listShareableChapters(normalizeProject({ ...reread.project, ...restored })).map((chapter) => chapter.title), ["One", "Two", "Three"])
    assert.equal(restored.settings.binderTrash, undefined)

    // Left 31 days, it goes with its history the next time the project is saved.
    const old = { ...reread.project.settings, binderTrash: reread.project.settings.binderTrash!.map((entry) => ({ ...entry, trashedAt: new Date(Date.now() - 31 * DAY).toISOString() })) }
    const expired = normalizeProject({ ...reread.project, settings: old })
    assert.equal(expired.settings.binderTrash, undefined)
    assert.equal(expired.documents["doc-1"], undefined)
    await ada.projects.save(record.id, expired, { baseRevision: second.revision })
    assert.equal((await world.db.find("projectDocs", { projectId: record.id })).some((entry) => (entry as { documentId?: string }).documentId === "doc-1"), false)
  })

  await test("every chapter added to a book that's out goes out with the update, however many", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada_added")
    await startedLongAgo(world.db, ada.id)
    const record = await ada.projects.create("Bit by Bit")
    let revision = record.revision
    const save = async (count: number, edit = "") => {
      const chapters = Array.from({ length: count }, (_, index) => ({ title: `Chapter ${index + 1}`, html: `<p>Chapter ${index + 1} words${index === 0 ? edit : ""}.</p>` }))
      revision = (await ada.projects.save(record.id, projectWithChapters("Bit by Bit", chapters), { baseRevision: revision })).revision
    }
    const input = { title: "Bit by Bit", blurb: "", genres: [], contentNotes: "", coverColor: "#4b5d8c", coverMediaId: null, mode: "full" as const, excerptChapters: 1 }
    const out = (work: { chapters: { kind: string }[] }) => work.chapters.filter((chapter) => chapter.kind === "chapter").length

    await save(8)
    assert.equal(out(await ada.community.publish(record.id, input)), 8)
    await save(11)
    assert.equal(out(await ada.community.publish(record.id, input)), 11)
    await save(18)
    const seven = await ada.community.publish(record.id, input)
    assert.equal(out(seven), 18)
    assert.equal("chaptersHeldBack" in seven, false)
    // Changes to chapters already out go out with new ones.
    await save(20, " revised")
    const edited = await ada.community.publish(record.id, input)
    assert.equal(out(edited), 20)
    assert.ok(edited.chapters.some((chapter) => chapter.html.includes("revised")))
  })

  /* ---------- the year in writing ------------------------------------------ */
  await test("the year in writing adds up every project, with the whole breakdown for every writer", async () => {
    const world = await createWorld(false)
    const ada = await world.signUp("Ada", "ada")
    const year = new Date().getFullYear()
    const project = bookProject("Year")
    project.settings.targetsSettings.dailyWordHistory = { [`${year}-01-02`]: 500, [`${year}-01-03`]: 300, [`${year}-03-10`]: 1000, [`${year - 1}-12-31`]: 50 }
    project.settings.targetsSettings.writingRecord = { [`${year}-01-02`]: { typed: 400, broughtIn: 100, sessions: 2, minutes: 40 } }
    await ada.projects.importProject(project)
    const review = await ada.community.getYearInReview(year)
    assert.equal(review.words, 1800)
    assert.equal(review.days, 3)
    assert.equal(review.longestStreak.days, 2)
    assert.equal(review.bestMonth?.month, 2)
    assert.equal(review.months[0], 800)
    assert.equal(review.sessions, 2)
    assert.equal(review.typedWords, 400)
    assert.deepEqual(review.years, [year, year - 1])
    assert.equal((await ada.community.getYearInReview(year - 1)).words, 50)
    await ageAccount(world.db, ada.id, 400)
    const later = await ada.community.getYearInReview(year)
    assert.equal(later.words, 1800)
    assert.equal(later.months[2], 1000)
    assert.equal(later.projects.length, 1)
    assert.equal(later.sessions, 2)
  })


  if (testSql) {
    const database = testSql
    // Only the server reaches the database, but the roles a browser's key would act as (in the
    // database's own setup) still get nothing: no records, listings or images, and no save functions.
    await test("the browser roles can't read or write records, images or the save functions", async () => {
      for (const role of ["anon", "authenticated"]) {
        for (const table of ["public.records", "public.record_listings", "public.media_blobs"]) {
          const rows: { allowed: boolean }[] = await database`select has_table_privilege(${role}, ${table}, 'select, insert, update, delete, truncate') as allowed`
          assert.equal(rows[0].allowed, false, `${role} may use ${table}`)
        }
        for (const fn of ["public.put_record_if_revision(text, text, jsonb, integer)", "public.commit_records(text, text, jsonb, jsonb, integer, jsonb)"]) {
          const rows: { allowed: boolean }[] = await database`select has_function_privilege(${role}, ${fn}, 'execute') as allowed`
          assert.equal(rows[0].allowed, false, `${role} may call ${fn}`)
        }
      }
      const open: { relname: string }[] = await database`
        select relname from pg_class where oid in ('public.records'::regclass, 'public.media_blobs'::regclass) and not relrowsecurity
      `
      assert.deepEqual(open.map((row) => row.relname), [], "row level security is off")
    })
    for (const db of testDbs) await db.clearAll()
    await database.end()
  }

  const failed = results.filter((result) => result.error)
  for (const result of results) {
    console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  }
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
