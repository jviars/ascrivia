// Every app's server code, in one map. Adding the code for an app means filling in its own file here and
// nothing else: this map already has all of them, and any that has a `deliver` is plugged into the outbox.
//
// No "server-only" here, so the tests can reach it.

import type { AppId } from "../../apps/registry"
import { registerDeliverer } from "../app-outbox"
import backups from "./backups"
import calendar from "./calendar"
import dictionary from "./dictionary"
import email from "./email"
import emailNotifications from "./email-notifications"
import kindle from "./kindle"
import languagetool from "./languagetool"
import push from "./push"
import rss from "./rss"
import type { ServerApp } from "./types"
import webhook from "./webhook"
import weeklyRecap from "./weekly-recap"

const SERVER_APPS: Record<AppId, ServerApp> = {
  email,
  "email-notifications": emailNotifications,
  "weekly-recap": weeklyRecap,
  push,
  webhook,
  calendar,
  rss,
  backups,
  kindle,
  dictionary,
  languagetool,
}

export const serverApp = (id: AppId): ServerApp => SERVER_APPS[id]

for (const [id, app] of Object.entries(SERVER_APPS)) {
  if (app.deliver) registerDeliverer(id as AppId, app.deliver, { streams: app.streams })
}
