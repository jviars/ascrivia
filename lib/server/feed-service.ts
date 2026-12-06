// What the two feed routes do, without the web server so the tests can run it: turning a private address
// into the calendar or the shelf feed for the writer it belongs to, and the writer's own side of it (making,
// showing and replacing their address). The routes under app/api/apps/calendar and app/api/apps/rss only
// read the request and hand it here.
//
// A feed has no sign-in, so every way of not getting one gets the same answer, which says nothing:
// a token that is wrong, replaced or for the other feed, an app the owner turned off, a writer who turned
// it off for themselves, an account that is gone or being deleted. Only a token that works shows anything,
// and only that writer's own events. (Turning the app off, either way, also deletes the address itself, in
// lib/server/apps/calendar.ts and rss.ts, so turning it on again makes a new one; the checks here are the second lock.)
//
// No "server-only" here, so the tests can reach it.

import { buildIcs, type IcsEvent } from "../apps/ics"
import { buildAtom, buildRss, shelfEntries, type FeedInfo } from "../apps/shelf-feed"
import type { CloudDb } from "../cloud/local-db"
import { eventHref } from "../community/groups"
import { cleanCircleName, DEFAULT_CIRCLE_NAME, normalizeSiteSettings, SITE_SETTINGS_ID } from "../community/site"
import type { Block, Challenge, GroupEvent, PublishedWork, SiteSettings, Submission, User } from "../community/types"
import { WAITING } from "../submissions"
import { isAppOn, personalPrefs, type AppsDeps } from "./apps"
import { ensureFeedAddress, failureGuard, findFeedAddress, looksLikeToken, renewFeedAddress, resolveFeedToken, type FeedApp } from "./feed-tokens"

const DAY_MS = 24 * 60 * 60_000

/** What a feed answers with. Anything but 200 has no body worth reading. */
export type FeedAnswer = { status: 200; body: string; contentType: string } | { status: 404 | 429 }

export const NOT_FOUND: FeedAnswer = { status: 404 }

// The addresses a feed is read at, by app: its path after the token.
const EXTENSIONS: Record<FeedApp, readonly string[]> = { calendar: ["ics"], rss: ["atom", "rss"] }

/** The feed's path: /api/apps/calendar/feed/<token>.ics, /api/apps/rss/feed/<token>.atom (or .rss for RSS 2.0). */
export const feedPath = (appId: FeedApp, token: string, extension = EXTENSIONS[appId][0]) => `/api/apps/${appId}/feed/${token}.${extension}`

// Too many wrong tries from one place in ten minutes. Right ones are never counted.
const guard = failureGuard(30, 10 * 60_000)

// One token read far more often than any calendar or reader would is somebody's script.
const perToken = new Map<string, number[]>()
const TOKEN_READS = { max: 240, windowMs: 60 * 60_000 }
function tokenBusy(hash: string, now: number): boolean {
  const recent = (perToken.get(hash) ?? []).filter((time) => now - time < TOKEN_READS.windowMs)
  if (perToken.size > 5000) {
    for (const [other, times] of perToken) if (!times.some((time) => now - time < TOKEN_READS.windowMs)) perToken.delete(other)
  }
  if (recent.length >= TOKEN_READS.max) {
    perToken.set(hash, recent)
    return true
  }
  perToken.set(hash, [...recent, now])
  return false
}

/** Forgets what the limits remember: for tests. */
export function resetFeedLimits(): void {
  perToken.clear()
  guard.reset()
}

const circleNameOf = async (db: CloudDb): Promise<string> => cleanCircleName(normalizeSiteSettings(await db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID)).circleName) ?? DEFAULT_CIRCLE_NAME

const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10)

/** The circle's sprints and challenges, and this writer's own follow-ups, as the events of a calendar feed. */
export async function calendarEvents(deps: Pick<AppsDeps, "db" | "now">, userId: string, origin: string, circle: string): Promise<IcsEvent[]> {
  const now = (deps.now ?? Date.now)()
  const [sprints, challenges, submissions] = await Promise.all([
    // A week back, so a sprint just cancelled still reaches the calendars that have it.
    deps.db.query<GroupEvent>("groupEvents", { where: { startsAt: { gte: new Date(now - 7 * DAY_MS).toISOString() } }, orderBy: { field: "startsAt" }, limit: 500 }),
    deps.db.query<Challenge>("challenges", { where: { endsOn: { gte: dayKey(now - 30 * DAY_MS) } }, orderBy: { field: "endsOn" }, limit: 200 }),
    deps.db.find<Submission>("submissions", { userId }),
  ])
  const events: IcsEvent[] = []
  for (const sprint of sprints) {
    const end = new Date(Date.parse(sprint.startsAt) + sprint.minutes * 60_000)
    if (Number.isNaN(end.getTime())) continue
    events.push({
      uid: `sprint-${sprint.id}@ascrivia`,
      summary: `Sprint: ${sprint.title}`,
      description: `A writing sprint with ${circle}: ${sprint.minutes} minutes.`,
      url: `${origin}${eventHref(sprint.id)}`,
      when: { start: sprint.startsAt, end: end.toISOString() },
      stamp: sprint.cancelledAt ?? sprint.createdAt,
      cancelled: Boolean(sprint.cancelledAt),
      remindMinutes: 15,
    })
  }
  for (const challenge of challenges) {
    events.push({
      uid: `challenge-${challenge.id}@ascrivia`,
      summary: `Challenge: ${challenge.title}`,
      description: `A writing challenge with ${circle}: ${challenge.goal.target.toLocaleString("en-US")} words from ${challenge.startsOn} to ${challenge.endsOn}.`,
      url: `${origin}/challenges/${encodeURIComponent(challenge.id)}`,
      when: { firstDay: challenge.startsOn, lastDay: challenge.endsOn },
      stamp: challenge.createdAt,
    })
  }
  // Their own follow-ups: the ones still waiting on an answer, from two weeks ago on.
  const since = dayKey(now - 14 * DAY_MS)
  for (const submission of submissions) {
    if (!submission.followUpOn || !WAITING.has(submission.status) || submission.followUpOn < since) continue
    const outlet = submission.outlet || submission.recipient
    events.push({
      uid: `follow-up-${submission.id}@ascrivia`,
      summary: `Follow up: ${submission.title}${outlet ? ` (${outlet})` : ""}`,
      description: `You sent this on ${submission.sentOn} and nothing has come back yet.`,
      url: `${origin}/submissions`,
      when: { firstDay: submission.followUpOn, lastDay: submission.followUpOn },
      stamp: submission.updatedAt,
    })
  }
  return events
}

