// An app's scheduled work (the registry's `schedule`): the scheduler calls app/api/apps/tick at the app's time,
// and this runs the app's `run` if the app is on. Doing its work marks the app as working; failing marks it as
// needing attention, with words for the owner, and tells the owner at most once a day (lib/server/apps.ts).
// A run that did nothing (no email was due, a backup was already going) leaves the app's status as it was, so
// "needs attention" isn't cleared by a run that sent nothing.
//
// A run never starts beside the same app's run that is still going (the scheduler gives up waiting after 20
// minutes, but the run goes on).
//
// The scheduler signs each call with the task and the minute it was made in, and the route accepts only the
// minute it is and the two either side, so a signature that gets out is good for a few minutes, not for ever.
//
// No "server-only" here, so the tests can reach it.

import { appDef, type AppId } from "../apps/registry"
import { appConfig, appFailed, appWorked, isAppOn } from "./apps"
import { words, type AppsServiceDeps } from "./apps-service"

/** How many minutes either side of now a signed call is still accepted. */
export const TICK_WINDOW_MINUTES = 2

const minuteOf = (at: number) => Math.floor(at / 60_000)

/**
 * The task a scheduler call is for, from what it signed ("<task>:<unix minute>", server/scheduler.ts), or null when it
 * was not signed, or was signed for a minute too far from `now`. The signature itself is checked by the caller (readSigned).
 */
export function tickTask(signed: string | null, now: number): string | null {
  if (!signed) return null
  const cut = signed.lastIndexOf(":")
  const stamp = signed.slice(cut + 1)
  if (cut <= 0 || !/^\d{1,10}$/.test(stamp)) return null
  return Math.abs(Number(stamp) - minuteOf(now)) <= TICK_WINDOW_MINUTES ? signed.slice(0, cut) : null
}

// Whether a run did its work: it says so with a number above zero (a count of what it sent or backed up), as the
// scheduler's log does. `{ sent: 0 }` and `{ skipped: "already running" }` did nothing.
export const didWork = (result: Record<string, unknown>): boolean => Object.values(result).some((value) => typeof value === "number" && value > 0)

// The runs going now, and since when. On globalThis because Next may load this file once for each route that imports it.
const RUNNING = Symbol.for("ascrivia.appTasksRunning")
// A run that has been "going" this long never finished (its process hung).
const STALE_AFTER_MS = 3 * 60 * 60_000

export async function runAppTask(deps: AppsServiceDeps, id: AppId): Promise<Record<string, unknown>> {
  const hook = deps.hook(id)
  if (!hook.run) return { skipped: "nothing to run" }
  if (!(await isAppOn(deps, id))) return { skipped: "not on" }
  const holder = globalThis as typeof globalThis & { [RUNNING]?: Map<AppId, { since: number }> }
  const going = (holder[RUNNING] ??= new Map())
  const other = going.get(id)
  if (other && Date.now() - other.since < STALE_AFTER_MS) return { skipped: "already running" }
  const mine = { since: Date.now() }
  going.set(id, mine)
  try {
    const result = (await hook.run({ ...deps, appId: id, config: (await appConfig(deps, id)) ?? {} })) ?? {}
    if (didWork(result)) await appWorked(deps, id)
    return result
  } catch (error) {
    await appFailed(deps, id, words(error, `${appDef(id).name} couldn’t do its work just now. It will try again next time.`))
    return { failed: 1 }
  } finally {
    if (going.get(id) === mine) going.delete(id)
  }
}
