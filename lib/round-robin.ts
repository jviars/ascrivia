// The browser's side of the circle's round-robin stories (lib/server/round-robin.ts keeps them;
// app/api/round-robin). A writer starts a story with an opening and how many passages it runs to. Anyone in
// the circle adds the next passage, seeing only the one before it, and never two in a row. When the last
// passage is in (or the one who started it says it's done), the whole story is shown, with who wrote
// what. Errors come back as AuthError with the server's words.

import { send } from "./auth/circle-access"
import type { UserCard } from "./community/api"

export const STORY_TITLE_MAX = 120
export const PASSAGE_MAX = 3000
export const STORY_LENGTHS = [4, 6, 8, 10, 12, 16, 20] as const

export interface RoundRobinSummary {
  id: string
  title: string
  startedBy: UserCard
  passageCount: number
  length: number
  writerCount: number
  finished: boolean
  // They may add the next passage: it's open and they didn't write the last one.
  yourTurn: boolean
  wroteIn: boolean
  createdAt: string
  finishedAt: string | null
}

export interface RoundRobinPassage {
  id: string
  index: number
  // Shown with the whole story once it's finished; never on the last passage before then.
  author: UserCard | null
  body: string
  createdAt: string
}

export interface RoundRobinView extends RoundRobinSummary {
  // While it's open, only the last passage; finished, all of them.
  passages: RoundRobinPassage[]
  mine: boolean
  wroteLast: boolean
}

const post = <T>(body: Record<string, unknown>) => send<T>("/api/round-robin", { method: "POST", signedIn: true, body })

export const listRoundRobins = () => send<{ stories: RoundRobinSummary[] }>("/api/round-robin", { method: "GET", signedIn: true }).then((reply) => reply.stories)
export const getRoundRobin = (id: string) => send<{ story: RoundRobinView }>(`/api/round-robin?story=${encodeURIComponent(id)}`, { method: "GET", signedIn: true }).then((reply) => reply.story)
export const startRoundRobin = (start: { title: string; opening: string; length: number }) => post<{ story: RoundRobinView }>({ op: "start", ...start }).then((reply) => reply.story)
/** Adds the next passage after `after`, the last passage they saw; if someone got there first, it's refused with the new last passage in the story. */
export const addPassage = (id: string, after: string, body: string) => post<{ story: RoundRobinView }>({ op: "add", id, after, body }).then((reply) => reply.story)
export const finishRoundRobin = (id: string) => post<{ story: RoundRobinView }>({ op: "finish", id }).then((reply) => reply.story)
export const deleteRoundRobin = (id: string) => post<Record<string, never>>({ op: "delete", id })
