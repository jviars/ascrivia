// The circle's round-robin stories (lib/round-robin.ts is the browser's side). A writer starts one with an
// opening passage and a length; anyone in the circle adds the next passage, seeing only the last one, and
// not twice in a row. A passage names the one it follows, so two writers at once don't both add after the
// same passage: the second is refused and sees the new last one (the browser keeps their draft). The
// whole story, with who wrote what, is sent only once it's finished: when it reaches its length, or its
// starter finishes it. The starter can take it down. Contributors hear from Lucy when it's done.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { createId, QUERY_LIMIT } from "../cloud/local-db"
import { CommunityError } from "../community/api"
import type { Block, Notification, User } from "../community/types"
import { missingUserCard, toUserCard } from "../community/user-card"
import { PASSAGE_MAX, STORY_LENGTHS, STORY_TITLE_MAX, type RoundRobinPassage, type RoundRobinSummary, type RoundRobinView } from "../round-robin"

export interface RoundRobinRecord extends CloudRecord {
  title: string
  startedBy: string
  length: number
  finishedAt: string | null
  createdAt: string
}

export interface RoundRobinPassageRecord extends CloudRecord {
  storyId: string
  authorId: string
  body: string
  createdAt: string
}

export interface RoundRobinDeps {
  db: CloudDb
  userId: string
  now?: () => Date
}

export const MAX_OPEN_STORIES = 5

const invalid = (message: string) => new CommunityError("invalid", message)
const notFound = () => new CommunityError("not-found", "That story has been taken down.")
const stamp = (deps: RoundRobinDeps) => (deps.now ?? (() => new Date()))().toISOString()

async function passagesOf(db: CloudDb, storyId: string) {
  const passages = await db.query<RoundRobinPassageRecord>("roundRobinPassages", { where: { storyId }, orderBy: { field: "createdAt" }, limit: QUERY_LIMIT })
  return passages
}

async function cards(db: CloudDb, ids: string[]) {
  const unique = [...new Set(ids)]
  const users = await Promise.all(unique.map((id) => db.get<User>("users", id)))
  return new Map(unique.map((id, index) => [id, users[index] ? toUserCard(users[index] as User) : missingUserCard(id)]))
}

function summary(deps: RoundRobinDeps, story: RoundRobinRecord, passages: RoundRobinPassageRecord[], people: Map<string, ReturnType<typeof missingUserCard>>): RoundRobinSummary {
  const last = passages.at(-1)
  const finished = Boolean(story.finishedAt)
  return {
    id: story.id,
    title: story.title,
    startedBy: people.get(story.startedBy) ?? missingUserCard(story.startedBy),
    passageCount: passages.length,
    length: story.length,
    writerCount: new Set(passages.map((passage) => passage.authorId)).size,
    finished,
    yourTurn: !finished && last?.authorId !== deps.userId,
    wroteIn: passages.some((passage) => passage.authorId === deps.userId),
    createdAt: story.createdAt,
    finishedAt: story.finishedAt,
  }
}

async function requireStory(deps: RoundRobinDeps, id: unknown) {
  const story = typeof id === "string" && id ? await deps.db.get<RoundRobinRecord>("roundRobins", id) : null
  if (!story) throw notFound()
  return story
}

async function blocked(db: CloudDb, a: string, b: string) {
  const [one, other] = await Promise.all([db.get<Block>("blocks", `${a}:${b}`), db.get<Block>("blocks", `${b}:${a}`)])
  return Boolean(one || other)
}

export async function listRoundRobins(deps: RoundRobinDeps): Promise<RoundRobinSummary[]> {
  const stories = await deps.db.query<RoundRobinRecord>("roundRobins", { orderBy: { field: "createdAt", direction: "desc" }, limit: QUERY_LIMIT })
  const all = await Promise.all(stories.map((story) => passagesOf(deps.db, story.id)))
  const people = await cards(deps.db, stories.map((story) => story.startedBy))
  // A story whose every passage went with its writers' accounts has nothing left to show.
  const list = stories.flatMap((story, index) => (all[index].length > 0 ? [summary(deps, story, all[index], people)] : []))
  // Open ones first, then the finished, newest first in each.
  return list.sort((a, b) => Number(a.finished) - Number(b.finished))
}

export async function roundRobin(deps: RoundRobinDeps, id: unknown): Promise<RoundRobinView> {
  const story = await requireStory(deps, id)
  const passages = await passagesOf(deps.db, story.id)
  const finished = Boolean(story.finishedAt)
  const shown = finished ? passages : passages.slice(-1)
  const people = await cards(deps.db, [story.startedBy, ...shown.map((passage) => passage.authorId)])
  const indexOf = new Map(passages.map((passage, index) => [passage.id, index]))
  return {
    ...summary(deps, story, passages, people),
    passages: shown.map(
      (passage): RoundRobinPassage => ({
        id: passage.id,
        index: indexOf.get(passage.id) ?? 0,
        author: finished ? (people.get(passage.authorId) ?? missingUserCard(passage.authorId)) : null,
        body: passage.body,
        createdAt: passage.createdAt,
      }),
    ),
    mine: story.startedBy === deps.userId,
    wroteLast: passages.at(-1)?.authorId === deps.userId,
  }
}

