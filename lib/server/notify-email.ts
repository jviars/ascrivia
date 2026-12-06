// What the Email me and Sunday recap apps share: how their emails are worded and laid out, and how they
// are sent.
//
// An email here is plain and warm, with the circle's name on it, as HTML and as text. It never holds
// anyone's writing: only a notification's one line ("Ben shared “The Long Road” with you"), titles, names
// and counts, and a link back to the circle. Every one ends with a link that stops them, and the mail
// headers that let a mail app offer its own Unsubscribe button (lib/server/email-stop.ts).
//
// Sending goes to Resend's HTTP API like the rest of the circle's email (lib/server/mailer.ts), with an
// idempotency key so that an email the server tried twice (it stopped between the send and writing it down)
// is sent once, and spaced out: Resend allows two requests a second, and a morning digest goes to everyone
// whose morning it is at once.
//
// No "server-only" here, so the tests can reach it.

import { GiveUp } from "./app-outbox"
import { AppProblem, type AppsDeps } from "./apps"
import { resolveMailer } from "./email-settings"
import { fromHeader, resendProblem, type MailerConfig, type SendResult } from "./mailer"

/* ---------- where the links go -------------------------------------------------------------------- */

/** The circle's address for the links in an email, without a trailing slash: APP_URL, else Railway's own address; empty when neither is set. */
export function circleBase(env: Record<string, string | undefined>): string {
  const app = env.APP_URL?.trim()
  if (app) return app.replace(/\/+$/, "")
  const railway = env.RAILWAY_PUBLIC_DOMAIN?.trim()
  return railway ? `https://${railway}` : ""
}

