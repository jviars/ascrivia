// Password and code guessing, stopped at the gateway (server/auth-gateway.ts). The sign-in service
// only limits attempts per address when told which header to trust, so failures are counted per
// account instead. After 10 wrong passwords or codes for an email in 15 minutes, password and code
// sign-in for that email pause for 15 minutes. Successful sign-ins don't count, and an emailed link
// (a long token, not a code) still works, so a stranger can't lock anyone out of their account.
// (From Crewtavo's signInGuard.ts, counting in this server's memory: a circle runs one server.)

export const GUESSES = 10
export const GUESS_WINDOW_MS = 15 * 60 * 1000
// A sign-in request is a few hundred bytes; anything far bigger isn't one.
const MAX_BODY = 64 * 1024
// Attempts per account waiting for (or at) the sign-in service, sent one after another.
const MAX_WAITING = 5

/** Requests that carry an email and a secret someone could guess: a password, or a 6-digit code. */
export function isGuessable(method: string, url: URL, prefix: string): boolean {
  if (method !== "POST") return false
  const path = url.pathname.slice(prefix.length)
  return (path === "/token" && url.searchParams.get("grant_type") === "password") || path === "/verify"
}

export function createSignInGuard(now: () => number = Date.now) {
  const failures = new Map<string, number[]>()
  const paused = new Map<string, number>()
  const queues = new Map<string, { tail: Promise<unknown>; waiting: number }>()

  // One more wrong attempt for this account; true once it reaches the limit.
  const counted = (key: string): boolean => {
    const at = now()
    const recent = (failures.get(key) ?? []).filter((time) => at - time < GUESS_WINDOW_MS)
    recent.push(at)
    if (failures.size > 10_000) {
      for (const [other, times] of failures) if (!times.some((time) => at - time < GUESS_WINDOW_MS)) failures.delete(other)
    }
    failures.set(key, recent)
    return recent.length >= GUESSES
  }

  async function attempt(key: string, request: Request, send: (request: Request) => Promise<Response>): Promise<Response> {
    const until = paused.get(key)
    if (until && until > now()) return tooMany(until - now())
    if (until) paused.delete(key)
    const response = await send(request)
    if (response.status >= 400 && response.status < 500 && response.status !== 429 && counted(key)) {
      if (paused.size > 10_000) for (const [other, time] of paused) if (time <= now()) paused.delete(other)
      paused.set(key, now() + GUESS_WINDOW_MS)
      failures.delete(key)
    }
    return response
  }

  return async function guard(request: Request, send: (request: Request) => Promise<Response>): Promise<Response> {
    const body = await readUpTo(request, MAX_BODY)
    if (body === null) return Response.json({ code: 413, error_code: "request_too_large", msg: "That request is too large." }, { status: 413 })
    const fields = signInFields(body)
    if (!fields) return refuse("Sign in with your email address.")
    // The sign-in service gets exactly what was checked here, in a body with one spelling of each field.
    const headers = new Headers(request.headers)
    headers.set("content-type", "application/json")
    const replay = new Request(request.url, { method: request.method, headers, body: JSON.stringify(fields) })

    // The circle's links carry a long token_hash. A short code (token) is one the sign-in service made
    // for an email that was never sent, and could be guessed, so it never counts.
    if (typeof fields.token === "string" && fields.token) return refuse("Use the link you were given, or ask the circle's owner for a new one.")
    const email = typeof fields.email === "string" ? fields.email.trim().toLowerCase() : ""
    // A link's token_hash is long and random; only an email with a password or code can be guessed.
    if (!email) return typeof fields.token_hash === "string" && fields.token_hash ? send(replay) : refuse("Sign in with your email address.")

    const key = `sign-in-guess:${email}`
    // An account's attempts go to the sign-in service one at a time: failures are counted as it
    // answers, so guesses sent all at once would otherwise all get through before the count reached
    // the limit. A few waiting is normal (several tabs); a burst beyond that isn't.
    const queue = queues.get(key) ?? { tail: Promise.resolve(), waiting: 0 }
    if (queue.waiting >= MAX_WAITING) return tooMany(1000, "Too many sign-ins for this account at once. Try again in a moment.")
    queue.waiting += 1
    queues.set(key, queue)
    const turn = queue.tail.then(() => attempt(key, replay, send))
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

// The body as text, or null once it passes `max` bytes (without reading the rest).
export async function readUpTo(request: Request, max: number): Promise<string | null> {
  if (!request.body) return ""
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}
