// The "Stop these emails" link at the bottom of every email from the Email me and Sunday recap apps. It
// works with one click and without signing in, because the person reading it may be on a phone that isn't
// signed in, and because mail apps offer an unsubscribe button of their own (the List-Unsubscribe headers,
// RFC 8058) that sends the same request.
//
// The link carries a signed token for one person and one app, made with a key derived from the server's
// secret (lib/signing.ts). Nobody can make one for someone else, and it doesn't run out: an old email's
// link should still work. Stopping is the same as the person turning the app off for themselves in
// Settings → Apps, so it's safe to do twice, and they can turn it back on there.
//
// A GET only shows a page with a button, never stops anything: mail scanners open every link in an email,
// and one that stopped people's mail by opening the link would stop everyone's. The POST (the button, or
// the mail app's one-click) does it.
//
// No "server-only" here, so the tests can reach it.

import type { AppId } from "../apps/registry"
import { readSigned, SIGNING_LABELS, signValue } from "../signing"
import { savePersonalPrefs, type AppsDeps } from "./apps"

/** The apps whose emails carry a stop link, and the route each one's link goes to. */
export const STOPPABLE = ["email-notifications", "weekly-recap"] as const satisfies readonly AppId[]
export type StoppableApp = (typeof STOPPABLE)[number]

export const isStoppable = (id: string): id is StoppableApp => (STOPPABLE as readonly string[]).includes(id)

export const stopPath = (appId: StoppableApp) => `/api/apps/${appId}/stop`

/** The signed token for one writer's emails from one app. */
export const stopToken = (secret: string, appId: StoppableApp, userId: string): Promise<string> => signValue(secret, SIGNING_LABELS.stopEmails, `${appId}:${userId}`)

/** Whose emails a token is for, or null when it wasn't made by this server, or was made for another app. */
export async function readStopToken(secret: string, appId: StoppableApp, token: unknown): Promise<{ userId: string } | null> {
  const value = await readSigned(secret, SIGNING_LABELS.stopEmails, token)
  if (!value) return null
  const split = value.indexOf(":")
  if (split < 0 || value.slice(0, split) !== appId) return null
  const userId = value.slice(split + 1)
  return userId ? { userId } : null
}

/** The whole link, on the circle's own address. */
export async function stopLink(base: string, secret: string, appId: StoppableApp, userId: string): Promise<string> {
  return `${base.replace(/\/+$/, "")}${stopPath(appId)}?t=${encodeURIComponent(await stopToken(secret, appId, userId))}`
}

/** The List-Unsubscribe headers for an email with this link: mail apps show an Unsubscribe button and send the request themselves. */
export const unsubscribeHeaders = (link: string): Record<string, string> => ({
  "List-Unsubscribe": `<${link}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
})

/** Turns the app off for the person the token is for. Anything else about them is left as it was. */
export async function stopEmails(deps: AppsDeps, secret: string, appId: StoppableApp, token: unknown): Promise<{ ok: true } | { ok: false }> {
  const who = await readStopToken(secret, appId, token)
  if (!who) return { ok: false }
  await savePersonalPrefs(deps, appId, who.userId, { enabled: false })
  return { ok: true }
}

/* ---------- the page the link opens --------------------------------------------------------------- */

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const WHAT: Record<StoppableApp, { name: string; stopped: string }> = {
  "email-notifications": { name: "Email me", stopped: "You won’t get these emails any more." },
  "weekly-recap": { name: "the Sunday recap", stopped: "You won’t get the Sunday recap any more." },
}

/** A small page in the circle's colors: the question with its button, or the answer. Plain HTML, no scripts. */
export function stopPage(appId: StoppableApp, step: "ask" | "done" | "invalid", options: { circle: string; token?: string; settingsHref: string }): string {
  const what = WHAT[appId]
  const heading = step === "done" ? "Stopped" : step === "invalid" ? "This link doesn’t work" : `Stop emails from ${options.circle}?`
  const body =
    step === "done"
      ? `${what.stopped} If you change your mind, turn it back on in Settings under Apps.`
      : step === "invalid"
        ? "It may be cut short or from another circle. Open Ascrivia, then Settings, then Apps, and turn it off there."
        : `This stops ${escapeHtml(what.name)} for you only. Nobody else in the circle is affected.`
  const form =
    step === "ask"
      ? `<form method="post" action="${escapeHtml(stopPath(appId))}?t=${escapeHtml(encodeURIComponent(options.token ?? ""))}"><button type="submit">Stop these emails</button></form>`
      : `<p><a href="${escapeHtml(options.settingsHref)}">Open Settings</a></p>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(heading)}</title>
<style>
body{margin:0;background:#f4efe6;color:#241f1a;font:17px/1.55 Georgia,'Times New Roman',serif;padding:16px}
main{max-width:30rem;margin:12vh auto 0;background:#fffdf8;border:1px solid #e3d9c7;border-radius:16px;padding:28px 24px}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 12px}
p{margin:0 0 16px}
button{font:inherit;font-weight:600;min-height:48px;padding:0 22px;border:0;border-radius:12px;background:#b9482a;color:#fffdf8;cursor:pointer}
a{color:#b9482a}
</style></head>
<body><main><h1>${escapeHtml(heading)}</h1><p>${body}</p>${form}</main></body></html>`
}
