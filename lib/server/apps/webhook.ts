// Chat (Discord, Slack, Telegram), on the server: up to three chats, each posted a short line about what happens in
// the circle (lib/server/chat-messages.ts has the lines and the request each service takes). The owner picks which
// of the five kinds of news get posted. A line is a sentence and a link, never chapter text.
//
// The chats are the owner's settings, kept sealed with the rest (lib/server/apps.ts) as a list of JSON strings under
// `chats`, because a chat has several parts and the registry's fields hold one value each. Their addresses and
// tokens are secrets: a page is only ever told a chat's name and the last four characters (`describe`), and saving
// with a secret left empty keeps the one that's saved. `prepare` checks each chat when it's saved.
//
// Every request goes out through lib/server/outbound.ts: https only, public addresses only, no redirects, and the
// answer read up to a limit. `deliver` plugs into the outbox (lib/server/app-outbox.ts) on the activity stream and the
// circle's own records (threads, sprints, challenges, the shelf). If one chat refuses a line, the others still get it.
// A chat that's down for a moment is tried again in a minute, without posting twice to the ones that took it; one that
// has said no for good (its address is gone, its token is wrong) is given up on for that line, so it can't hold up the
// others, and the owner is told what to fix, at most once a day.

import { randomBytes } from "node:crypto"
import type { FieldValues } from "../../apps/fields"
import { endingOf } from "../../apps/fields"
import { eventHref, threadHref } from "../../community/groups"
import type { Challenge, GroupEvent, PublishedWork, Thread, User } from "../../community/types"
import type { CloudRecord } from "../../cloud/local-db"
import { GiveUp, type DeliverContext, type OutboxEvent, type OutboxStream } from "../app-outbox"
import { AppProblem, type AppsDeps } from "../apps"
import { absolute, circleBase } from "../notify-email"
import {
  chatRequest,
  chatResult,
  isBotToken,
  isChatId,
  isDiscordHook,
  isSlackHook,
  MAX_CHATS,
  presetLabel,
  PRESETS,
  testRequest,
  topicOf,
  type Chat,
  type ChatEvent,
  type ChatRequest,
  type ChatResult,
  type Preset,
} from "../chat-messages"
import { checkOutboundAddress, outboundFetch, OutboundError, type OutboundOptions, type Resolver } from "../outbound"
import type { AppContext, PrepareInput, ServerApp } from "./types"

/* ---------- the chats ------------------------------------------------------------------------------ */

const isPreset = (value: unknown): value is Preset => PRESETS.some((preset) => preset.value === value)

const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/** The chats saved in the owner's settings. One that can't be read is left out. */
export function chatsOf(config: FieldValues | null | undefined): Chat[] {
  const stored = config?.chats
  if (!Array.isArray(stored)) return []
  const chats: Chat[] = []
  for (const entry of stored) {
    try {
      const chat = JSON.parse(entry) as Partial<Chat>
      if (typeof chat.id === "string" && isPreset(chat.preset) && typeof chat.name === "string") chats.push(chat as Chat)
    } catch {
      // Not a chat: skipped.
    }
  }
  return chats
}

export interface PrepareOptions {
  // Looks a name up, for the address check of a plain web hook. Tests give it their own.
  resolve?: Resolver
}

/**
 * The chats the owner sent, checked, with the secret of each one they left empty kept from the chat saved under the
 * same id. Throws an AppProblem with words for the owner for anything that won't work.
 */
export async function prepareChats(sent: unknown, saved: Chat[], options: PrepareOptions = {}): Promise<Chat[]> {
  if (!Array.isArray(sent)) throw new AppProblem("The chats should be a list.")
  if (sent.length > MAX_CHATS) throw new AppProblem(`You can add up to ${MAX_CHATS} chats. Remove one first.`)
  const chats: Chat[] = []
  for (const entry of sent) {
    if (!entry || typeof entry !== "object") throw new AppProblem("One of the chats isn’t filled in.")
    const input = entry as Record<string, unknown>
    if (!isPreset(input.preset)) throw new AppProblem("Pick Discord, Slack, Telegram or another service for each chat.")
    const preset = input.preset
    const same = saved.find((chat) => chat.id === input.id && chat.preset === preset)
    const name = asText(input.name).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 40) || presetLabel(preset)
    const id = same?.id ?? `chat_${randomBytes(4).toString("hex")}`
    if (chats.some((chat) => chat.id === id)) throw new AppProblem("Two chats have the same place in the list. Reload the page and try again.")
    if (preset === "telegram") {
      const token = asText(input.token) || same?.token || ""
      const chatId = asText(input.chatId) || same?.chatId || ""
      if (!token) throw new AppProblem(`Paste the bot token for ${name}. @BotFather gives it to you.`)
      if (!isBotToken(token)) throw new AppProblem(`The bot token for ${name} doesn’t look right. It's a number, a colon and a long run of letters and numbers.`)
      if (!chatId) throw new AppProblem(`Enter the number of the chat for ${name}.`)
      if (!isChatId(chatId)) throw new AppProblem(`The chat for ${name} should be its number (groups start with a minus sign) or a channel’s @name.`)
      chats.push({ id, preset, name, token, chatId })
      continue
    }
    const url = asText(input.url) || same?.url || ""
    if (!url) throw new AppProblem(`Paste the web hook’s address for ${name}.`)
    if (preset === "discord" && !isDiscordHook(url)) throw new AppProblem(`That isn’t a Discord web hook address for ${name}. It starts with https://discord.com/api/webhooks/.`)
    if (preset === "slack" && !isSlackHook(url)) throw new AppProblem(`That isn’t a Slack incoming web hook address for ${name}. It starts with https://hooks.slack.com/services/.`)
    // Any other web hook can be anywhere, so it's looked up and must be a public address; the others are on their services' own hosts.
    if (preset === "json") await checkOutboundAddress(url, { resolve: options.resolve })
    chats.push({ id, preset, name, url })
  }
  return chats
}

