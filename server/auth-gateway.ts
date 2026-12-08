// The browser's way to the circle's sign-in service: /auth/v1/* on the circle's own address is passed
// on to the service over the private network, the way Supabase's API gateway does it (from Crewtavo's
// gateway.ts). The sign-in service itself is never public.
//
// The browser's supabase-js signs in with a stand-in key (BROWSER_AUTH_KEY in lib/cloud/config.ts);
// the real anon key is put in its place here, so no key is built into the app. A writer's own access
// token passes through untouched. Never passed on: the admin API (making and closing accounts is the
// circle's server's job), public sign-up (people join a circle by invite), and the sign-in service's
// own emailed codes and links. With no mail server those codes are never sent, but they're still made,
// and a 6-digit one can be guessed, so the circle's server makes every reset link itself (with a long
// token_hash) and nothing else may ask for one. Changing your email goes through the circle's server
// too, which checks your password first.

import { BROWSER_AUTH_KEY } from "../lib/cloud/config"
import { AUTH_PREFIX } from "../lib/server/stack"
import { readUpTo } from "../lib/server/read-body"
import { isGuessable } from "./sign-in-guard"

export interface AuthGatewayOptions {
  // Where the sign-in service answers (SUPABASE_AUTH_URL).
  upstream: string
  // The anon key minted from JWT_SECRET.
  anonKey: string
  // The visitor's address, as this deployment's proxy gave it (server/visitor.ts).
  visitor: string
  // Counts wrong passwords per account (server/sign-in-guard.ts).
  guard?: (request: Request, send: (request: Request) => Promise<Response>, visitor: string) => Promise<Response>
  fetch?: typeof fetch
}

const PLACEHOLDER_BEARER = new RegExp(`^Bearer\\s+${BROWSER_AUTH_KEY}$`, "i")

// Hop-by-hop headers describe the browser's connection to this server, not the next one (fetch refuses
// some of them outright, such as a chunked upload's transfer-encoding or expect: 100-continue).
const HOP_BY_HOP = ["host", "connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "expect", "proxy-authorization", "proxy-connection", "accept-encoding", "content-length"]

const notFound = (msg: string) => Response.json({ code: 404, error_code: "not_found", msg }, { status: 404 })

// The path after /auth/v1 the way the sign-in service would route it, for the refusals below: decoded,
// with doubled slashes folded and in lowercase, so no other spelling of a refused path slips through.
const routedPath = (pathname: string): string => {
  let path = pathname.slice(AUTH_PREFIX.length) || "/"
  try {
    path = decodeURIComponent(path)
  } catch {
    // Not valid percent-encoding: checked as it is.
  }
  return path.replace(/\/{2,}/g, "/").toLowerCase()
}

// Paths the browser never needs, refused however they're asked for: the admin API, and the sign-in
// service's own codes and links (see the top of this file).
const REFUSED = ["/admin", "/invite", "/otp", "/magiclink", "/recover", "/resend", "/reauthenticate"]

/** What the gateway refuses outright, or null to pass the request on. */
export function refusal(method: string, pathname: string): Response | null {
  const path = routedPath(pathname)
  if (REFUSED.some((refused) => path === refused || path.startsWith(`${refused}/`))) return notFound("Not found.")
  const verb = method.toUpperCase()
  if (verb === "POST" && (path === "/signup" || path === "/signup/")) {
    return notFound("This circle is invite-only. Ask its owner for an invite link.")
  }
  // Opening one of the sign-in service's own links: the circle's links go to /reset-password instead.
  if (verb === "GET" && (path === "/verify" || path === "/verify/")) return notFound("Not found.")
  return null
}

// What a signed-in writer may change about their sign-in directly: only their password (the reset page
// and Settings → Your account use it). Email changes go through /api/account/email, which checks the
// password; profile details live in the circle's own records.
const USER_FIELDS = ["password"]

async function onlyPasswordChange(request: Request): Promise<Request | Response> {
  const body = await readUpTo(request, 64 * 1024)
  if (body === null) return Response.json({ code: 413, error_code: "request_too_large", msg: "That request is too large." }, { status: 413 })
  let fields: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(body || "{}")
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object")
    fields = parsed as Record<string, unknown>
  } catch {
    return Response.json({ code: 400, error_code: "bad_json", msg: "That request couldn't be read." }, { status: 400 })
  }
  const others = Object.keys(fields).filter((key) => !USER_FIELDS.includes(key) && key !== "code_challenge" && key !== "code_challenge_method")
  if (others.length > 0 || typeof fields.password !== "string") {
    return Response.json({ code: 403, error_code: "not_allowed", msg: "Change your email in Settings → Your account." }, { status: 403 })
  }
  const headers = new Headers(request.headers)
  headers.set("content-type", "application/json")
  return new Request(request.url, { method: request.method, headers, body: JSON.stringify({ password: fields.password }) })
}

async function forward(request: Request, options: AuthGatewayOptions): Promise<Response> {
  const incoming = new URL(request.url)
  const target = new URL(options.upstream)
  target.pathname = target.pathname.replace(/\/$/, "") + (incoming.pathname.slice(AUTH_PREFIX.length) || "/")
  target.search = incoming.search
  const headers = new Headers(request.headers)
  for (const name of HOP_BY_HOP) headers.delete(name)
  headers.set("x-forwarded-host", incoming.host)
  headers.set("x-forwarded-proto", request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || incoming.protocol.replace(":", ""))
  // The visitor's address as this deployment's proxy gave it, not whatever the visitor sent: the
  // sign-in service records it with each sign-in (from the first X-Forwarded-For entry).
  headers.set("x-forwarded-for", options.visitor)
  headers.set("x-real-ip", options.visitor)
  // The real key in place of the browser's stand-in. A writer's own token goes through as it is.
  headers.set("apikey", options.anonKey)
  if (PLACEHOLDER_BEARER.test(headers.get("authorization") ?? "")) headers.set("authorization", `Bearer ${options.anonKey}`)
  const hasBody = request.method !== "GET" && request.method !== "HEAD"
  try {
    const response = await (options.fetch ?? fetch)(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      // The sign-in service's redirects (after a link is opened) go back to the browser as they are.
      redirect: "manual",
      ...(hasBody ? { duplex: "half" } : {}),
    } as RequestInit)
    const out = new Headers(response.headers)
    // fetch already decoded the body.
    for (const name of ["content-encoding", "content-length", "transfer-encoding", "connection"]) out.delete(name)
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: out })
  } catch (error) {
    console.error(`Sign-in gateway: ${target.host} didn't answer:`, (error as Error).message)
    return Response.json({ code: 503, error_code: "unavailable", message: "Sign-in is still starting. Try again in a moment." }, { status: 503 })
  }
}

/** Answers one /auth/v1/* request from the browser. */
export async function authGateway(request: Request, options: AuthGatewayOptions): Promise<Response> {
  const url = new URL(request.url)
  const refused = refusal(request.method, url.pathname)
  if (refused) return refused
  const send = (next: Request) => forward(next, options)
  // Guessable sign-ins are spotted under any spelling of their path, as the refusals are.
  const routed = new URL(url)
  routed.pathname = AUTH_PREFIX + routedPath(url.pathname)
  if (options.guard && isGuessable(request.method, routed, AUTH_PREFIX)) return options.guard(request, send, options.visitor)
  if (request.method.toUpperCase() === "PUT" && routedPath(url.pathname).replace(/\/$/, "") === "/user") {
    const checked = await onlyPasswordChange(request)
    return checked instanceof Response ? checked : send(checked)
  }
  return send(request)
}
