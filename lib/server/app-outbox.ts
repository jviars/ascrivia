// The outbox: how what happens in the circle reaches the apps that tell someone about it (email me, phone
// notifications, chat). Every minute the server (server/scheduler.ts, through app/api/apps/tick) reads the
// notifications and the activity events written since each app last looked, and hands them one at a time to
// the app's deliverer, in the order they happened.
//
//   registerDeliverer("push", async (event, context) => { ... })
//
// An app plugs in with `registerDeliverer` (lib/server/apps/index.ts does it for every app that has a
// `deliver`). The deliverer decides whether the event is for it: for a personal app, whether the writer it's
// about turned the app on (usersWithAppOn), and says whether it actually sent something (it resolves true then,
// and with nothing when the event wasn't for it). It throws an AppProblem, with words for the owner, when it
// can't send; the app is then marked as needing attention (and the owner is told, at most once a day) and that
// event is tried again next minute, with nothing after it, until it goes through or is a day old. It throws
// GiveUp for an event that can never be sent (so it isn't tried again), and GiveUp with words for the owner
// for one that can't be sent because of something the owner can fix, which marks the app and tells them as an
// AppProblem does but moves on, so one chat that has gone away doesn't hold up the others. One app failing
// never holds up another. An app is marked as working only by a turn that sent something.
//
// Delivery is at least once. Each app keeps a cursor (the time of the last event it was given, and which
// events at that exact time) that moves after every event, so a restart picks up where it left off. If the
// server stops between a send and the cursor moving, that one event comes again, which is what
// `context.idempotencyKey` is for: the same key for the same event and app, to hand on to a service that
// can ignore a repeat (Resend takes it as the Idempotency-Key header).
//
// An app starts from now when it's turned on (startOutbox), so turning it on never sends the past.
//
// Only one turn runs at a time (the scheduler gives up waiting for a turn after 55 seconds, but the turn goes on,
// and the next minute's would otherwise start beside it and send the same things twice), and a turn stops picking
// up new events after 40 seconds, leaving them for the next. A place is never saved further back than the one
// already kept.
//
// No "server-only" here, so the tests can reach it.

import type { CloudCollection, CloudDb, CloudRecord } from "../cloud/local-db"
import type { FieldValues } from "../apps/fields"
import { appDef, type AppId } from "../apps/registry"
import type { ActivityEvent, Notification } from "../community/types"
import { AppProblem, appConfig, appFailed, appWorked, getApp, isAppOn, type AppsDeps } from "./apps"

// Notifications and activity are what the circle writes to tell people things. The rest are the circle's own
// records, read as they appear, for an app that tells a chat about them (Chat): a thread on the board, a sprint
// planned or starting, a challenge starting, a book or chapter put on the shelf.
export type RecordStream = "threads" | "sprints" | "sprint-starts" | "challenges" | "shelf"
export type OutboxStream = "notifications" | "activity" | RecordStream

export type OutboxEvent =
  | { stream: "notifications"; key: string; at: string; notification: Notification }
  | { stream: "activity"; key: string; at: string; activity: ActivityEvent }
  // `record` is the thread, GroupEvent, Challenge or PublishedWork (a listing, so no chapter text), as the app's own code knows it.
  | { stream: RecordStream; key: string; at: string; record: CloudRecord }

export interface DeliverContext extends AppsDeps {
  appId: AppId
  // The owner's settings for the app, opened. Empty for an app with none.
  config: FieldValues
  // The same for the same event and app, however many times it's tried: "<appId>/<stream>:<id>".
  idempotencyKey: string
}

// Resolves true when it sent something (an email, a phone message, a line in a chat), and with nothing when the
// event wasn't for the app or was only put aside for later: a turn that sent nothing doesn't clear "needs attention".
export type Deliver = (event: OutboxEvent, context: DeliverContext) => Promise<boolean | void>

/**
 * Throw this from a deliverer for an event that can never be sent. It is skipped, not tried again, and the app isn't
 * marked as broken. With `tellOwner`, `message` is in plain words for the owner (a chat whose address no longer works):
 * the app is marked as needing attention and the owner told, at most once a day, as for an AppProblem, and the outbox
 * moves on to the next event.
 */
