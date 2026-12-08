// Password and code guessing, stopped at the gateway (server/auth-gateway.ts). The sign-in service
// only limits attempts per address when told which header to trust, so failures are counted here:
// after 10 wrong passwords for an email from one visitor in 15 minutes, that visitor's sign-in for the
// email pauses for 15 minutes, and after 50 from anyone, everyone's does. A stranger alone can't keep
// someone out of their own account that way, and an emailed link still works when it is paused.
// Reset links must carry the circle's signature: the sign-in service's own token_hash is a hash of the
// email and a 6-digit code, so it could be worked out and guessed (lib/server/auth-users.ts).
// (From Crewtavo's signInGuard.ts, counting in this server's memory: a circle runs one server.)

import { readSigned, SIGNING_LABELS } from "../lib/signing"
import { readUpTo } from "../lib/server/read-body"
import { serverSigningSecret } from "../lib/server/stack"

export const GUESSES = 10
// Wrong passwords for one account from everyone together before it pauses for all.
export const ACCOUNT_GUESSES = 50
export const GUESS_WINDOW_MS = 15 * 60 * 1000
// A sign-in request is a few hundred bytes; anything far bigger isn't one.
const MAX_BODY = 64 * 1024
// Attempts per account waiting for (or at) the sign-in service, sent one after another.
const MAX_WAITING = 5
// Accounts and visitors kept count of at once; past this the oldest counts are dropped.
const MAX_KEYS = 10_000

/** Requests that carry an email and a secret someone could guess: a password, or a 6-digit code. */
export function isGuessable(method: string, url: URL, prefix: string): boolean {
  if (method !== "POST") return false
  // The sign-in service ignores a trailing slash, so "/verify/" is the same request as "/verify".
  const path = url.pathname.slice(prefix.length).replace(/\/+$/, "")
  return (path === "/token" && url.searchParams.get("grant_type") === "password") || path === "/verify"
}

// An email the way the sign-in service compares them: Go lowercases one letter at a time, so a
// dotted capital I is a plain i there (JavaScript's "İ".toLowerCase() adds a combining dot instead).
export const guessKey = (email: string) => Array.from(email.trim(), (letter) => (letter === "\u0130" ? "i" : letter.toLowerCase())).join("")

