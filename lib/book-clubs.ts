// The browser's side of the circle's book clubs (lib/server/book-clubs.ts keeps them; app/api/book-clubs).
// A club reads a book from the circle's shelf at a pace, a few chapters a week from a start date, and
// talks about each chapter in that chapter's thread. A thread opens for each member once they've read
// that far (finished the chapter in the reader, or said so), so nobody is spoiled by readers ahead of
// them: the server sends a chapter's notes to no one who hasn't. Errors come back as AuthError with the
// server's words.

import { send } from "./auth/circle-access"
import type { UserCard } from "./community/api"

// Chapters a week.
export const CLUB_PACES = [1, 2, 3, 5, 7] as const
export const CLUB_POST_MAX = 2000

export interface BookClubSummary {
  id: string
  workId: string
  title: string
  startedBy: UserCard
  // The day the first chapter is read by, as YYYY-MM-DD, and how many chapters a week after it.
  startsOn: string
  chaptersPerWeek: number
  chapterCount: number
  memberCount: number
  joined: boolean
  // Whether the book is on the shelf right now. Taken off, it can't be read until it's back.
  bookHere: boolean
  createdAt: string
}

export interface ClubChapter {
  index: number
  id: string
  title: string
  // The day the club reads it by, as YYYY-MM-DD.
  due: string
  // Read by this member, so its thread is open to them.
  open: boolean
  postCount: number
}

export interface ClubPost {
  id: string
  chapter: number
  author: UserCard
  body: string
  createdAt: string
  // Theirs, or they started the club: they can take it down.
  removable: boolean
}

export interface BookClubView extends BookClubSummary {
  members: UserCard[]
  chapters: ClubChapter[]
  // How far this member has read: the last chapter, from 0, or -1 for none yet.
  readThrough: number
  mine: boolean
}

const post = <T>(body: Record<string, unknown>) => send<T>("/api/book-clubs", { method: "POST", signedIn: true, body })

export const listBookClubs = (workId?: string) =>
  send<{ clubs: BookClubSummary[] }>(`/api/book-clubs${workId ? `?work=${encodeURIComponent(workId)}` : ""}`, { method: "GET", signedIn: true }).then((reply) => reply.clubs)
export const getBookClub = (id: string) =>
  send<{ club: BookClubView }>(`/api/book-clubs?club=${encodeURIComponent(id)}`, { method: "GET", signedIn: true }).then((reply) => reply.club)
export const getClubThread = (id: string, chapter: number) =>
  send<{ posts: ClubPost[] }>(`/api/book-clubs?club=${encodeURIComponent(id)}&chapter=${chapter}`, { method: "GET", signedIn: true }).then((reply) => reply.posts)

export const startBookClub = (start: { workId: string; startsOn: string; chaptersPerWeek: number }) =>
  post<{ club: BookClubView }>({ op: "start", ...start }).then((reply) => reply.club)
export const joinBookClub = (id: string) => post<{ club: BookClubView }>({ op: "join", id }).then((reply) => reply.club)
export const leaveBookClub = (id: string) => post<Record<string, never>>({ op: "leave", id })
export const endBookClub = (id: string) => post<Record<string, never>>({ op: "end", id })
/** Says how far they've read, by hand: the last chapter read, or -1. Finishing chapters in the reader counts too. */
export const setClubReadThrough = (id: string, chapter: number) => post<{ club: BookClubView }>({ op: "read-through", id, chapter }).then((reply) => reply.club)
export const addClubPost = (id: string, chapter: number, body: string) => post<{ post: ClubPost }>({ op: "post", id, chapter, body }).then((reply) => reply.post)
export const removeClubPost = (id: string, postId: string) => post<Record<string, never>>({ op: "remove-post", id, postId })

const DAY = 86_400_000

/** The day chapter `index` is due: a week for each `chaptersPerWeek` chapters after the first is due. */
export function chapterDue(startsOn: string, chaptersPerWeek: number, index: number): string {
  const start = Date.parse(`${startsOn}T00:00:00.000Z`)
  return new Date(start + Math.floor(index / chaptersPerWeek) * 7 * DAY).toISOString().slice(0, 10)
}