/** A chat as the owner's page may see it: its name, its kind, and enough of its secret to tell it from another. */
export function describeChat(chat: Chat): { id: string; preset: Preset; name: string; hint: string } {
  if (chat.preset === "telegram") return { id: chat.id, preset: chat.preset, name: chat.name, hint: `Chat ${chat.chatId}, bot token ending ${endingOf(chat.token ?? "") ?? "…"}` }
  let host = ""
  try {
    host = new URL(chat.url ?? "").hostname
  } catch {
    // Left blank.
  }
  return { id: chat.id, preset: chat.preset, name: chat.name, hint: `${host}, address ending ${endingOf(chat.url ?? "") ?? "…"}` }
}

/* ---------- what happened, as a line --------------------------------------------------------------- */

const userOf = (context: AppsDeps, id: string) => context.db.get<User>("users", id)

/** The line to post for an event the circle wrote, or null when it isn't one a chat is told about (or shouldn't be: taken down, cancelled, unlisted). */
export async function chatEventFor(event: OutboxEvent, context: Pick<AppsDeps, "db" | "circleName">): Promise<ChatEvent | null> {
  const circle = (await context.circleName?.()) ?? "Our circle"
  const find = (id: string) => userOf(context as AppsDeps, id)
  switch (event.stream) {
    case "activity": {
      if (event.activity.kind !== "joined") return null
      const who = await find(event.activity.actorId)
      return who && !who.house ? { kind: "joined", who: who.displayName, circle, path: `/u/${who.handle}` } : null
    }
    case "threads": {
      const thread = event.record as Thread
      if (thread.state !== "visible") return null
      const who = await find(thread.authorId)
      return { kind: "thread", who: who?.displayName ?? "Someone", title: thread.title, circle, path: threadHref(thread.id) }
    }
    case "sprints": {
      const sprint = event.record as GroupEvent
      if (sprint.cancelledAt) return null
      const who = await find(sprint.hostId)
      return { kind: "sprint-planned", who: who?.displayName ?? "Someone", title: sprint.title, startsAt: sprint.startsAt, minutes: sprint.minutes, circle, path: eventHref(sprint.id) }
    }
    case "sprint-starts": {
      const sprint = event.record as GroupEvent
      if (sprint.cancelledAt) return null
      return { kind: "sprint-starting", title: sprint.title, minutes: sprint.minutes, circle, path: eventHref(sprint.id) }
    }
    case "challenges": {
      const challenge = event.record as Challenge
      const who = await find(challenge.ownerId)
      return { kind: "challenge-started", who: who?.displayName ?? "Someone", title: challenge.title, words: challenge.goal.target, endsOn: challenge.endsOn, circle, path: `/challenges/${challenge.id}` }
    }
    case "shelf": {
      const work = event.record as PublishedWork
      if (work.mode === "unlisted") return null
      const who = await find(work.ownerId)
      const name = who?.displayName ?? "Someone"
      // A book's first appearance is also the moment of its newest chapter; later, the chapters dated that moment are the new ones.
      if (work.publishedAt === work.lastChapterAt) return { kind: "book", who: name, title: work.title, circle, path: `/books/${work.id}` }
      const fresh = (work.chapters ?? []).filter((chapter) => chapter.kind === "chapter" && work.chapterDates?.[chapter.id] === work.lastChapterAt).map((chapter) => chapter.title)
      return fresh.length > 0 ? { kind: "chapters", who: name, title: work.title, chapters: fresh, circle, path: `/books/${work.id}` } : null
    }
    default:
      return null
  }
}

/* ---------- posting -------------------------------------------------------------------------------- */

export interface PostOptions extends Pick<OutboundOptions, "send" | "resolve"> {
  now?: () => Date
}