export function createSignInGuard(now: () => number = Date.now, linkSecret: () => string = serverSigningSecret) {
  const failures = new Map<string, number[]>()
  const paused = new Map<string, number>()
  const queues = new Map<string, { tail: Promise<unknown>; waiting: number }>()

  // Forgets counts that ran out, then the oldest, so a flood of made-up emails can't fill memory.
  const trim = (map: Map<string, unknown>, stale: (key: string) => boolean) => {
    if (map.size <= MAX_KEYS) return
    for (const key of map.keys()) if (stale(key)) map.delete(key)
    for (const key of map.keys()) {
      if (map.size <= MAX_KEYS) break
      map.delete(key)
    }
  }

  // One more wrong attempt under this key; true once it reaches `limit`.
  const counted = (key: string, limit: number): boolean => {
    const at = now()
    const recent = (failures.get(key) ?? []).filter((time) => at - time < GUESS_WINDOW_MS)
    recent.push(at)
    failures.delete(key)
    failures.set(key, recent)
    trim(failures, (other) => !(failures.get(other) ?? []).some((time) => at - time < GUESS_WINDOW_MS))
    return recent.length >= limit
  }

  const pause = (key: string) => {
    paused.delete(key)
    paused.set(key, now() + GUESS_WINDOW_MS)
    failures.delete(key)
    trim(paused, (other) => (paused.get(other) ?? 0) <= now())
  }

  async function attempt(account: string, visitor: string, request: Request, send: (request: Request) => Promise<Response>): Promise<Response> {
    const keys = [account, `${account}\n${visitor}`]
    for (const key of keys) {
      const until = paused.get(key)
      if (until && until > now()) return tooMany(until - now())
      if (until) paused.delete(key)
    }
    const response = await send(request)
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      if (counted(keys[1], GUESSES)) pause(keys[1])
      if (counted(keys[0], ACCOUNT_GUESSES)) pause(keys[0])
    }
    return response
  }

  return async function guard(request: Request, send: (request: Request) => Promise<Response>, visitor = "unknown"): Promise<Response> {
    const body = await readUpTo(request, MAX_BODY)
    if (body === null) return Response.json({ code: 413, error_code: "request_too_large", msg: "That request is too large." }, { status: 413 })
    const fields = signInFields(body)
    if (!fields) return refuse("Sign in with your email address.")
    // The sign-in service gets exactly what was checked here, in a body with one spelling of each field.
    const headers = new Headers(request.headers)
    headers.set("content-type", "application/json")
    const replay = new Request(request.url, { method: request.method, headers, body: JSON.stringify(fields) })

    // A short code (token) is one the sign-in service made for an email that was never sent, and could
    // be guessed, so it never counts.
    if (typeof fields.token === "string" && fields.token) return refuse("Use the link you were given, or ask the circle's owner for a new one.")
    // A link's token_hash counts only with the circle's signature, and goes on without it.
    if (fields.token_hash !== undefined) {
      const tokenHash = await readSigned(linkSecret(), SIGNING_LABELS.resetLink, fields.token_hash)
      if (!tokenHash) return refuse("That link isn't one this circle made, or it has run out. Ask for a new one.")
      const { email: _email, ...rest } = fields
      return send(new Request(request.url, { method: request.method, headers, body: JSON.stringify({ ...rest, token_hash: tokenHash }) }))
    }
    const email = typeof fields.email === "string" ? guessKey(fields.email) : ""
    if (!email) return refuse("Sign in with your email address.")
    if (email.length > 254) return refuse("That isn't an email address.")

    const key = `sign-in-guess:${email}`
    // An account's attempts go to the sign-in service one at a time: failures are counted as it
    // answers, so guesses sent all at once would otherwise all get through before the count reached
    // the limit. A few waiting is normal (several tabs); a burst beyond that isn't.
    const queue = queues.get(key) ?? { tail: Promise.resolve(), waiting: 0 }
    if (queue.waiting >= MAX_WAITING) return tooMany(1000, "Too many sign-ins for this account at once. Try again in a moment.")
    queue.waiting += 1
    queues.set(key, queue)
    const turn = queue.tail.then(() => attempt(key, visitor, replay, send))
    queue.tail = turn.catch(() => undefined)
    try {
      return await turn
    } finally {
      queue.waiting -= 1
      if (queue.waiting === 0) queues.delete(key)
    }
  }
}

// What a password sign-in or a code check may carry (what supabase-js sends).
const FIELDS = ["email", "password", "token", "token_hash", "type", "redirect_to", "gotrue_meta_security", "code_challenge", "code_challenge_method"]

// The request's fields, under their usual names. The sign-in service reads JSON with Go, which matches
// names whatever their case ("EMAIL" fills email; the last one wins), so this does the same: a guess
// can't slip past under another spelling. Null when it isn't a JSON object, or signs in by phone.
function signInFields(body: string): Record<string, unknown> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
  const fields: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(parsed)) {
    const lower = name.toLowerCase()
    if (lower === "phone") return null
    if (FIELDS.includes(lower)) fields[lower] = value
  }
  return fields
}

function refuse(msg: string): Response {
  return Response.json({ code: 400, error_code: "validation_failed", msg }, { status: 400 })
}

function tooMany(ms: number, msg = "Too many wrong attempts for this account. Wait 15 minutes, then try again."): Response {
  return Response.json({ code: 429, error_code: "over_request_rate_limit", msg }, { status: 429, headers: { "Retry-After": String(Math.ceil(ms / 1000)) } })
}

export { readUpTo }
