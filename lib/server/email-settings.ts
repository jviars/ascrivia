// The circle's email settings: a Resend API key and a from address that the owner pastes into the Email
// app in Settings → Apps, kept encrypted in the database (accountSecrets, AES-256-GCM under a key from JWT_SECRET) and
// never sent back to a browser. The server's own RESEND_API_KEY and EMAIL_FROM still work, as the
// fallback: what's saved in the app is read first, so connecting email in Settings needs no change on
// Railway, and disconnecting returns to whatever the server was set up with, if anything.
//
// The sending itself is lib/server/mailer.ts. No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { openJson, sealJson } from "./crypto"
import type { MailerConfig } from "./mailer"

export const EMAIL_CONFIG_ID = "email-config"

// Tied into the seal, so the saved key can only be opened as the email key.
const SEAL_CONTEXT = "ascrivia:email-config:v1"

export interface EmailConfigRecord extends CloudRecord {
  // The key and from address, sealed (lib/server/crypto.ts).
  sealed: string
  updatedAt: string
  updatedBy: string | null
}

// Free mailbox providers: Resend can only send from a domain its account has verified, and nobody can
// verify these.
const PERSONAL_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "zoho.com", "yandex.com",
])
export const isPersonalMailDomain = (domain: string) => PERSONAL_MAIL.has(domain.trim().toLowerCase())

// "Our circle <circle@example.com>" or "circle@example.com", as name and address. Null for anything
// else, including anything with a line break in it (it would end up in a mail header).
export function parseFromAddress(value: string): { name: string | null; address: string } | null {
  const text = value.trim()
  if (!text || text.length > 200 || /[\r\n\0]/.test(text)) return null
  const named = text.match(/^(.*?)\s*<([^<>\s]+)>$/)
  const address = (named ? named[2] : text).toLowerCase()
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(address)) return null
  return { name: named?.[1]?.replace(/^"|"$/g, "").trim() || null, address }
}

export const emailDomain = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase()

export type EmailCheck = { ok: true; config: MailerConfig } | { ok: false; message: string }

/** What was typed into the Email settings, checked for the slips people make before Resend is asked. */
export function checkEmailInput(input: unknown): EmailCheck {
  const raw = (input ?? {}) as Record<string, unknown>
  const apiKey = typeof raw.apiKey === "string" ? raw.apiKey.trim() : ""
  const from = typeof raw.from === "string" ? raw.from.trim() : ""
  if (!apiKey) return { ok: false, message: "Paste your Resend API key." }
  if (!apiKey.startsWith("re_") || apiKey.length < 12 || apiKey.length > 200 || /\s/.test(apiKey)) {
    return { ok: false, message: "Resend API keys start with re_. Copy the key itself (Resend shows it once, right after you make it), not its name." }
  }
  if (!from) return { ok: false, message: "Enter the address the circle's email should come from." }
  const parsed = parseFromAddress(from)
  if (!parsed) return { ok: false, message: "That doesn't look like an email address. Use one like circle@yourdomain.com." }
  const domain = emailDomain(parsed.address)
  if (isPersonalMailDomain(domain)) {
    return { ok: false, message: `Resend can't send from a ${domain} address. Use one on the domain you added in Resend, like circle@yourdomain.com.` }
  }
  return { ok: true, config: { apiKey, from } }
}

/** The last four characters of a key, enough to tell which one is saved without showing it. */
export const keyEnding = (apiKey: string) => apiKey.slice(-4)

/** Saves the circle's email settings, sealed. Replaces any earlier ones. */
export async function saveEmailConfig(db: CloudDb, keyHex: string, config: MailerConfig, userId: string | null, at = new Date().toISOString()): Promise<void> {
  await db.put("accountSecrets", {
    id: EMAIL_CONFIG_ID,
    sealed: sealJson(keyHex, { apiKey: config.apiKey, from: config.from }, SEAL_CONTEXT),
    updatedAt: at,
    updatedBy: userId,
  } satisfies EmailConfigRecord)
}

export type StoredEmail = { kind: "none" } | { kind: "unreadable" } | { kind: "saved"; config: MailerConfig }

