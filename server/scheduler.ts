// The server's own background work, in this process (Railway's cron jobs can't run more often than
// every five minutes, and a circle shouldn't need another service for this). Once a minute, just after
// it starts, every task whose schedule matches runs; one still running from last time is skipped.
//
// Each task calls the app's own route on this server, signed so nobody else can (lib/signing.ts):
// the work itself lives with the rest of the app.

import { APPS } from "../lib/apps/registry"
import { APP_TASK_PREFIX, CRON_HEADER, HOSTING_TASK, MAINTENANCE_TASK, OUTBOX_TASK, RAILWAY_TASK, signValue, SIGNING_LABELS } from "../lib/signing"
import { cronMatches } from "./cron"

export interface ScheduledTask {
  name: string
  // When it runs, as a five-field cron expression in UTC.
  cron: string
  run(): Promise<void>
}

export function startScheduler(tasks: ScheduledTask[]): () => void {
  const running = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const tick = () => {
    const now = new Date()
    for (const task of tasks) {
      if (!cronMatches(task.cron, now) || running.has(task.name)) continue
      running.add(task.name)
      task
        .run()
        .catch((error: unknown) => console.error(`Background task ${task.name} failed:`, error instanceof Error ? error.message : error))
        .finally(() => running.delete(task.name))
    }
  }

  const scheduleNext = () => {
    // Just after the next minute starts.
    const delay = 60_000 - (Date.now() % 60_000) + 250
    timer = setTimeout(() => {
      tick()
      scheduleNext()
    }, delay)
    timer.unref()
  }

  scheduleNext()
  return () => {
    if (timer) clearTimeout(timer)
  }
}

// One of the server's own tasks: a signed POST to a route of the app on this server. The signature says
// which task it is, so one made for another can't start it. With `stamped`, it also says which minute the
// call was made in ("<task>:<unix minute>"), and the route (lib/server/app-tasks.ts, tickTask) accepts only
// the minute it is and the two either side, so a signature that gets out stops working within minutes.
function signedTask(task: { name: string; cron: string; path: string; port: number; secret: string; timeoutMs: number; stamped?: boolean }): ScheduledTask {
  return {
    name: task.name,
    cron: task.cron,
    async run() {
      const signed = task.stamped ? `${task.name}:${Math.floor(Date.now() / 60_000)}` : task.name
      const response = await fetch(`http://127.0.0.1:${task.port}${task.path}`, {
        method: "POST",
        headers: { [CRON_HEADER]: await signValue(task.secret, SIGNING_LABELS.cron, signed) },
        signal: AbortSignal.timeout(task.timeoutMs),
      })
      const body = await response.text()
      if (!response.ok) throw new Error(`${response.status} ${body.slice(0, 300)}`)
      // Quiet unless something happened.
      try {
        const result = JSON.parse(body) as Record<string, unknown>
        if (Object.values(result).some((value) => typeof value === "number" && value > 0)) console.log(JSON.stringify({ task: task.name, ...result }))
      } catch {
        // Not JSON: nothing to report.
      }
    },
  }
}

// The five-minute housekeeping (app/api/maintenance/tick): letting go of what's been deleted for longer
// than it's kept.
export const maintenanceTask = (port: number, secret: string): ScheduledTask =>
  signedTask({ name: MAINTENANCE_TASK, cron: "*/5 * * * *", path: "/api/maintenance/tick", port, secret, timeoutMs: 4 * 60_000 })

// Twice a day, at 02:45 and 14:45 UTC: reads what Railway charges and brings the owner and co-owners any
// new warning (app/api/usage/tick). Only on Railway.
export const hostingTask = (port: number, secret: string): ScheduledTask =>
  signedTask({ name: HOSTING_TASK, cron: "45 2,14 * * *", path: "/api/usage/tick", port, secret, timeoutMs: 2 * 60_000 })

// Once a day: refreshes the Railway sign-in if it hasn't been used for a month, so it doesn't run out
// (app/api/usage/tick). Only on Railway.
export const railwayTask = (port: number, secret: string): ScheduledTask =>
  signedTask({ name: RAILWAY_TASK, cron: "40 5 * * *", path: "/api/usage/tick", port, secret, timeoutMs: 2 * 60_000 })

// Every minute: hands what's new in the circle (notifications and activity) to the apps that tell people
// about it (app/api/apps/tick). It lasts under a minute, so one that's still going when the next minute
// comes is skipped, not doubled. If the route is still going when this stops waiting for it, it goes on, and
// the next minute's call finds it busy and does nothing (lib/server/app-outbox.ts).
export const outboxTask = (port: number, secret: string): ScheduledTask =>
  signedTask({ name: OUTBOX_TASK, cron: "* * * * *", path: "/api/apps/tick", port, secret, timeoutMs: 55_000, stamped: true })

// An app's own schedule, from the registry (the nightly backup, the Sunday recap): at its time it runs the
// app's `run` if the app is on (app/api/apps/tick).
export const appTasks = (port: number, secret: string): ScheduledTask[] =>
  APPS.flatMap((app) =>
    app.schedule ? [signedTask({ name: `${APP_TASK_PREFIX}${app.id}`, cron: app.schedule.cron, path: "/api/apps/tick", port, secret, timeoutMs: 20 * 60_000, stamped: true })] : [],
  )