export class GiveUp extends Error {
  constructor(
    message = "This one can’t be delivered.",
    readonly tellOwner = false,
  ) {
    super(message)
    this.name = "GiveUp"
  }
}

export interface Deliverer {
  appId: AppId
  streams: OutboxStream[]
  deliver: Deliver
}

const registered = new Map<AppId, Deliverer>()

/** Plugs an app into the outbox. Registering the same app again replaces the first. */
export function registerDeliverer(appId: AppId, deliver: Deliver, options: { streams?: OutboxStream[] } = {}): void {
  registered.set(appId, { appId, deliver, streams: options.streams ?? ["notifications"] })
}

export const deliverers = (): Deliverer[] => [...registered.values()]

/** Forgets every registered deliverer: for tests. */
export const clearDeliverers = (): void => registered.clear()

// Events less than this old aren't read yet: one written a moment ago may still be on its way to the database
// behind a later one, and a cursor that had moved past it would never see it.
export const SETTLE_MS = 5_000
// An event this old is skipped, not delivered, so an app that was broken for days doesn't flood when it recovers.
export const GIVE_UP_AFTER_MS = 24 * 60 * 60_000
const BATCH = 100

interface StreamCursor {
  // The time of the last event handed over.
  at: string
  // The events at exactly that time that have been handed over, because several can share a millisecond.
  seen: string[]
}

interface CursorRecord extends CloudRecord {
  notifications: StreamCursor
  activity: StreamCursor
  // The streams after those two, each from the moment it was first looked at.
  records?: Partial<Record<RecordStream, StreamCursor>>
  updatedAt: string
}

// Where each stream is read from, and the field that says when. A challenge's is the day it starts (a day
// key, "2026-11-01", which sorts before any time on that day); a sprint's second stream is when it starts.
const SOURCES: Record<OutboxStream, { collection: CloudCollection; field: string; listing?: boolean }> = {
  notifications: { collection: "notifications", field: "createdAt" },
  activity: { collection: "activity", field: "createdAt" },
  threads: { collection: "threads", field: "createdAt" },
  sprints: { collection: "groupEvents", field: "createdAt" },
  "sprint-starts": { collection: "groupEvents", field: "startsAt" },
  challenges: { collection: "challenges", field: "startsOn" },
  // When the newest chapter, or the book itself, came out. A listing, so the chapters' text isn't read.
  shelf: { collection: "published", field: "lastChapterAt", listing: true },
}

const isRecordStream = (stream: OutboxStream): stream is RecordStream => stream !== "notifications" && stream !== "activity"

const cursorOf = (record: CursorRecord, stream: OutboxStream): StreamCursor => (stream === "notifications" || stream === "activity" ? record[stream] : record.records![stream]!)

const cursorId = (appId: AppId) => `app-outbox:${appId}`

const startedAt = (at: Date): StreamCursor => ({ at: at.toISOString(), seen: [] })

/** Starts the app's outbox at this moment: what already happened isn't sent. Called when it's turned on. */
export async function startOutbox(db: CloudDb, appId: AppId, at: Date = new Date()): Promise<void> {
  await db.put("accountSecrets", { id: cursorId(appId), notifications: startedAt(at), activity: startedAt(at), records: startedRecords(at), updatedAt: at.toISOString() } satisfies CursorRecord)
}

function startedRecords(at: Date): Partial<Record<RecordStream, StreamCursor>> {
  const records: Partial<Record<RecordStream, StreamCursor>> = {}
  for (const stream of Object.keys(SOURCES) as OutboxStream[]) if (isRecordStream(stream)) records[stream] = startedAt(at)
  return records
}

/** Forgets the app's place. Called when it's turned off. */
export const stopOutbox = (db: CloudDb, appId: AppId): Promise<void> => db.delete("accountSecrets", cursorId(appId))