/** Posts one request to one chat and says whether it took it. Never throws for a chat that can't be reached: that's a result with words. */
export async function post(chat: Chat, request: ChatRequest, options: PostOptions = {}): Promise<ChatResult> {
  try {
    const response = await outboundFetch(request.url, { method: request.method, headers: request.headers, body: request.body, maxBytes: 16 * 1024, send: options.send, resolve: options.resolve })
    return chatResult(chat, { status: response.status, body: response.text() })
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error
    // The address never leaves the sentence: Telegram's is the bot token.
    const words = `${chat.name} (${presetLabel(chat.preset)}): ${error.message}`
    return { ok: false, words, retry: error.reason === "timeout" || error.reason === "network" }
  }
}

// A chat that took a line, written down while another chat hasn't, so the second try doesn't post it again.
const HOLD_MS = 60 * 60 * 1000

const markerId = (key: string, chat: Chat) => `chat-sent:${key}:${chat.id}`

interface MarkerRecord extends CloudRecord {
  kind: "chat-sent"
}

/**
 * Posts an event the circle wrote to every chat, if the owner chose to post that kind of news. If a chat refuses it,
 * the rest still get it. A refusal that may pass (the service is busy or didn't answer) makes an AppProblem with the
 * owner's words, so the outbox tries again in a minute; the chats that took it are remembered, so only the others are
 * tried, for an hour after the event at most. If every refusal is for good (or that hour is up), the outbox is not held: a GiveUp with the owner's words for the first one marks
 * the app and tells the owner, and moves on to the next line. Resolves true when a chat took the line.
 */
export async function deliverChat(event: OutboxEvent, context: DeliverContext, options: PostOptions = {}): Promise<boolean | void> {
  const chats = chatsOf(context.config)
  if (chats.length === 0) return
  const chosen = new Set(Array.isArray(context.config.events) ? context.config.events : [])
  const chatEvent = await chatEventFor(event, context)
  if (!chatEvent || !chosen.has(topicOf(chatEvent))) return
  const base = circleBase(context.env)
  const link = base ? absolute(base, chatEvent.path) : ""
  const at = options.now?.() ?? new Date((context.now ?? Date.now)())
  const refusals: Extract<ChatResult, { ok: false }>[] = []
  let resumed = false
  const took: Chat[] = []
  for (const chat of chats) {
    if (await context.db.get<MarkerRecord>("accountSecrets", markerId(context.idempotencyKey, chat))) {
      resumed = true
      continue
    }
    const result = await post(chat, chatRequest(chat, chatEvent, link, at), options)
    if (result.ok) took.push(chat)
    else refusals.push(result)
  }
  const again = refusals.find((refusal) => refusal.retry)
  // A chat that keeps not answering holds the circle's news back for an hour at most; then this line is
  // let go like a refusal for good, and the owner is told.
  const heldFor = (context.now ?? Date.now)() - Date.parse(event.at)
  if (again && !(heldFor > HOLD_MS)) {
    for (const chat of took) await context.db.put("accountSecrets", { id: markerId(context.idempotencyKey, chat), kind: "chat-sent" } satisfies MarkerRecord)
    throw new AppProblem(again.words)
  }
  if (resumed) for (const chat of chats) await context.db.delete("accountSecrets", markerId(context.idempotencyKey, chat))
  if (refusals.length > 0) throw new GiveUp(refusals[0].words, true)
  return took.length > 0
}

/** The Test button: a short line to each chat. Says which took it; throws an AppProblem for the first that didn't. */
export async function testChats(context: AppContext, options: PostOptions = {}): Promise<string> {
  const chats = chatsOf(context.config)
  if (chats.length === 0) throw new AppProblem("Add a chat first, then send a test line.", 409)
  const circle = (await context.circleName?.()) ?? "Our circle"
  const at = options.now?.() ?? new Date((context.now ?? Date.now)())
  for (const chat of chats) {
    const result = await post(chat, testRequest(chat, circle, at), options)
    if (!result.ok) throw new AppProblem(result.words)
  }
  return chats.length === 1 ? `A test line went to ${chats[0].name}. Check the chat for it.` : `A test line went to all ${chats.length} chats. Check them for it.`
}

/** The streams the app reads: who joined, and the circle's own records. */
export const STREAMS: OutboxStream[] = ["activity", "threads", "sprints", "sprint-starts", "challenges", "shelf"]

const app: ServerApp = {
  ready: true,
  async prepare({ values, raw, existing }: PrepareInput) {
    const saved = chatsOf(existing)
    const chats = raw.chats === undefined ? saved : await prepareChats(raw.chats, saved)
    return { ...values, chats: chats.map((chat) => JSON.stringify(chat)) }
  },
  async beforeOn(context) {
    if (chatsOf(context.config).length === 0) throw new AppProblem("Add at least one chat first, then turn Chat on.")
  },
  describe: (context) => ({ chats: chatsOf(context.config).map(describeChat), maxChats: MAX_CHATS }),
  test: (context) => testChats(context),
  deliver: (event, context) => deliverChat(event, context),
  streams: STREAMS,
}

export default app
