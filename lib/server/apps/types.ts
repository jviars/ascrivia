// What an app's server code looks like (lib/server/apps/<id>.ts). The framework (lib/server/apps-service.ts,
// the routes under app/api/apps and the outbox) does everything every app shares: turning it on and off,
// checking the registry's fields, sealing the owner's settings, the switch each writer has, status, the
// Test button, and handing it what happens in the circle. An app's file says only what is its own, and
// leaves out what it doesn't need. An app whose file is `{ ready: false }` can't be turned on yet.
//
// No "server-only" here, so the tests can reach it.

import type { FieldValues } from "../../apps/fields"
import type { AppId } from "../../apps/registry"
import type { AppsDeps } from "../apps"
import type { Deliver, OutboxStream } from "../app-outbox"

export interface AppContext extends AppsDeps {
  appId: AppId
  // The owner's settings, opened. Empty for an app with none.
  config: FieldValues
}

export interface PrepareInput {
  // The fields the registry declares, checked and merged with what's saved (a secret left blank is kept).
  values: FieldValues
  // Everything the form sent, unchecked: for an app whose settings are more than the registry's fields (Chat's list of chats).
  raw: Record<string, unknown>
  // What's saved now, or null.
  existing: FieldValues | null
  deps: AppsDeps
}

export interface ServerApp {
  // The app's code is in this version of Ascrivia. While it isn't, the owner can't turn it on and its page says setup isn't ready.
  ready: boolean
  // The last word on the owner's settings before they are saved: checks what the registry can't (is this address one
  // Ascrivia may send to? lib/server/outbound.ts) and returns what to keep. Throw an AppProblem with words for the
  // owner to refuse. Not called when nothing is saved.
  prepare?(input: PrepareInput): Promise<FieldValues> | FieldValues
  // Whether the app can be turned on with the settings it has: throw an AppProblem, with words for the owner, if not.
  beforeOn?(context: AppContext): Promise<void>
  // Extra things the app's page shows the owner, safe to send to a browser: no secrets.
  describe?(context: AppContext): Promise<Record<string, unknown>> | Record<string, unknown>
  // The Test button (the registry's `test`): returns what to tell the owner, or throws an AppProblem, or an OutboundError.
  test?(context: AppContext & { userId: string }): Promise<string>
  // The last word on a writer's own settings before they are saved, as `prepare` is for the owner's.
  preparePersonal?(input: { values: FieldValues; raw: Record<string, unknown>; deps: AppsDeps; userId: string }): Promise<FieldValues> | FieldValues
  // The app was just turned off by the owner, for every writer: forget what was only kept for it (a feed's private
  // addresses, which must not come back to life when it is turned on again). Runs on every turn-off, so it must be safe to repeat.
  afterOff?(context: AppContext): Promise<void>
  // A writer just turned the app off for themselves: the same for what was only kept for them. Safe to repeat.
  afterOffPersonal?(context: AppContext & { userId: string }): Promise<void>
  // Extra things a writer's own page shows them (the devices they turned notifications on for, their private feed address).
  describePersonal?(context: AppContext & { userId: string; values: FieldValues }): Promise<Record<string, unknown>> | Record<string, unknown>
  // Plugs into the outbox (lib/server/app-outbox.ts): called for each notification, and each activity event if `streams`
  // says so, written while the app is on. Resolve true when it sent something (nothing when the event wasn't for the app).
  // Throw an AppProblem when it can't send, GiveUp when it never can, GiveUp with words for the owner when they can fix why.
  deliver?: Deliver
  streams?: OutboxStream[]
  // Work on a schedule while the app is on, at the registry's `schedule.cron`. What it returns is counted in the log
  // when a number is more than zero, and only a run with a number like that marks the app as working again (a run that
  // sent nothing leaves "needs attention" as it was); throw an AppProblem, with words for the owner, when it can't do its work.
  run?(context: AppContext): Promise<Record<string, unknown> | void>
}