async function readStream(db: CloudDb, stream: OutboxStream, cursor: StreamCursor, settledBefore: string): Promise<OutboxEvent[]> {
  const limit = BATCH + cursor.seen.length
  const source = SOURCES[stream]
  const where = { [source.field]: { gte: cursor.at, lt: settledBefore } }
  const orderBy = { field: source.field, direction: "asc" as const }
  const done = new Set(cursor.seen)
  if (stream === "notifications") {
    const found = await db.query<Notification>("notifications", { where, orderBy, limit })
    return found.filter((notification) => !done.has(notification.id)).map((notification) => ({ stream, key: `notification:${notification.id}`, at: notification.createdAt, notification }))
  }
  if (stream === "activity") {
    const found = await db.query<ActivityEvent>("activity", { where, orderBy, limit })
    return found.filter((activity) => !done.has(activity.id)).map((activity) => ({ stream, key: `activity:${activity.id}`, at: activity.createdAt, activity }))
  }
  const found = await db.query<CloudRecord>(source.collection, { where, orderBy, limit, listing: source.listing })
  return found
    .map((record) => ({ record, at: String((record as unknown as Record<string, unknown>)[source.field]) }))
    // Handed over already only if it was at this very moment: a book that came out earlier and has a new chapter now comes again.
    .filter(({ record, at }) => !(at === cursor.at && done.has(record.id)))
    .map(({ record, at }) => ({ stream, key: `${stream}:${record.id}@${at}`, at, record }))
}

const idOf = (event: OutboxEvent) => (event.stream === "notifications" ? event.notification.id : event.stream === "activity" ? event.activity.id : event.record.id)

function moveCursor(cursor: StreamCursor, event: OutboxEvent): void {
  if (event.at === cursor.at) cursor.seen.push(idOf(event))
  else {
    cursor.at = event.at
    cursor.seen = [idOf(event)]
  }
}

// Whichever of two places for a stream is further on; at the same moment, the events handed over in either.
function furthest(stored: StreamCursor | undefined, mine: StreamCursor | undefined): StreamCursor | undefined {
  if (!stored || !mine) return stored ?? mine
  if (stored.at !== mine.at) return stored.at > mine.at ? stored : mine
  return { at: mine.at, seen: [...new Set([...stored.seen, ...mine.seen])] }
}

/**
 * Saves the app's place, never further back than the one kept (a turn that was slow to finish, or the app turned off and
 * on again meanwhile, must not move it backwards and send what was sent). False when no place is kept any more, because
 * the app was turned off while this was going: nothing is saved then, or the past would be sent when it's turned on.
 */
async function saveCursor(db: CloudDb, appId: AppId, mine: CursorRecord): Promise<boolean> {
  const stored = await db.get<CursorRecord>("accountSecrets", cursorId(appId))
  if (!stored) return false
  const records: Partial<Record<RecordStream, StreamCursor>> = {}
  for (const stream of Object.keys(SOURCES) as OutboxStream[]) {
    if (isRecordStream(stream)) records[stream] = furthest(stored.records?.[stream], mine.records?.[stream])
  }
  await db.put("accountSecrets", { ...mine, notifications: furthest(stored.notifications, mine.notifications)!, activity: furthest(stored.activity, mine.activity)!, records } satisfies CursorRecord)
  return true
}

export interface OutboxResult {
  // Events a deliverer sent something for.
  delivered: number
  // Events not delivered: too old, or given up on.
  skipped: number
  // Deliverers that failed this time.
  failed: number
  // 1 when another turn was still going, so this one did nothing.
  busy?: number
}

const failureWords = (appId: AppId, error: unknown): string =>
  error instanceof AppProblem ? error.message : `${appDef(appId).name} couldn’t send something just now. Ascrivia will try again in a minute.`

// When a turn must stop picking up new events, and how to tell.
interface Budget {
  clock: () => number
  stopAt: number
}