/** What's saved in the app. "unreadable" when something is saved but this server can't open it (JWT_SECRET was replaced). */
export async function loadEmailConfig(db: CloudDb, keyHex: string): Promise<StoredEmail> {
  const record = await db.get<EmailConfigRecord>("accountSecrets", EMAIL_CONFIG_ID)
  if (!record) return { kind: "none" }
  try {
    const opened = openJson<Partial<MailerConfig>>(keyHex, record.sealed, SEAL_CONTEXT)
    if (typeof opened.apiKey !== "string" || typeof opened.from !== "string" || !opened.apiKey || !opened.from) return { kind: "unreadable" }
    return { kind: "saved", config: { apiKey: opened.apiKey, from: opened.from } }
  } catch {
    return { kind: "unreadable" }
  }
}

/** Disconnects: forgets what Settings → Apps → Email saved. The server's own settings, if it has any, take over again. */
export const clearEmailConfig = (db: CloudDb) => db.delete("accountSecrets", EMAIL_CONFIG_ID)

const blank = (value: string | undefined) => !value || !value.trim()

/** The server's own settings: RESEND_API_KEY and EMAIL_FROM. */
export function environmentConfig(env: Record<string, string | undefined>): MailerConfig | null {
  if (blank(env.RESEND_API_KEY) || blank(env.EMAIL_FROM)) return null
  return { apiKey: env.RESEND_API_KEY!.trim(), from: env.EMAIL_FROM!.trim() }
}

export interface MailerSetup {
  config: MailerConfig
  // Where it came from: saved in the app, or set on the server.
  source: "app" | "environment"
}

export interface MailerDeps {
  // Null when the server has no database to look in.
  db: CloudDb | null
  // The key for sealed settings (deriveSecret("email-config")); empty without JWT_SECRET.
  keyHex: string
  env: Record<string, string | undefined>
}

/** Which email settings the circle sends with: the ones saved in the app, else the server's own, else none. */
export async function resolveMailer(deps: MailerDeps): Promise<MailerSetup | null> {
  if (deps.db && deps.keyHex) {
    // A database that can't answer shouldn't also stop mail the server could send on its own.
    const stored = await loadEmailConfig(deps.db, deps.keyHex).catch((): StoredEmail => ({ kind: "none" }))
    if (stored.kind === "saved") return { config: stored.config, source: "app" }
  }
  const server = environmentConfig(deps.env)
  return server ? { config: server, source: "environment" } : null
}

export interface EmailStatus {
  // The circle can send email right now.
  connected: boolean
  source: "app" | "environment" | null
  from: string | null
  // The last four characters of the key in use. The key itself is never returned.
  keyEnding: string | null
  // Something is saved in the app, but this server can't open it any more: JWT_SECRET was replaced.
  unreadable: boolean
  // The server has settings of its own, so disconnecting the app's leaves email working.
  serverHasEmail: boolean
}

/** What Settings → Apps → Email shows. Everything here is safe to send to the owner's browser. */
export async function emailStatus(deps: MailerDeps): Promise<EmailStatus> {
  const setup = await resolveMailer(deps)
  const stored = deps.db && deps.keyHex ? await loadEmailConfig(deps.db, deps.keyHex).catch((): StoredEmail => ({ kind: "none" })) : ({ kind: "none" } as StoredEmail)
  return {
    connected: Boolean(setup),
    source: setup?.source ?? null,
    from: setup?.config.from ?? null,
    keyEnding: setup ? keyEnding(setup.config.apiKey) : null,
    unreadable: stored.kind === "unreadable",
    serverHasEmail: Boolean(environmentConfig(deps.env)),
  }
}

/** The email sent to check that a key and address work. */
export function testMessage(circleName: string, to: string) {
  return {
    to,
    subject: `Email is working for ${circleName}`,
    text: [
      `This is a test from ${circleName}.`,
      "",
      "If you can read it, the circle can send email: reset links for friends who forget their password, invites, and problem reports for you.",
      "",
      "You can ignore this email.",
    ].join("\n"),
    fromName: circleName,
  }
}
