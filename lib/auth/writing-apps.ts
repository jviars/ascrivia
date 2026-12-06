// The browser's side of the apps that work with a writer's own pages: the writing tools in the editor and on the
// Publish page (Word lookup, Grammar and spelling, Send to Kindle) and the private addresses of the Calendar feed
// and the Shelf feed. Errors come back as AuthError with the server's words (lib/auth/circle-access.ts).

import type { GrammarIssue } from "../apps/grammar"
import type { WritingTools } from "../apps/writing-tools"
import type { WordLookup } from "../apps/word-lookup"
import { send } from "./circle-access"

// Asked once for all the editors and the Publish page on a screen, and again after a little while: a tool the
// owner or the writer just turned on shows up the next time the page is opened.
const TOOLS_FRESH_MS = 15_000
let remembered: { at: number; answer: Promise<WritingTools> } | null = null

/** Which writing tools are on for this writer. */
export function getWritingTools(): Promise<WritingTools> {
  if (remembered && Date.now() - remembered.at < TOOLS_FRESH_MS) return remembered.answer
  const answer = send<{ tools: WritingTools }>("/api/apps/writing-tools", { method: "GET", signedIn: true }).then((reply) => reply.tools)
  const entry = { at: Date.now(), answer }
  remembered = entry
  answer.catch(() => {
    if (remembered === entry) remembered = null
  })
  return answer
}

/** Forget what was asked, so the next screen asks again: after an app is turned on or off. */
export const forgetWritingTools = (): void => {
  remembered = null
}

/** Word lookup: the meanings and similar words for one word. Only the word is sent on, to the two dictionary services. */
export const lookUpWord = (word: string) => send<{ lookup: WordLookup }>("/api/apps/dictionary/lookup", { method: "POST", body: { word }, signedIn: true })

export interface CheckedScene {
  issues: GrammarIssue[]
  language: string | null
  more: boolean
  // Where the scene went.
  where: "private" | "public" | "other"
  host: string
}

/** Grammar and spelling: sends the scene's text to the circle's LanguageTool server and returns what it found. Only when asked. */
export const checkScene = (text: string) => send<CheckedScene>("/api/apps/languagetool/check", { method: "POST", body: { text }, signedIn: true })

/** Send to Kindle: emails a saved book's EPUB to the writer's own Kindle. */
export const sendBookToKindle = (projectId: string) => send<{ title: string; sentTo: string }>("/api/apps/kindle/send", { method: "POST", body: { projectId }, signedIn: true })

// A writer's private feed address: its path on this server for each kind of feed, and when it was made.
export interface FeedAddress {
  createdAt: string
  paths: Record<string, string>
}

export type FeedApp = "calendar" | "rss"

export const getFeedAddress = (app: FeedApp) => send<{ feed: FeedAddress | null }>(`/api/apps/${app}/address`, { method: "GET", signedIn: true })

/** Makes the writer's address if they have none; with `renew`, a new one in place of the old (the old stops working). */
export const makeFeedAddress = (app: FeedApp, renew = false) => send<{ feed: FeedAddress }>(`/api/apps/${app}/address`, { method: "POST", body: { renew }, signedIn: true })

export const stopFeedAddress = (app: FeedApp) => send<{ feed: null }>(`/api/apps/${app}/address`, { method: "DELETE", signedIn: true })