/** A path on the circle's site as a whole address. */
export const absolute = (base: string, path: string): string => (/^https?:\/\//i.test(path) ? path : `${base.replace(/\/+$/, "")}${path.startsWith("/") ? "" : "/"}${path}`)

/* ---------- the words and layout of an email ------------------------------------------------------ */

export interface EmailItem {
  // One line: "Ben shared “The Long Road” with you".
  text: string
  // Where it leads, as a whole address.
  href?: string
}

export interface EmailSection {
  title?: string
  items: EmailItem[]
}

export interface EmailContent {
  circle: string
  // "Hi Mara,"
  greeting: string
  intro?: string
  sections: EmailSection[]
  // Last, in a sentence: why they get this.
  reason: string
  // Both whole addresses.
  stopHref: string
  stopLabel: string
  settingsHref: string
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// Lamplight, as an email can have it: linen, bookcloth green and terracotta, in the fonts every mail app has.
const INK = "#241f1a"
const MUTED = "#6b5f52"
const LINEN = "#f4efe6"
const PAPER = "#fffdf8"
const EDGE = "#e3d9c7"
const BOOKCLOTH = "#1f3b35"
const TERRACOTTA = "#b9482a"

/** The email as text and as HTML. */
export function renderEmail(content: EmailContent): { text: string; html: string } {
  const lines: string[] = [content.greeting, ""]
  if (content.intro) lines.push(content.intro, "")
  for (const section of content.sections) {
    if (section.title) lines.push(section.title.toUpperCase())
    for (const item of section.items) lines.push(item.href ? `- ${item.text}\n  ${item.href}` : `- ${item.text}`)
    lines.push("")
  }
  lines.push("--", content.reason, `${content.stopLabel}: ${content.stopHref}`, `Or change what you get in Settings: ${content.settingsHref}`)
  const text = lines.join("\n")

  const sections = content.sections
    .map((section) => {
      const items = section.items
        .map((item) => {
          const label = escapeHtml(item.text)
          return `<li style="margin:0 0 10px 0;">${item.href ? `<a href="${escapeHtml(item.href)}" style="color:${TERRACOTTA};text-decoration:underline;">${label}</a>` : label}</li>`
        })
        .join("")
      const title = section.title ? `<h2 style="margin:22px 0 8px 0;font:600 13px/1.3 Helvetica,Arial,sans-serif;letter-spacing:0.06em;text-transform:uppercase;color:${MUTED};">${escapeHtml(section.title)}</h2>` : ""
      return `${title}<ul style="margin:0;padding:0 0 0 20px;font-size:17px;line-height:1.5;">${items}</ul>`
    })
    .join("")
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(content.circle)}</title></head>
<body style="margin:0;padding:0;background:${LINEN};">
<div style="padding:24px 12px;">
<div style="max-width:560px;margin:0 auto;">
<div style="background:${BOOKCLOTH};color:#fffdf8;padding:14px 22px;border-radius:14px 14px 0 0;font:600 18px/1.3 Georgia,'Times New Roman',serif;">${escapeHtml(content.circle)}</div>
<div style="background:${PAPER};border:1px solid ${EDGE};border-top:0;border-radius:0 0 14px 14px;padding:24px 22px;color:${INK};font:17px/1.55 Georgia,'Times New Roman',serif;">
<p style="margin:0 0 14px 0;">${escapeHtml(content.greeting)}</p>
${content.intro ? `<p style="margin:0 0 6px 0;">${escapeHtml(content.intro)}</p>` : ""}
${sections}
</div>
<p style="margin:16px 4px 0 4px;color:${MUTED};font:13px/1.5 Helvetica,Arial,sans-serif;">${escapeHtml(content.reason)}<br><a href="${escapeHtml(content.stopHref)}" style="color:${MUTED};text-decoration:underline;">${escapeHtml(content.stopLabel)}</a> · <a href="${escapeHtml(content.settingsHref)}" style="color:${MUTED};text-decoration:underline;">Change what you get</a></p>
</div></div></body></html>`
  return { text, html }
}

/** "Hi Mara," from a display name, or just "Hi," when there isn't one. */
export const greetingFor = (displayName: string | undefined): string => {
  const first = (displayName ?? "").trim().split(/\s+/)[0]
  return first ? `Hi ${first},` : "Hi,"
}

/* ---------- sending ------------------------------------------------------------------------------- */

export interface OutgoingMail {
  to: string
  subject: string
  text: string
  html: string
  // Shown as the sender's name in place of the one in the from address: the circle's name.
  fromName: string
  headers?: Record<string, string>
}

/** Sends one email. Never throws: a failure comes back as { sent: false, reason } in words the owner can act on. */
export type MailSender = (mail: OutgoingMail, options: { config: MailerConfig; idempotencyKey?: string }) => Promise<SendResult>

const TIMEOUT_MS = 15_000
// Resend allows two requests a second; stay a little under.
const SPACING_MS = 560

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Resend's own sender, with `fetch` and the waiting given by the caller so a test can stand in for the internet. */
export function resendSender(options: { fetch?: typeof fetch; pause?: (ms: number) => Promise<void> } = {}): MailSender {
  const fetcher = options.fetch ?? fetch
  const pause = options.pause ?? wait
  const attempt = async (mail: OutgoingMail, config: MailerConfig, idempotencyKey: string | undefined): Promise<SendResult> => {
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey.slice(0, 250) } : {}) },
      body: JSON.stringify({
        from: fromHeader(config.from, mail.fromName),
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        ...(mail.headers ? { headers: mail.headers } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null)
    if (!response) return { sent: false, reason: "Couldn't reach Resend. Ascrivia will try again in a minute." }
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { message?: string }
      return { sent: false, status: response.status, reason: resendProblem(response.status, detail.message ?? "") }
    }
    const body = (await response.json().catch(() => ({}))) as { id?: string }
    return { sent: true, id: body.id }
  }
  return async (mail, { config, idempotencyKey }) => {
    const first = await attempt(mail, config, idempotencyKey)
    // Too many at once, not out of emails for the day: a moment's wait is all it needs.
    if (first.status === 429 && !/limit/i.test(first.reason ?? "")) {
      await pause(1100)
      return attempt(mail, config, idempotencyKey)
    }
    return first
  }
}

/** The same sender, never sooner than SPACING_MS after the last email it sent. For the real thing; tests use `resendSender` or their own. */
export function pacedSender(sender: MailSender, options: { gapMs?: number; now?: () => number; pause?: (ms: number) => Promise<void> } = {}): MailSender {
  const gap = options.gapMs ?? SPACING_MS
  const now = options.now ?? Date.now
  const pause = options.pause ?? wait
  // Emails queue behind each other, so two sends started together still leave a gap apart.
  let tail: Promise<unknown> = Promise.resolve()
  let last = 0
  return (mail, sendOptions) => {
    const turn = tail.then(async () => {
      const early = last + gap - now()
      if (early > 0) await pause(early)
      try {
        return await sender(mail, sendOptions)
      } finally {
        last = now()
      }
    })
    tail = turn.catch(() => undefined)
    return turn
  }
}

// The one sender the apps use on a real server. Next compiles each route into a bundle of its own, so
// the queue the spacing needs is kept where every bundle finds it.
const SENDER = Symbol.for("ascrivia.notify-mail-sender")

export function defaultSender(): MailSender {
  const holder = globalThis as typeof globalThis & { [SENDER]?: MailSender }
  return (holder[SENDER] ??= pacedSender(resendSender()))
}

/* ---------- sending to one writer ----------------------------------------------------------------- */

// A refusal for this one email that trying again won't change (a mistyped address): skipped, so it doesn't hold up everyone else's.
const CAN_NEVER_SEND = (status: number | undefined) => status !== undefined && status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status)

/** Sends one email through the circle's Resend settings. Throws an AppProblem for the owner when the circle can't send; GiveUp for an address that never will. */
export async function sendTo(context: AppsDeps, userId: string, mail: Omit<OutgoingMail, "to">, idempotencyKey: string, sender: MailSender): Promise<void> {
  const setup = await resolveMailer({ db: context.db, keyHex: context.emailKeyHex, env: context.env })
  if (!setup) throw new AppProblem("Email (Resend) isn’t connected any more, so nothing can be emailed. Connect it again in Apps.")
  const to = await context.emailOf?.(userId)
  if (!to) throw new GiveUp("This writer has no email address.")
  const result = await sender({ ...mail, to }, { config: setup.config, idempotencyKey })
  if (result.sent) return
  if (CAN_NEVER_SEND(result.status)) throw new GiveUp(result.reason)
  throw new AppProblem(result.reason ?? "The email wasn’t sent.")
}

/** Where a writer's digest or recap for the day has been sent (a record in accountSecrets), so a second run in the same morning sends nothing. */
export const sentId = (appId: string, userId: string) => `sent:${appId}:${userId}`
