// What the apps routes tell a browser (app/api/apps), shared by the server that builds it and the pages that
// draw it. Nothing secret is in any of it: a secret is only ever "saved, ending 1a2b" (lib/apps/fields.ts).
//
// No "server-only", so the tests and the browser can reach it.

import type { SiteRole } from "../community/types"
import type { FieldValue, FieldValues, FieldView } from "./fields"
import type { AppId } from "./registry"

export type AppStatus = "ok" | "error" | "off"

export interface AppState {
  id: AppId
  // On for the circle: the owner turned it on and what it needs is on too. A personal app that's "on" is
  // available; each writer still turns it on for themselves.
  on: boolean
  status: AppStatus
  // This version of Ascrivia has the app's code. When it doesn't, its page says setup isn't ready here.
  available: boolean
  // Where the email app's settings come from: saved in the app, or set on the server (RESEND_API_KEY).
  source: "app" | "environment" | null
  // The apps it needs that aren't on right now.
  missing: AppId[]
  // A saved setting that this server can't open any more (JWT_SECRET was replaced): the owner enters it again.
  unreadable: boolean
  // This person's own switch for a personal app; null for apps that have none.
  mine: { on: boolean } | null
  // The rest is for the owner only.
  lastError: string | null
  lastRunAt: string | null
  updatedAt: string | null
  // The owner's saved settings, with secrets as "saved, ending 1a2b".
  config: Record<string, FieldView> | null
  // Whatever else the app wants its page to show the owner, safe to send (see ServerApp.describe).
  extra: Record<string, unknown> | null
}

export interface AppsReply {
  // The viewer's place in the circle: only "owner" changes anything here.
  role: SiteRole | null
  apps: AppState[]
}

/** A writer's own settings for one app. */
export interface MyAppState {
  on: boolean
  // The app is available to this writer (on for the circle, and what it needs is on).
  available: boolean
  values: FieldValues
  extra: Record<string, unknown> | null
}

/** One line of "Apps this circle uses" on /about and in Settings → About. */
export interface AppInUse {
  id: AppId
  name: string
  sends: string
  // Each writer turns it on for themselves, so it sends nothing for anyone who hasn't.
  personal: boolean
}

export type { FieldValue }