async function runDeliverer(deps: AppsDeps, deliverer: Deliverer, result: OutboxResult, budget: Budget): Promise<void> {
  const { appId } = deliverer
  const now = new Date((deps.now ?? Date.now)())
  if (!(await isAppOn(deps, appId))) {
    await stopOutbox(deps.db, appId)
    return
  }
  let cursor = await deps.db.get<CursorRecord>("accountSecrets", cursorId(appId))
  if (!cursor) {
    // On, but no place kept (it was turned on before the outbox existed): start from now.
    await startOutbox(deps.db, appId, now)
    return
  }
  if (!cursor.records) {
    // Kept before the circle's own records were streams: those start from now, like the rest did when it was turned on.
    cursor = { ...cursor, records: startedRecords(now) }
    await deps.db.put("accountSecrets", cursor)
  }
  const settledBefore = new Date(now.getTime() - SETTLE_MS).toISOString()
  const tooOld = new Date(now.getTime() - GIVE_UP_AFTER_MS).toISOString()
  const config = (await appConfig(deps, appId)) ?? {}
  let handed = 0
  // The owner was told of something in this turn, so the app isn't marked as working at the end of it.
  let told = false
  turn: for (const stream of deliverer.streams) {
    const place = cursorOf(cursor, stream)
    for (const event of await readStream(deps.db, stream, place, settledBefore)) {
      // Out of time: the rest wait for the next turn, which picks up from the place saved.
      if (budget.clock() >= budget.stopAt) break turn
      if (event.at < tooOld) {
        result.skipped += 1
      } else {
        try {
          if (await deliverer.deliver(event, { ...deps, appId, config, idempotencyKey: `${appId}/${event.key}` })) {
            result.delivered += 1
            handed += 1
          }
        } catch (error) {
          if (error instanceof GiveUp) {
            result.skipped += 1
            if (error.tellOwner) {
              if ((await getApp(deps, appId)).lastError !== error.message) console.error(`${appDef(appId).name} gave up on ${event.key}:`, error.message)
              await appFailed(deps, appId, error.message)
              told = true
            }
          } else {
            result.failed += 1
            const message = failureWords(appId, error)
            if ((await getApp(deps, appId)).lastError !== message) console.error(`${appDef(appId).name} couldn't deliver ${event.key}:`, error instanceof Error ? error.message : error)
            await appFailed(deps, appId, message)
            // Stay on this event, and send nothing after it, until it goes through.
            return
          }
        }
      }
      moveCursor(place, event)
      cursor = { ...cursor, updatedAt: now.toISOString() }
      if (!(await saveCursor(deps.db, appId, cursor))) return
    }
  }
  if (handed > 0 && !told) await appWorked(deps, appId)
}

// Only one turn at a time. On globalThis because Next may load this file once for each route that imports it, and the
// scheduler's next minute can come while the last turn is still going (it stops waiting for the answer after 55 seconds).
const RUNNING = Symbol.for("ascrivia.appOutboxRunning")
// A turn that has been "going" this long never finished (its process hung), so the next may start.
const STALE_AFTER_MS = 10 * 60_000
// A turn stops picking up new events after this long, which is well inside the scheduler's 55 seconds.
export const TURN_BUDGET_MS = 40_000

/**
 * One turn of the outbox: every registered app that is on is handed what's new. A turn that starts while another is still
 * going does nothing and says so (`busy`). `deliverers` replaces the registered ones, `budgetMs` the time the turn may
 * spend picking up events, and `clock` the time it's measured by (tests).
 */
export async function runOutbox(deps: AppsDeps, options: { deliverers?: Deliverer[]; budgetMs?: number; clock?: () => number } = {}): Promise<OutboxResult> {
  const result: OutboxResult = { delivered: 0, skipped: 0, failed: 0 }
  const clock = options.clock ?? Date.now
  const holder = globalThis as typeof globalThis & { [RUNNING]?: { since: number } }
  const going = holder[RUNNING]
  if (going && clock() - going.since < STALE_AFTER_MS) return { ...result, busy: 1 }
  const turn = { since: clock() }
  holder[RUNNING] = turn
  try {
    const apps = options.deliverers ?? deliverers()
    for (const [index, deliverer] of apps.entries()) {
      // Each app has an equal share of the time that's left, so one with a long backlog or a slow service can't use it all.
      const left = (options.budgetMs ?? TURN_BUDGET_MS) - (clock() - turn.since)
      if (left <= 0) break
      try {
        await runDeliverer(deps, deliverer, result, { clock, stopAt: clock() + left / (apps.length - index) })
      } catch (error) {
        // The database itself failing: this app is skipped for now, and the others still get their turn.
        console.error(`The outbox couldn't run ${deliverer.appId}:`, error instanceof Error ? error.message : error)
      }
    }
    return result
  } finally {
    if (holder[RUNNING] === turn) delete holder[RUNNING]
  }
}
