// Email, for circles that have it. It's optional and off until the owner connects it: everything that
// would email (problem reports, new chapters) still works without, and nothing pretends to send.
//
// Mail goes out through Resend's HTTP API only. Railway's trial, Free and Hobby plans block mail servers
// (SMTP), so a mailbox's own server isn't an option there; Resend works on every plan.
//
// The key and from address are the ones the owner saved in Settings → Apps → Email (encrypted in the database,
// lib/server/email-settings.ts), else the server's RESEND_API_KEY and EMAIL_FROM.
//
// No "server-only" here, so the tests can reach it.

import { createPostgresDb } from "../cloud/postgres-db"
import { isPersonalMailDomain, resolveMailer, type MailerSetup } from "./email-settings"
import { sharedSql } from "./postgres"
import { deriveSecret } from "./stack"

export interface MailerConfig {
  // A Resend API key (it starts with re_).
  apiKey: string
  // Who the mail is from: an address on a domain verified in Resend, with or without a name
  // ("Our circle <circle@example.com>").
  from: string
}

// A file sent along with a message (a book to a Kindle). Resend takes it as base64 inside the request.
export interface MailAttachment {
  filename: string
  content: Uint8Array
  // Left out, Resend works it out from the file name.
  contentType?: string
}

export interface MailMessage {
  to: string | string[]
  subject: string
  text: string
  html?: string
  replyTo?: string | null
  headers?: Record<string, string>
  attachments?: MailAttachment[]
  // Shown as the sender's name in place of the one in the from address.
  fromName?: string
}

export interface SendResult {
  sent: boolean
  id?: string
  // Why it wasn't sent, in words the owner can act on.
  reason?: string
  // Resend's HTTP status when it turned the email down: 401/403 is the key, 429 a limit.
  status?: number
}

const TIMEOUT_MS = 15_000
const ATTACHMENT_TIMEOUT_MS = 60_000

/**
 * Which email settings the circle sends with right now, and where they came from. The database is read
 * each time rather than remembered: every route is bundled apart, so a saved or removed key must take
 * effect in all of them at once.
 */
export async function mailerSetup(): Promise<MailerSetup | null> {
  const hasDatabase = Boolean(process.env.DATABASE_URL?.trim())
  return resolveMailer({
    db: hasDatabase ? createPostgresDb(sharedSql()) : null,
    keyHex: deriveSecret("email-config"),
    env: process.env,
  })
}

/** The key and from address the circle sends with, or null when it has no email. */
export async function mailerConfig(): Promise<MailerConfig | null> {
  return (await mailerSetup())?.config ?? null
}

export const mailerConfigured = async (): Promise<boolean> => Boolean(await mailerConfig())

/**
 * Whether this circle can send email right now: what decides if "Forgot your password?" emails a link
 * or sends people to the owner, and if an invite can be emailed. The one place to ask.
 */
export const emailAvailable = async (): Promise<boolean> => mailerConfigured()

// A display name that can't break out of the From header.
const cleanName = (name: string) => name.replace(/["<>\r\n\\]/g, "").replace(/\s+/g, " ").trim()

// The address inside a From value ("Name <a@b.c>" or "a@b.c").
const addressIn = (from: string) => from.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? from.trim()

/** The From header for a message: the configured address, under the message's own name if it has one. */
export function fromHeader(from: string, name?: string): string {
  const shown = name ? cleanName(name) : ""
  return shown ? `"${shown}" <${addressIn(from)}>` : from
}

// Resend takes up to 40 MB in a message, counted after base64 makes each file a third bigger. This is
// the most the files themselves may add up to.
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

/** What goes to Resend for a message: its request body. */
export function resendPayload(message: MailMessage, settings: MailerConfig) {
  return {
    from: fromHeader(settings.from, message.fromName),
    to: Array.isArray(message.to) ? message.to : [message.to],
    subject: message.subject,
    text: message.text,
    ...(message.html ? { html: message.html } : {}),
    ...(message.replyTo ? { reply_to: message.replyTo } : {}),
    ...(message.headers ? { headers: message.headers } : {}),
    ...(message.attachments?.length
      ? {
          attachments: message.attachments.map((file) => ({
            filename: file.filename,
            content: Buffer.from(file.content).toString("base64"),
            ...(file.contentType ? { content_type: file.contentType } : {}),
          })),
        }
      : {}),
  }
}

/** Sends one message. Never throws: a failure comes back as { sent: false, reason }. */
export async function sendMail(message: MailMessage, config?: MailerConfig | null): Promise<SendResult> {
  const settings = config === undefined ? await mailerConfig() : config
  if (!settings) return { sent: false, reason: "Email isn't set up for this circle yet." }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(resendPayload(message, settings)),
    // A book takes longer to send than a line of text.
    signal: AbortSignal.timeout(message.attachments?.length ? ATTACHMENT_TIMEOUT_MS : TIMEOUT_MS),
  }).catch(() => null)
  if (!response) return { sent: false, reason: "Couldn't reach Resend. Try again." }
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))) as { message?: string }
    return { sent: false, status: response.status, reason: resendProblem(response.status, detail.message ?? "") }
  }
  const body = (await response.json().catch(() => ({}))) as { id?: string }
  return { sent: true, id: body.id }
}

/**
 * Resend's refusals in words the person setting up email can act on (from Crewtavo's). Anything not
 * listed keeps Resend's own message.
 */
export function resendProblem(status: number, message: string): string {
  const keyDomain = message.match(/not authorized to send emails from ([a-z0-9.-]+[a-z0-9])/i)?.[1]
  if (keyDomain) {
    return `This Resend API key can only send from a different domain, not ${keyDomain}. In Resend, create a new API key with Sending access for all domains (or for ${keyDomain}) and use it instead, or send from an address on the domain the key is for.`
  }
  const unverified = message.match(/the\s+`?([a-z0-9.-]+[a-z0-9])`?\s+domain is not verified/i)?.[1]
  if (unverified && isPersonalMailDomain(unverified)) {
    return `Resend can't send from a ${unverified} address. Send from an address on your own domain (the one you added in Resend), like circle@yourdomain.com.`
  }
  if (unverified) {
    return `${unverified} isn't verified in Resend yet. In Resend, open Domains, check every DNS record for it is added, and wait until it shows Verified (usually within 15 minutes). Or send from an address on a domain that's already verified.`
  }
  if (/only send testing emails to your own email/i.test(message)) {
    return "This Resend account has no verified domain yet, so it only sends tests to its owner. Add your domain under Domains in Resend, wait until it shows Verified, and send from an address on it."
  }
  if (/suspended/i.test(message)) return "Resend has suspended this API key. Check the Resend account, or ask Resend's support why."
  if (status === 401 || /api key is (invalid|not active)|missing api key/i.test(message)) {
    return "Resend didn't accept this API key. It may have been deleted, or only part of it was copied. Create a new one under API keys in Resend and paste the whole key (it starts with re_)."
  }
  if (/daily .*quota/i.test(message)) {
    return "This Resend account has reached its daily sending limit (100 emails on the free plan). Sending starts again after midnight UTC, or upgrade the Resend plan to send more."
  }
  if (/monthly .*quota/i.test(message)) {
    return "This Resend account has reached its monthly sending limit (3,000 emails on the free plan). Upgrade the Resend plan to keep sending this month."
  }
  if (status === 429) return "Resend got too many emails at once. Try again in a minute."
  if (status >= 500) return "Resend is having trouble right now. Try again in a few minutes."
  return `Resend refused it (${status}${message ? `: ${message}` : ""}).`
}