/** The news on the shelf for one reader: books and chapters, as entries. */
async function shelfFor(db: CloudDb, userId: string, origin: string) {
  const [works, blocking, blockedBy] = await Promise.all([
    db.query<PublishedWork>("published", { orderBy: { field: "updatedAt", direction: "desc" }, limit: 200, listing: true }),
    db.find<Block>("blocks", { blockerId: userId }),
    db.find<Block>("blocks", { blockedId: userId }),
  ])
  const blocked = new Set<string>([...blocking.map((block) => block.blockedId), ...blockedBy.map((block) => block.blockerId)])
  return shelfEntries(works, { origin, readerId: userId, blocked })
}

// The writer an address is for, if they are still someone in the circle and have this feed on.
async function readerOf(deps: AppsDeps, appId: FeedApp, userId: string): Promise<boolean> {
  const user = await deps.db.get<User>("users", userId)
  if (!user || user.house || user.deletionScheduledFor) return false
  if (!(await isAppOn(deps, appId))) return false
  return Boolean((await personalPrefs(deps, appId, userId))?.enabled)
}

export interface FeedRequest {
  // The text after /feed/ in the address: the token and, after a dot, the kind of feed.
  token: string
  // The circle's address without a trailing slash.
  origin: string
  // Who is asking, for the limit on wrong tries.
  visitor: string
}

/** The calendar or shelf feed for a private address; 404 for any address that isn't one that works. */
export async function serveFeed(deps: AppsDeps, appId: FeedApp, request: FeedRequest): Promise<FeedAnswer> {
  const now = (deps.now ?? Date.now)()
  if (guard.blocked(request.visitor, now)) return { status: 429 }
  const [, token, extension] = /^([^.]*)(?:\.([a-z]+))?$/.exec(request.token) ?? []
  const kind = extension ?? EXTENSIONS[appId][0]
  const reader = token && looksLikeToken(token) && EXTENSIONS[appId].includes(kind) ? await resolveFeedToken(deps, appId, token) : null
  if (!reader) {
    guard.failed(request.visitor, now)
    return NOT_FOUND
  }
  // A real address that is switched off, or whose writer has gone, is no more than an address that isn't.
  if (!(await readerOf(deps, appId, reader.userId))) return NOT_FOUND
  if (tokenBusy(reader.hash, now)) return { status: 429 }

  const circle = await circleNameOf(deps.db)
  if (appId === "calendar") {
    const events = await calendarEvents(deps, reader.userId, request.origin, circle)
    return { status: 200, body: buildIcs({ name: circle, description: `Sprints and challenges from ${circle}, and your own submission follow-ups.`, events }), contentType: "text/calendar; charset=utf-8" }
  }
  const entries = await shelfFor(deps.db, reader.userId, request.origin)
  const info: FeedInfo = {
    title: circle,
    self: `${request.origin}${feedPath(appId, token, kind)}`,
    home: `${request.origin}/library`,
    updated: entries[0]?.updated ?? new Date(now).toISOString(),
  }
  return kind === "rss"
    ? { status: 200, body: buildRss(info, entries), contentType: "application/rss+xml; charset=utf-8" }
    : { status: 200, body: buildAtom(info, entries), contentType: "application/atom+xml; charset=utf-8" }
}

/* ---------- the writer's own side ---------------------------------------------------------------- */

export interface MyFeed {
  // The address's path for the feed, or the Atom one and its RSS twin.
  paths: Record<string, string>
  createdAt: string
}

export type MyFeedResult = { ok: true; feed: MyFeed | null } | { ok: false; status: number; message: string }

const pathsFor = (appId: FeedApp, token: string, createdAt: string): MyFeed => ({
  createdAt,
  paths: Object.fromEntries(EXTENSIONS[appId].map((extension) => [extension, feedPath(appId, token, extension)])),
})

/** The writer's address, if they have one. */
export async function readMyFeed(deps: AppsDeps, appId: FeedApp, userId: string): Promise<MyFeedResult> {
  const found = await findFeedAddress(deps, appId, userId)
  return { ok: true, feed: found ? pathsFor(appId, found.token, found.createdAt) : null }
}

/**
 * Makes the writer's address, or a new one in place of the old (the old stops working at once). Only for a
 * writer who has turned the app on for themselves, in a circle whose owner has.
 */
export async function makeMyFeed(deps: AppsDeps, appId: FeedApp, userId: string, options: { renew: boolean }): Promise<MyFeedResult> {
  if (!(await readerOf(deps, appId, userId))) {
    return { ok: false, status: 409, message: "Turn this on for yourself first, and then you get an address." }
  }
  const address = options.renew ? await renewFeedAddress(deps, appId, userId) : await ensureFeedAddress(deps, appId, userId)
  return { ok: true, feed: pathsFor(appId, address.token, address.createdAt) }
}