const passageText = (value: unknown) => {
  const body = typeof value === "string" ? value.trim() : ""
  if (!body) throw invalid("Write the passage first.")
  if (body.length > PASSAGE_MAX) throw invalid(`Keep a passage to ${PASSAGE_MAX.toLocaleString()} characters.`)
  return body
}

export async function startRoundRobin(deps: RoundRobinDeps, input: Record<string, unknown>): Promise<RoundRobinView> {
  const title = typeof input.title === "string" ? input.title.trim() : ""
  if (!title) throw invalid("Give the story a title.")
  if (title.length > STORY_TITLE_MAX) throw invalid(`Keep the title to ${STORY_TITLE_MAX} characters.`)
  const opening = passageText(input.opening)
  if (typeof input.length !== "number" || !(STORY_LENGTHS as readonly number[]).includes(input.length)) throw invalid("Pick how many passages the story runs to.")
  const open = (await deps.db.find<RoundRobinRecord>("roundRobins", { startedBy: deps.userId })).filter((story) => !story.finishedAt)
  if (open.length >= MAX_OPEN_STORIES) throw new CommunityError("slow-down", `You can have ${MAX_OPEN_STORIES} stories going at once. Finish one first.`)
  const at = stamp(deps)
  const story: RoundRobinRecord = { id: createId("rrs"), title, startedBy: deps.userId, length: input.length, finishedAt: null, createdAt: at }
  await deps.db.put("roundRobins", story)
  await deps.db.put("roundRobinPassages", { id: createId("rrp"), storyId: story.id, authorId: deps.userId, body: opening, createdAt: at } satisfies RoundRobinPassageRecord)
  return roundRobin(deps, story.id)
}

/** Adds the next passage after `after`. Refused if the story moved on, if they wrote the last one, or it's finished. */
export async function addPassage(deps: RoundRobinDeps, input: Record<string, unknown>): Promise<RoundRobinView> {
  const story = await requireStory(deps, input.id)
  if (story.finishedAt) throw invalid("That story is finished. Read it from the start!")
  const body = passageText(input.body)
  const passages = await passagesOf(deps.db, story.id)
  const last = passages.at(-1)
  if (!last || input.after !== last.id) throw new CommunityError("invalid", "Someone added a passage while you were writing. Here's the new last one: your draft is still here.")
  if (last.authorId === deps.userId) throw invalid("You wrote the last passage. Someone else goes next.")
  if (await blocked(deps.db, deps.userId, last.authorId)) throw invalid("Someone else goes next.")
  const at = stamp(deps)
  // shortcut: two writers sending in the same instant can both pass the check above, and the story gets one
  // passage more; there's no conditional write in CloudDb to close that, and nothing is lost.
  await deps.db.put("roundRobinPassages", { id: createId("rrp"), storyId: story.id, authorId: deps.userId, body, createdAt: at } satisfies RoundRobinPassageRecord)
  if (passages.length + 1 >= story.length) await finish(deps, story, at)
  return roundRobin(deps, story.id)
}

async function finish(deps: RoundRobinDeps, story: RoundRobinRecord, at: string) {
  await deps.db.put("roundRobins", { ...story, finishedAt: at } satisfies RoundRobinRecord)
  const writers = new Set((await passagesOf(deps.db, story.id)).map((passage) => passage.authorId))
  for (const userId of writers) {
    if (userId === deps.userId || !(await deps.db.get<User>("users", userId))) continue
    await deps.db.put("notifications", {
      id: createId("ntf"),
      userId,
      kind: "round-robin",
      actorId: deps.userId,
      targetId: story.id,
      label: `added the last passage to “${story.title}”. Read the whole story`,
      link: `/community/round-robin/${story.id}`,
      read: false,
      createdAt: at,
    } satisfies Notification)
  }
}

/** The one who started it ends it where it is, and the whole story is shown. */
export async function finishRoundRobin(deps: RoundRobinDeps, id: unknown): Promise<RoundRobinView> {
  const story = await requireStory(deps, id)
  if (story.startedBy !== deps.userId) throw invalid("Only the one who started the story can finish it early.")
  if (!story.finishedAt) await finish(deps, story, stamp(deps))
  return roundRobin(deps, story.id)
}

export async function deleteRoundRobin(deps: RoundRobinDeps, id: unknown): Promise<void> {
  const story = await requireStory(deps, id)
  if (story.startedBy !== deps.userId) throw invalid("Only the one who started the story can take it down.")
  for (const passage of await passagesOf(deps.db, story.id)) await deps.db.delete("roundRobinPassages", passage.id)
  await deps.db.delete("roundRobins", story.id)
}
