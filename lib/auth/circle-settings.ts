// The browser's side of the owner's settings that live on the server's own routes rather than in the
// circle's records: email (a key the browser can never read back), emailing an invite, the web address,
// what the circle costs (Usage, with the Railway connection), and the apps. Errors come back as AuthError
// with the server's words.

import type { AppId } from "../apps/registry"
import type { AppInUse, AppsReply, AppState, MyAppState } from "../apps/views"
import type { FileStorageView, UsageReport } from "../usage"
import { send } from "./circle-access"

// What the Email app's page shows. The key itself is never sent; keyEnding is its last four characters.
export interface EmailState {
  connected: boolean
  source: "app" | "environment" | null
  from: string | null
  keyEnding: string | null
  unreadable: boolean
  serverHasEmail: boolean
}

export const getEmailState = () => send<EmailState & { ok: true }>("/api/email", { method: "GET", signedIn: true })

/** Sends a test email to the signed-in person. With a key and address, checks those (before they're saved); without, the ones in use. */
export const sendTestEmail = (typed?: { apiKey: string; from: string }) =>
  send<{ to: string }>("/api/email/test", { method: "POST", body: typed ?? {}, signedIn: true })

export const saveEmail = (input: { apiKey: string; from: string }) => send<EmailState & { ok: true }>("/api/email", { method: "PUT", body: input, signedIn: true })

export const disconnectEmail = () => send<EmailState & { ok: true }>("/api/email", { method: "DELETE", signedIn: true })

/** Emails one of the circle's invite links to a friend. */
export const emailInviteLink = (code: string, to: string) => send<Record<string, never>>("/api/email/invite", { method: "POST", body: { code, to }, signedIn: true })

// Where the circle lives, for Settings → Web address (the owner only).
export interface AddressState {
  platform: "railway" | "compose" | "server"
  // What the server writes into the links it sends: APP_URL, else Railway's own address.
  configured: string | null
  // Railway's page for the app service's settings (Networking is there); null off Railway.
  railway: { settingsUrl: string } | null
}

export const getAddressState = () => send<AddressState & { ok: true }>("/api/address", { method: "GET", signedIn: true })

/** Settings → Usage: what the circle costs and the room it takes, for anyone in it. `fresh` asks Railway again rather than use a read from the last few minutes. */
export const getUsage = (fresh = false) => send<{ ok: true; report: UsageReport }>(`/api/usage${fresh ? "?fresh=1" : ""}`, { method: "GET", signedIn: true })

/** Settings → Usage → Storage (the owner): make the circle's bucket now rather than at the next housekeeping. */
export const makeFileBucket = () => send<{ files: FileStorageView }>("/api/files", { method: "POST", signedIn: true })

/** Connect Railway, step 1 (the owner): the address of Railway's consent page, for the browser to go to. */
export const startRailwayConnection = () => send<{ authorizationUrl: string }>("/api/railway/connect", { method: "POST", signedIn: true })

/** Connect Railway with a project token instead (the owner), for when logging in with Railway won't do. */
export const saveRailwayToken = (token: string) => send<Record<string, never>>("/api/railway/token", { method: "POST", body: { token }, signedIn: true })

/** Take Railway access back (the owner): forgets it here and removes the circle's sign-in client at Railway. */
export const removeRailwayAccess = () => send<Record<string, never>>("/api/railway", { method: "DELETE", signedIn: true })

/** Settings → Apps: every app, as this person may see it (the owner also gets the settings, with secrets as "saved, ending 1a2b"). */
export const getApps = () => send<AppsReply & { ok: true }>("/api/apps", { method: "GET", signedIn: true })

/** The owner turns an app on or off, or saves its settings. Answers with the app as the owner sees it. */
export const saveApp = (id: AppId, change: { enabled?: boolean; config?: Record<string, unknown> }) =>
  send<{ app: AppState }>(`/api/apps/${id}`, { method: "PUT", body: change, signedIn: true })

/** The owner's Test button for an app. Answers with what to tell them. */
export const testApp = (id: AppId) => send<{ message: string }>(`/api/apps/${id}/test`, { method: "POST", body: {}, signedIn: true })

/** This writer's own switch and settings for a personal app. */
export const getMyApp = (id: AppId) => send<{ me: MyAppState }>(`/api/apps/${id}/me`, { method: "GET", signedIn: true })

export const saveMyApp = (id: AppId, change: { enabled?: boolean; values?: Record<string, unknown> }) =>
  send<{ me: MyAppState }>(`/api/apps/${id}/me`, { method: "PUT", body: change, signedIn: true })

/** The apps that are on and what each sends: for /about, which anyone with the circle's address can open. */
export const getAppsInUse = () => send<{ apps: AppInUse[] }>("/api/apps/in-use", { method: "GET" })
