// The circle's own services, as Ascrivia's server sees them: one database (DATABASE_URL), one sign-in
// service (Supabase Auth, at SUPABASE_AUTH_URL) and one secret the deploy generates (JWT_SECRET).
//
// Every key comes from JWT_SECRET, so nobody copies keys around: the anon and service keys are minted
// from it the way Supabase's self-hosting setup does, writers' access tokens are checked against it
// here without a call to the sign-in service, and the server's other secrets (signing, room tickets)
// are derived from it under labels of their own.
//
// No "server-only" here: server.ts imports this file too, and so do the tests.

import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { collabSecret } from "../collab/ticket"
import { serverSecret } from "../signing"

const base64url = (data: string | Buffer) => Buffer.from(data).toString("base64url")

// Exactly as the sign-in service reads it, so both sides sign and check with the same bytes.
const jwtSecret = () => process.env.JWT_SECRET ?? ""

/**
 * An API key for a Postgres role, as Supabase's self-hosting setup makes them: an HS256 JWT signed
 * with JWT_SECRET. Fixed dates, so the keys stay the same across restarts.
 */
export function apiKey(secret: string, role: "anon" | "service_role"): string {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64url(JSON.stringify({ role, iss: "supabase", iat: 1_760_000_000, exp: 2_075_000_000 }))
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url")
  return `${header}.${payload}.${signature}`
}

const needSecret = (): string => {
  const secret = jwtSecret()
  if (!secret) throw new Error("Ascrivia's server isn't set up yet: JWT_SECRET is missing. The Railway template and docker compose set it for you.")
  return secret
}

export const anonKey = () => apiKey(needSecret(), "anon")
export const serviceRoleKey = () => apiKey(needSecret(), "service_role")

/**
 * A secret for one purpose, derived from JWT_SECRET under `label` (HKDF-SHA256), so a key that leaks
 * from one use can't sign for another and there's no new secret to set up. Empty without JWT_SECRET.
 */
export function deriveSecret(label: string, secret: string = jwtSecret()): string {
  if (!secret) return ""
  return Buffer.from(hkdfSync("sha256", secret, "ascrivia", label, 32)).toString("hex")
}

// The secret the server signs its own calls and links with (lib/signing.ts), and the one room tickets
// are signed with (lib/collab/ticket.ts). COLLAB_SECRET, if it's set, is used for both, as before.
const secrets = () => ({ COLLAB_SECRET: process.env.COLLAB_SECRET, JWT_SECRET: process.env.JWT_SECRET })
export const serverSigningSecret = () => serverSecret(secrets(), deriveSecret)
export const collabTicketSecret = () => collabSecret(secrets(), deriveSecret)
// What the owner's spare keys are hashed with (lib/server/spare-keys.ts).
export const spareKeySecret = () => deriveSecret("spare-keys")

export interface AccessClaims {
  sub: string
  role: "authenticated"
  exp: number
  email?: string
  user_metadata?: Record<string, unknown>
  [claim: string]: unknown
}

const decodeJson = (part: string): unknown => JSON.parse(Buffer.from(part, "base64url").toString("utf8"))

/**
 * The claims in a signed-in writer's access token, or null if it isn't one the sign-in service
 * signed with JWT_SECRET (HS256 only), it has expired, or it isn't for a signed-in writer.
 */
export function verifyAccessToken(token: string, secret: string = jwtSecret(), now: number = Date.now()): AccessClaims | null {
  if (!secret || typeof token !== "string" || token.length > 8192) return null
  const parts = token.split(".")
  if (parts.length !== 3 || parts.some((part) => !part)) return null
  const [header, payload, signature] = parts
  try {
    const head = decodeJson(header) as { alg?: unknown } | null
    // Only the algorithm the sign-in service uses: never "none", never one the token picks for itself.
    if (!head || head.alg !== "HS256") return null
    const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest()
    const given = Buffer.from(signature, "base64url")
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
    const claims = decodeJson(payload) as Partial<AccessClaims> | null
    if (!claims || typeof claims !== "object") return null
    if (claims.role !== "authenticated" || typeof claims.sub !== "string" || !claims.sub) return null
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null
    if (typeof claims.nbf === "number" && claims.nbf * 1000 > now + 60_000) return null
    const metadata = claims.user_metadata
    return { ...claims, user_metadata: metadata && typeof metadata === "object" ? metadata : {} } as AccessClaims
  } catch {
    return null
  }
}

/** Where the sign-in service answers on the private network (docker compose's service name by default). */
export const authServiceUrl = () => (process.env.SUPABASE_AUTH_URL?.trim() || "http://auth:9999").replace(/\/+$/, "")

export const AUTH_PREFIX = "/auth/v1"

/**
 * fetch for the server's own supabase-js client: /auth/v1/* goes straight to the sign-in service on
 * the private network, the way the public gateway (server.ts) forwards the browser's calls. There is
 * nothing else behind it, so anything else is refused here.
 */
export const routedFetch: typeof fetch = async (input, init) => {
  const request = input instanceof Request ? input : null
  const url = new URL(request ? request.url : String(input))
  if (url.pathname !== AUTH_PREFIX && !url.pathname.startsWith(`${AUTH_PREFIX}/`)) {
    throw new Error(`Ascrivia's server has no service at ${url.pathname}; only sign-in (${AUTH_PREFIX}) is reached this way.`)
  }
  const target = new URL(authServiceUrl())
  target.pathname = target.pathname.replace(/\/$/, "") + (url.pathname.slice(AUTH_PREFIX.length) || "/")
  target.search = url.search
  return request ? fetch(new Request(target, request), init) : fetch(target, init)
}

let authAdmin: { key: string; client: SupabaseClient } | null = null

/**
 * The server's supabase-js client for the sign-in service's admin calls (making, finding and closing
 * sign-ins), with the service key. It must only ever run after the server has checked who is asking.
 */
export function getAuthAdmin(): SupabaseClient {
  const key = serviceRoleKey()
  if (authAdmin?.key !== key) {
    // The address is only a placeholder: routedFetch sends each call to the sign-in service itself.
    const client = createClient("http://ascrivia.internal", key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: routedFetch },
    })
    authAdmin = { key, client }
  }
  return authAdmin.client
}

/**
 * Whether `password` is the password of the account that signs in with `email`, asked of the sign-in
 * service itself (a password sign-in through routedFetch, ended again at once). False for a wrong
 * password; throws when the service can't say. It counts nothing against the visitor, so callers limit
 * how often one account can be tried.
 */
export async function passwordIsRight(email: string, password: string): Promise<boolean> {
  const client = createClient("http://ascrivia.internal", anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: routedFetch },
  })
  const { data, error } = await client.auth.signInWithPassword({ email, password })
  if (error || !data.session) {
    if (error && (error.code === "invalid_credentials" || error.status === 400 || error.status === 401 || error.status === 422)) return false
    throw new Error(`Couldn't check a password: ${error?.message ?? "no sign-in came back"}`)
  }
  // Only this check's own sign-in ends, never the person's others.
  await client.auth.signOut({ scope: "local" }).catch(() => undefined)
  return true
}

export type Platform = "railway" | "compose" | "server"

/** Where this copy runs, so setup and help can talk about the right place. */
export const platformOf = (env: Record<string, string | undefined> = process.env): Platform => {
  if (env.RAILWAY_PROJECT_ID || env.RAILWAY_PUBLIC_DOMAIN) return "railway"
  if (env.ASCRIVIA_PLATFORM === "compose") return "compose"
  return "server"
}
