// Checks the circle's server on its own, without Docker or the internet: the keys it mints from
// JWT_SECRET, how it checks writers' sign-ins, the sign-in gateway (the key it swaps in, what it
// refuses, wrong-password pauses), the headers on its responses, the visitor's address, email through
// Resend, the scheduler's timing and the health check. Run with `npm run test:server`.

import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { createServer, request as httpRequest, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import { PassThrough } from "node:stream"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"
const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url")

// A token the way the sign-in service signs one (HS256 with GOTRUE_JWT_SECRET).
const sign = (header: object, payload: object, secret = SECRET) => {
  const head = b64(JSON.stringify(header))
  const body = b64(JSON.stringify(payload))
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`
}

const NOW = Date.UTC(2026, 9, 21, 12, 0, 0)
const writerClaims = {
  aud: "authenticated",
  role: "authenticated",
  sub: "4b1f2c1e-0000-4000-8000-000000000001",
  email: "mara@example.com",
  exp: Math.floor(NOW / 1000) + 3600,
  iat: Math.floor(NOW / 1000),
  user_metadata: { display_name: "Mara Vale", handle: "mara" },
}

// A stand-in for fetch that answers from `reply` and remembers what it was asked.
const recordingFetch = (reply: (request: Request) => Response | Promise<Response>) => {
  const calls: Request[] = []
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = new Request(input, init)
    calls.push(call)
    return reply(call)
  }) as typeof fetch
  return { calls, fetch: fetchStub }
}

async function main() {
  const { anonKey, apiKey, collabTicketSecret, deriveSecret, routedFetch, serverSigningSecret, serviceRoleKey, verifyAccessToken, platformOf } = await import("../lib/server/stack")
  const { authGateway, refusal } = await import("../server/auth-gateway")
  const { ACCOUNT_GUESSES, createSignInGuard, GUESSES } = await import("../server/sign-in-guard")
  const { signValue, SIGNING_LABELS } = await import("../lib/signing")
  const { secureResponse } = await import("../server/security")
  const { visitorIp } = await import("../server/visitor")
  const { cronMatches } = await import("../server/cron")
  const { fromHeader, resendProblem, sendMail } = await import("../lib/server/mailer")
  const { setStartup } = await import("../lib/server/startup")
  const { attachRooms, memoryRoomStore } = await import("../server/rooms")
  const { roomRegistry, setRoomRegistry } = await import("../lib/server/room-registry")
  const { slidingWindow } = await import("../lib/server/rate-limit")
  const { closeSharedSql, isPrivateDatabase, sharedSql } = await import("../lib/server/postgres")
  const health = await import("../app/api/health/route")

  const savedEnv = { ...process.env }
  const restoreEnv = () => {
    for (const name of Object.keys(process.env)) if (!(name in savedEnv)) delete process.env[name]
    Object.assign(process.env, savedEnv)
  }

  await test("the anon and service keys are the ones Supabase's self-hosting setup makes", () => {
    // Worked out apart from this code (Python's hmac), for this secret and the fixed dates.
    assert.equal(
      apiKey(SECRET, "anon"),
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzYwMDAwMDAwLCJleHAiOjIwNzUwMDAwMDB9.HyJ2x49-kh5aYO_zVTZbX3oyz7IlKcFG8o_CrC8dRwA",
    )
    assert.equal(
      apiKey(SECRET, "service_role"),
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIiwiaXNzIjoic3VwYWJhc2UiLCJpYXQiOjE3NjAwMDAwMDAsImV4cCI6MjA3NTAwMDAwMH0.iJZfGec1BLxULCp_bAigUh063MeUPMgmdyqcb0marVc",
    )
    process.env.JWT_SECRET = SECRET
    try {
      assert.equal(anonKey(), apiKey(SECRET, "anon"))
      assert.equal(serviceRoleKey(), apiKey(SECRET, "service_role"))
      delete process.env.JWT_SECRET
      assert.throws(() => anonKey(), /JWT_SECRET/)
    } finally {
      restoreEnv()
    }
  })

  await test("a writer's access token is checked here, and its name comes with it", () => {
    const claims = verifyAccessToken(sign({ alg: "HS256", typ: "JWT" }, writerClaims), SECRET, NOW)
    assert.equal(claims?.sub, writerClaims.sub)
    assert.equal(claims?.email, "mara@example.com")
    assert.deepEqual(claims?.user_metadata, { display_name: "Mara Vale", handle: "mara" })
  })

  await test("tampered, expired, borrowed and unsigned tokens are refused", () => {
    const token = sign({ alg: "HS256", typ: "JWT" }, writerClaims)
    const [head, body, signature] = token.split(".")
    const check = (candidate: string) => verifyAccessToken(candidate, SECRET, NOW)
    // Someone else's id in the same signature.
    assert.equal(check(`${head}.${b64(JSON.stringify({ ...writerClaims, sub: "someone-else" }))}.${signature}`), null)
    // A signature that's been changed, cut short, or made with another secret.
    assert.equal(check(`${head}.${body}.${signature.slice(0, -2)}${signature.endsWith("AA") ? "BB" : "AA"}`), null)
    assert.equal(check(`${head}.${body}.${signature.slice(0, 10)}`), null)
    assert.equal(check(sign({ alg: "HS256", typ: "JWT" }, writerClaims, "another-secret")), null)
    // Out of date, or not good yet.
    assert.equal(check(sign({ alg: "HS256" }, { ...writerClaims, exp: Math.floor(NOW / 1000) - 1 })), null)
    assert.equal(check(sign({ alg: "HS256" }, { ...writerClaims, exp: undefined })), null)
    assert.equal(check(sign({ alg: "HS256" }, { ...writerClaims, nbf: Math.floor(NOW / 1000) + 3600 })), null)
    // The anon and service keys are signed with the same secret, but aren't a writer.
    assert.equal(check(apiKey(SECRET, "anon")), null)
    assert.equal(check(apiKey(SECRET, "service_role")), null)
    assert.equal(check(sign({ alg: "HS256" }, { ...writerClaims, role: "service_role" })), null)
    assert.equal(check(sign({ alg: "HS256" }, { ...writerClaims, sub: "" })), null)
    // "none", with or without a signature, and algorithms the token picks for itself.
    const none = b64(JSON.stringify({ alg: "none", typ: "JWT" }))
    assert.equal(check(`${none}.${body}.`), null)
    assert.equal(check(`${none}.${body}.${signature}`), null)
    assert.equal(check(sign({ alg: "HS512", typ: "JWT" }, writerClaims)), null)
    assert.equal(check(sign({ alg: "hs256", typ: "JWT" }, writerClaims)), null)
    // Not a token at all, or nothing to check it with.
    for (const junk of ["", "abc", "a.b", "a.b.c.d", `${head}.${body}`, `!!.${body}.${signature}`]) assert.equal(check(junk), null, junk)
    assert.equal(verifyAccessToken(token, "", NOW), null)
  })

  await test("every other secret is derived from JWT_SECRET under its own label", () => {
    const signing = deriveSecret("one", SECRET)
    assert.match(signing, /^[0-9a-f]{64}$/)
    assert.equal(deriveSecret("one", SECRET), signing)
    assert.notEqual(deriveSecret("two", SECRET), signing)
    assert.notEqual(deriveSecret("one", "another-secret"), signing)
    assert.equal(deriveSecret("one", ""), "")
    process.env.JWT_SECRET = SECRET
    delete process.env.COLLAB_SECRET
    try {
      const server = serverSigningSecret()
      const rooms = collabTicketSecret()
      assert.ok(server && rooms)
      assert.notEqual(server, rooms)
      assert.ok(!server.includes(SECRET) && !rooms.includes(SECRET))
      // COLLAB_SECRET, when it's set, is used as before.
      process.env.COLLAB_SECRET = "chosen-by-hand"
      assert.equal(serverSigningSecret(), "chosen-by-hand")
      assert.equal(collabTicketSecret(), "chosen-by-hand")
      delete process.env.JWT_SECRET
      delete process.env.COLLAB_SECRET
      assert.equal(serverSigningSecret(), "")
    } finally {
      restoreEnv()
    }
  })

  await test("the server's own sign-in calls go straight to the sign-in service", async () => {
    const realFetch = globalThis.fetch
    const stub = recordingFetch(() => Response.json({ users: [] }))
    globalThis.fetch = stub.fetch
    process.env.SUPABASE_AUTH_URL = "http://auth.internal:9999/"
    try {
      await routedFetch("http://ascrivia.internal/auth/v1/admin/users?page=1&per_page=1", { headers: { authorization: "Bearer key" } })
      assert.equal(stub.calls[0]?.url, "http://auth.internal:9999/admin/users?page=1&per_page=1")
      assert.equal(stub.calls[0]?.headers.get("authorization"), "Bearer key")
      await assert.rejects(() => routedFetch("http://ascrivia.internal/rest/v1/records"), /no service/)
    } finally {
      globalThis.fetch = realFetch
      restoreEnv()
    }
  })

  const ANON = apiKey(SECRET, "anon")
  const gatewayRequest = (path: string, init: RequestInit = {}) => new Request(`https://our-circle.up.railway.app${path}`, init)

  await test("the gateway puts the real key in place of the browser's stand-in", async () => {
    const upstream = recordingFetch(() => Response.json({ ok: true }, { headers: { "content-encoding": "gzip", "x-from": "auth" } }))
    const response = await authGateway(
      gatewayRequest("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: { apikey: "ascrivia", authorization: "Bearer ascrivia", "content-type": "application/json", "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.6", connection: "keep-alive" },
        body: JSON.stringify({ refresh_token: "r" }),
      }),
      { upstream: "http://auth:9999", anonKey: ANON, visitor: "203.0.113.9", fetch: upstream.fetch },
    )
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("x-from"), "auth")
    assert.equal(response.headers.get("content-encoding"), null)
    const sent = upstream.calls[0]
    assert.equal(sent.url, "http://auth:9999/token?grant_type=refresh_token")
    assert.equal(sent.headers.get("apikey"), ANON)
    assert.equal(sent.headers.get("authorization"), `Bearer ${ANON}`)
    // The visitor's address as this deployment's proxy gave it, never what the visitor claimed.
    assert.equal(sent.headers.get("x-forwarded-for"), "203.0.113.9")
    assert.equal(sent.headers.get("x-real-ip"), "203.0.113.9")
    assert.equal(sent.headers.get("x-forwarded-host"), "our-circle.up.railway.app")
    assert.equal(sent.headers.get("x-forwarded-proto"), "https")
    assert.equal(await sent.text(), JSON.stringify({ refresh_token: "r" }))
  })

  await test("a writer's own token goes through the gateway untouched", async () => {
    const upstream = recordingFetch(() => Response.json({ id: "u" }))
    const token = sign({ alg: "HS256" }, writerClaims)
    await authGateway(gatewayRequest("/auth/v1/user", { headers: { apikey: "something-else", authorization: `Bearer ${token}` } }), {
      upstream: "http://auth:9999",
      anonKey: ANON,
      visitor: "203.0.113.9",
      fetch: upstream.fetch,
    })
    assert.equal(upstream.calls[0].headers.get("authorization"), `Bearer ${token}`)
    // apikey is always the real anon key, whatever was sent.
    assert.equal(upstream.calls[0].headers.get("apikey"), ANON)
  })

  await test("the gateway refuses the admin API and public sign-up, under any spelling", async () => {
    const upstream = recordingFetch(() => Response.json({ ok: true }))
    const options = { upstream: "http://auth:9999", anonKey: ANON, visitor: "203.0.113.9", fetch: upstream.fetch }
    for (const [method, path] of [
      ["GET", "/auth/v1/admin/users"],
      ["POST", "/auth/v1/admin/users"],
      ["DELETE", "/auth/v1/admin/users/abc"],
      ["GET", "/auth/v1/admin"],
      ["GET", "/auth/v1//admin/users"],
      ["GET", "/auth/v1/%61dmin/users"],
      ["GET", "/auth/v1/admin%2Fusers"],
      ["GET", "/auth/v1/ADMIN/users"],
      ["POST", "/auth/v1/signup"],
      ["POST", "/auth/v1//signup"],
      ["POST", "/auth/v1/Sign%75p"],
      // The sign-in service's own emailed codes and links: never sent here, but still made, and a
      // 6-digit code can be guessed.
      ["POST", "/auth/v1/otp"],
      ["POST", "/auth/v1/magiclink"],
      ["POST", "/auth/v1/recover"],
      ["POST", "/auth/v1/%72ecover"],
      ["POST", "/auth/v1/resend"],
      ["GET", "/auth/v1/reauthenticate"],
      ["POST", "/auth/v1/invite"],
      ["GET", "/auth/v1/verify?token=123456&type=recovery"],
    ]) {
      const response = await authGateway(gatewayRequest(path, { method, ...(method === "GET" ? {} : { body: "{}" }) }), options)
      assert.equal(response.status, 404, `${method} ${path}`)
    }
    assert.equal(upstream.calls.length, 0)
    assert.match(((await refusal("POST", "/auth/v1/signup")?.json()) as { msg: string }).msg, /invite/)
    // Everything else passes: reading the settings, signing in, signing out.
    assert.equal(refusal("GET", "/auth/v1/settings"), null)
    assert.equal(refusal("POST", "/auth/v1/token"), null)
    assert.equal(refusal("POST", "/auth/v1/logout"), null)
  })

  await test("a sign-in service that isn't up yet gets a plain answer", async () => {
    const response = await authGateway(gatewayRequest("/auth/v1/settings"), {
      upstream: "http://auth:9999",
      anonKey: ANON,
      visitor: "203.0.113.9",
      fetch: (async () => {
        throw new TypeError("fetch failed")
      }) as typeof fetch,
    })
    assert.equal(response.status, 503)
    assert.match(((await response.json()) as { message: string }).message, /still starting/)
  })

  await test("the sign-in service's redirects reach the browser as they are", async () => {
    const upstream = recordingFetch(() => new Response(null, { status: 303, headers: { location: "https://our-circle.up.railway.app/home#access_token=x" } }))
    const response = await authGateway(gatewayRequest("/auth/v1/authorize?provider=x"), { upstream: "http://auth:9999", anonKey: ANON, visitor: "1.2.3.4", fetch: upstream.fetch })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get("location"), "https://our-circle.up.railway.app/home#access_token=x")
    assert.equal(upstream.calls[0].redirect, "manual")
  })

  await test(`after ${GUESSES} wrong passwords an account's sign-in pauses, and only that account's`, async () => {
    let clock = NOW
    const guard = createSignInGuard(() => clock)
    const upstream = recordingFetch(async (request) => {
      const body = (await request.json()) as { password?: string }
      return body.password === "right"
        ? Response.json({ access_token: "t" })
        : Response.json({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, { status: 400 })
    })
    const options = { upstream: "http://auth:9999", anonKey: ANON, visitor: "1.2.3.4", guard, fetch: upstream.fetch }
    const signIn = (email: string, password: string, path = "/auth/v1/token?grant_type=password") =>
      authGateway(gatewayRequest(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) }), options)

    // A right password doesn't count against anyone.
    assert.equal((await signIn("mara@example.com", "right")).status, 200)
    for (let attempt = 1; attempt <= GUESSES; attempt += 1) assert.equal((await signIn("mara@example.com", `guess-${attempt}`)).status, 400)
    const reached = upstream.calls.length
    const paused = await signIn("MARA@example.com", "right")
    assert.equal(paused.status, 429)
    assert.ok(Number(paused.headers.get("retry-after")) > 0)
    assert.equal(upstream.calls.length, reached, "a paused account's attempts never reach the sign-in service")
    // Another spelling of the path is guarded the same way.
    assert.equal((await signIn("mara@example.com", "right", "/auth/v1//token?grant_type=password")).status, 429)
    // So is a trailing slash, which the sign-in service ignores, and a dotted capital I, which it lowercases to i.
    assert.equal((await signIn("mara@example.com", "right", "/auth/v1/token/?grant_type=password")).status, 429)
    assert.equal((await signIn("MARA@example.com".replace("I", "\u0130"), "right")).status, 429)
    // Someone else signs in as usual, and so does Mara from her own address: a stranger can't keep her out.
    assert.equal((await signIn("ivo@example.com", "right")).status, 200)
    const fromHome = { ...options, visitor: "5.6.7.8" }
    assert.equal((await authGateway(gatewayRequest("/auth/v1/token?grant_type=password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "mara@example.com", password: "right" }) }), fromHome)).status, 200)
    // Fifteen minutes on, the account can sign in again.
    clock += 15 * 60 * 1000 + 1
    assert.equal((await signIn("mara@example.com", "right")).status, 200)
    // Guesses from many addresses add up: past ACCOUNT_GUESSES the account pauses for everyone.
    for (let attempt = 0; attempt < ACCOUNT_GUESSES; attempt += 1) {
      const from = { ...options, visitor: `10.0.0.${attempt}` }
      await authGateway(gatewayRequest("/auth/v1/token?grant_type=password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "mara@example.com", password: "wrong" }) }), from)
    }
    assert.equal((await authGateway(gatewayRequest("/auth/v1/token?grant_type=password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "mara@example.com", password: "right" }) }), fromHome)).status, 429)
  })

  await test("the guard reads fields the way the sign-in service does, and lets only the circle's own links through", async () => {
    const LINK_SECRET = "link-secret"
    const guard = createSignInGuard(() => NOW, () => LINK_SECRET)
    const upstream = recordingFetch(() => Response.json({ ok: true }))
    const options = { upstream: "http://auth:9999", anonKey: ANON, visitor: "1.2.3.4", guard, fetch: upstream.fetch }
    const post = (path: string, body: unknown) =>
      authGateway(gatewayRequest(path, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), options)
    await post("/auth/v1/token?grant_type=password", { EMAIL: "Mara@Example.com", Password: "x", extra: "dropped" })
    assert.deepEqual(await upstream.calls[0].json(), { email: "Mara@Example.com", password: "x" })
    // A link the circle made carries its signature: it isn't counted, needs no email, and the sign-in
    // service gets the token without the signature.
    const signed = await signValue(LINK_SECRET, SIGNING_LABELS.resetLink, "a".repeat(56))
    assert.equal((await post("/auth/v1/verify", { token_hash: signed, type: "recovery" })).status, 200)
    assert.deepEqual(await upstream.calls.at(-1)?.json(), { token_hash: "a".repeat(56), type: "recovery" })
    // The sign-in service's own token_hash (sha224 of the email and a 6-digit code) can be worked out, so
    // one without the signature never reaches it, with an email or without, under any spelling of the path.
    const reachedBefore = upstream.calls.length
    for (const path of ["/auth/v1/verify", "/auth/v1/verify/", "/auth/v1/VERIFY"]) {
      assert.equal((await post(path, { token_hash: "a".repeat(56), type: "recovery" })).status, 400)
      assert.equal((await post(path, { email: "mara@example.com", token_hash: "a".repeat(56), type: "recovery" })).status, 400)
    }
    assert.equal((await post("/auth/v1/verify", { token_hash: await signValue("another-secret", SIGNING_LABELS.resetLink, "a".repeat(56)), type: "recovery" })).status, 400)
    assert.equal(upstream.calls.length, reachedBefore)
    assert.equal((await post("/auth/v1/token?grant_type=password", { email: `${"x".repeat(300)}@example.com`, password: "x" })).status, 400)
    assert.equal((await post("/auth/v1/token?grant_type=password", { phone: "+15550100", password: "x" })).status, 400)
    assert.equal((await post("/auth/v1/token?grant_type=password", "not json")).status, 400)
    assert.equal((await post("/auth/v1/token?grant_type=password", { email: "a@b.c", password: "x".repeat(70 * 1024) })).status, 413)
    // A short code (with or without an email) never reaches the sign-in service: only the circle's long links do.
    const before = upstream.calls.length
    assert.equal((await post("/auth/v1/verify", { email: "mara@example.com", token: "123456", type: "magiclink" })).status, 400)
    assert.equal((await post("/auth/v1/verify", { token: "123456", token_hash: signed, type: "recovery" })).status, 400)
    assert.equal(upstream.calls.length, before)
  })

  await test("a signed-in writer can change only their password straight through the gateway", async () => {
    const upstream = recordingFetch(() => Response.json({ ok: true }))
    const options = { upstream: "http://auth:9999", anonKey: ANON, visitor: "1.2.3.4", fetch: upstream.fetch }
    const put = (body: unknown) =>
      authGateway(gatewayRequest("/auth/v1/user", { method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer writer-token" }, body: JSON.stringify(body) }), options)
    // An email change skips the circle's password check, and account details belong to the circle.
    assert.equal((await put({ email: "someone-else@example.com" })).status, 403)
    assert.equal((await put({ password: "new-password", email: "someone-else@example.com" })).status, 403)
    assert.equal((await put({ data: { handle: "owner" } })).status, 403)
    assert.equal((await put({ phone: "+15550100" })).status, 403)
    assert.equal(upstream.calls.length, 0)
    assert.equal((await put({ password: "new-password" })).status, 200)
    assert.deepEqual(await upstream.calls[0].json(), { password: "new-password" })
    assert.equal(upstream.calls[0].headers.get("authorization"), "Bearer writer-token")
  })

  await test("responses carry the security headers, and pages their policy", async () => {
    const server = createServer((request, response) => {
      secureResponse(request, response, false)
      if (request.url === "/page") {
        response.setHeader("content-type", "text/html; charset=utf-8")
        response.end("<!doctype html>")
      } else if (request.url === "/listed") {
        // Next sets some headers as lists.
        response.setHeader("content-type", ["text/html; charset=utf-8"])
        response.end("<!doctype html>")
      } else if (request.url === "/data") {
        response.writeHead(200, { "Content-Type": "application/json" })
        response.end("{}")
      } else {
        response.writeHead(200, ["content-type", "text/html", "x-powered-by", "Next.js"])
        response.end("<p>")
      }
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as AddressInfo
    const get = (path: string, headers: Record<string, string> = {}) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        const request = httpRequest({ host: "127.0.0.1", port, path, headers }, (response) => {
          response.resume()
          resolve(response)
        })
        request.on("error", reject)
        request.end()
      })
    try {
      const page = await get("/page", { "x-forwarded-proto": "https", "x-forwarded-host": "our-circle.up.railway.app" })
      assert.ok(String(page.headers["content-security-policy"]).includes("connect-src 'self' wss://our-circle.up.railway.app;"))
      assert.equal(page.headers["strict-transport-security"], "max-age=31536000")
      assert.equal(page.headers["x-robots-tag"], "noindex, nofollow")
      assert.ok(String((await get("/listed")).headers["content-security-policy"]).includes("frame-ancestors 'none'"))
      const data = await get("/data")
      assert.equal(data.headers["content-security-policy"], undefined)
      assert.equal(data.headers["x-content-type-options"], "nosniff")
      assert.equal(data.headers["strict-transport-security"], undefined)
      const raw = await get("/raw")
      assert.ok(String(raw.headers["content-security-policy"]).includes("connect-src 'self' ws://127.0.0.1:"))
    } finally {
      server.close()
    }
  })

  await test("the visitor's address is what this deployment's proxy says, never what the visitor claims", () => {
    const from = (remoteAddress: string, headers: Record<string, string>) => ({ socket: { remoteAddress }, headers }) as unknown as IncomingMessage
    // Railway's edge sets X-Real-IP in place of the visitor's own.
    assert.equal(visitorIp(from("10.1.2.3", { "x-real-ip": "203.0.113.9", "x-forwarded-for": "6.6.6.6" }), "railway"), "203.0.113.9")
    // Behind a web server on this machine or a private network: the last X-Forwarded-For entry.
    assert.equal(visitorIp(from("::ffff:172.18.0.1", { "x-forwarded-for": "6.6.6.6, 203.0.113.9" }), "compose"), "203.0.113.9")
    // Straight to the port from outside: the connection's own address.
    assert.equal(visitorIp(from("198.51.100.7", { "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.6" }), "server"), "198.51.100.7")
    assert.equal(platformOf({ RAILWAY_PUBLIC_DOMAIN: "x.up.railway.app" }), "railway")
    assert.equal(platformOf({ ASCRIVIA_PLATFORM: "compose" }), "compose")
    assert.equal(platformOf({}), "server")
  })

  await test("email goes through Resend with the circle's own address, and refusals say what to do", async () => {
    assert.equal(fromHeader("circle@example.com", 'Mara "Vale" on Ascrivia'), '"Mara Vale on Ascrivia" <circle@example.com>')
    assert.equal(fromHeader("Our circle <circle@example.com>", "Ascrivia"), '"Ascrivia" <circle@example.com>')
    assert.equal(fromHeader("Our circle <circle@example.com>"), "Our circle <circle@example.com>")
    assert.match(resendProblem(403, "This API key is not authorized to send emails from example.com"), /^This Resend API key can only send from a different domain, not example\.com\./)
    assert.match(resendProblem(403, "The gmail.com domain is not verified."), /can't send from a gmail\.com address/)
    assert.match(resendProblem(401, ""), /starts with re_/)
    assert.equal(resendProblem(422, "Invalid `to` field."), "Resend refused it (422: Invalid `to` field.).")

    const realFetch = globalThis.fetch
    const resend = recordingFetch(() => Response.json({ id: "email_1" }))
    globalThis.fetch = resend.fetch
    try {
      delete process.env.RESEND_API_KEY
      delete process.env.EMAIL_FROM
      assert.deepEqual(await sendMail({ to: "a@example.com", subject: "s", text: "t" }), { sent: false, reason: "Email isn't set up for this circle yet." })
      assert.equal(resend.calls.length, 0)
      process.env.RESEND_API_KEY = "re_test"
      process.env.EMAIL_FROM = "circle@example.com"
      const sent = await sendMail({ to: "a@example.com", subject: "New chapter", text: "Hello", replyTo: "mara@example.com", fromName: "Mara on Ascrivia" })
      assert.deepEqual(sent, { sent: true, id: "email_1" })
      const call = resend.calls[0]
      assert.equal(call.url, "https://api.resend.com/emails")
      assert.equal(call.headers.get("authorization"), "Bearer re_test")
      assert.deepEqual(await call.json(), { from: '"Mara on Ascrivia" <circle@example.com>', to: ["a@example.com"], subject: "New chapter", text: "Hello", reply_to: "mara@example.com" })
      globalThis.fetch = recordingFetch(() => Response.json({ message: "API key is invalid" }, { status: 400 })).fetch
      const refused = await sendMail({ to: "a@example.com", subject: "s", text: "t" })
      assert.equal(refused.sent, false)
      assert.equal(refused.status, 400)
      assert.match(refused.reason ?? "", /didn't accept this API key/)
    } finally {
      globalThis.fetch = realFetch
      restoreEnv()
    }
  })

  await test("secrets kept in the database are sealed: they open for this server alone, and any change is noticed", async () => {
    const { sealJson, openJson } = await import("../lib/server/crypto")
    const key = deriveSecret("email-config", SECRET)
    const sealed = sealJson(key, { apiKey: "re_secret_key_1234" }, "ctx")
    assert.match(sealed, /^v1\.[\w-]+\.[\w-]+$/)
    assert.ok(!sealed.includes("re_secret"), "the key is not readable in what's stored")
    assert.deepEqual(openJson(key, sealed, "ctx"), { apiKey: "re_secret_key_1234" })
    assert.notEqual(sealJson(key, { a: 1 }, "ctx"), sealJson(key, { a: 1 }, "ctx"), "a new nonce every time")
    assert.throws(() => openJson(key, sealed, "another purpose"), "tied to what it was sealed for")
    assert.throws(() => openJson(deriveSecret("email-config", "another-jwt-secret-another-jwt-secret"), sealed, "ctx"), "another circle's secret can't open it")
    assert.throws(() => openJson(deriveSecret("spare-keys", SECRET), sealed, "ctx"), "nor can a key made for another use")
    const [version, iv, data] = sealed.split(".")
    const flipped = Buffer.from(data, "base64url")
    flipped[0] ^= 1
    assert.throws(() => openJson(key, [version, iv, flipped.toString("base64url")].join("."), "ctx"), "a changed value doesn't open")
    assert.throws(() => openJson(key, "nonsense", "ctx"))
    assert.throws(() => sealJson("", {}, "ctx"), /JWT_SECRET/)
  })

  await test("the circle sends with the email saved in the app first, then the server's own, and the key is never shown", async () => {
    const { clearEmailConfig, EMAIL_CONFIG_ID, emailStatus, resolveMailer, saveEmailConfig } = await import("../lib/server/email-settings")
    const { createMemoryDb } = await import("../lib/cloud/local-db")
    const db = createMemoryDb()
    const keyHex = deriveSecret("email-config", SECRET)
    const env = { RESEND_API_KEY: "re_from_the_server", EMAIL_FROM: "server@example.com" }

    // Nothing saved: the server's own settings, and with those missing (or only half there), no email.
    assert.deepEqual(await resolveMailer({ db, keyHex, env }), { config: { apiKey: "re_from_the_server", from: "server@example.com" }, source: "environment" })
    assert.equal(await resolveMailer({ db, keyHex, env: {} }), null)
    assert.equal(await resolveMailer({ db, keyHex, env: { RESEND_API_KEY: "re_only_a_key" } }), null)
    assert.equal((await emailStatus({ db, keyHex, env: {} })).connected, false)

    // Saved in the app: that comes first, even with the server's settings there.
    await saveEmailConfig(db, keyHex, { apiKey: "re_saved_key_1a2b", from: "Our circle <circle@example.com>" }, "usr_1")
    assert.deepEqual(await resolveMailer({ db, keyHex, env }), { config: { apiKey: "re_saved_key_1a2b", from: "Our circle <circle@example.com>" }, source: "app" })
    assert.deepEqual(await resolveMailer({ db, keyHex, env: {} }), { config: { apiKey: "re_saved_key_1a2b", from: "Our circle <circle@example.com>" }, source: "app" })

    // The database holds it sealed, and the status the owner's browser gets has only the last four characters.
    assert.ok(!JSON.stringify(await db.get("accountSecrets", EMAIL_CONFIG_ID)).includes("re_saved_key"))
    const status = await emailStatus({ db, keyHex, env })
    assert.deepEqual(status, { connected: true, source: "app", from: "Our circle <circle@example.com>", keyEnding: "1a2b", unreadable: false, serverHasEmail: true })
    assert.ok(!JSON.stringify(status).includes("re_saved"))

    // A replaced JWT_SECRET can't open it: the server's settings take over, and the owner is told.
    const replaced = deriveSecret("email-config", "a-replaced-jwt-secret-a-replaced-jwt-secret")
    assert.equal((await resolveMailer({ db, keyHex: replaced, env }))?.source, "environment")
    assert.deepEqual(await emailStatus({ db, keyHex: replaced, env: {} }), { connected: false, source: null, from: null, keyEnding: null, unreadable: true, serverHasEmail: false })
    // No database to look in (or no secret): only the server's.
    assert.equal((await resolveMailer({ db: null, keyHex, env }))?.source, "environment")
    assert.equal((await resolveMailer({ db, keyHex: "", env }))?.source, "environment")

    // Disconnecting forgets the saved key; the server's own come back.
    await clearEmailConfig(db)
    assert.equal((await resolveMailer({ db, keyHex, env }))?.source, "environment")
    assert.equal(await resolveMailer({ db, keyHex, env: {} }), null)
  })

  await test("what's typed into Settings → Email is checked before Resend is asked", async () => {
    const { checkEmailInput, parseFromAddress } = await import("../lib/server/email-settings")
    const good = checkEmailInput({ apiKey: "  re_abcdefghijkl  ", from: " Our circle <Circle@YourDomain.com> " })
    assert.deepEqual(good, { ok: true, config: { apiKey: "re_abcdefghijkl", from: "Our circle <Circle@YourDomain.com>" } })
    assert.deepEqual(checkEmailInput({ apiKey: "re_abcdefghijkl", from: "circle@yourdomain.com" }).ok, true)
    const problem = (input: unknown) => {
      const checked = checkEmailInput(input)
      assert.equal(checked.ok, false)
      return checked.ok ? "" : checked.message
    }
    assert.match(problem({ from: "circle@yourdomain.com" }), /Paste your Resend API key/)
    assert.match(problem({ apiKey: "abcdefghijklmnop", from: "circle@yourdomain.com" }), /start with re_/)
    assert.match(problem({ apiKey: "re_abc def ghijkl", from: "circle@yourdomain.com" }), /start with re_/)
    assert.match(problem({ apiKey: "re_abcdefghijkl" }), /address the circle's email should come from/)
    assert.match(problem({ apiKey: "re_abcdefghijkl", from: "not an email" }), /doesn't look like an email address/)
    assert.match(problem({ apiKey: "re_abcdefghijkl", from: "circle@gmail.com" }), /can't send from a gmail\.com address/)
    assert.match(problem({ apiKey: "re_abcdefghijkl", from: "circle@yourdomain.com\nBcc: someone@else.com" }), /doesn't look like an email address/, "a line break could add a mail header")
    assert.equal(parseFromAddress("Name <a@b.co>")?.address, "a@b.co")
    assert.equal(parseFromAddress("<a@b.co>")?.name, null)
  })

  await test("Railway's pages for the app service are built from the ids Railway sets, and only there", async () => {
    const { railwayLinks } = await import("../lib/server/railway-links")
    assert.equal(railwayLinks({}), null)
    assert.equal(railwayLinks({ RAILWAY_PROJECT_ID: "p1", RAILWAY_SERVICE_ID: "s1" }), null, "needs all three")
    assert.deepEqual(railwayLinks({ RAILWAY_PROJECT_ID: "p1", RAILWAY_SERVICE_ID: "s1", RAILWAY_ENVIRONMENT_ID: "e1" }), {
      settingsUrl: "https://railway.com/project/p1/service/s1/settings?environmentId=e1",
      variablesUrl: "https://railway.com/project/p1/service/s1/variables?environmentId=e1",
      projectUrl: "https://railway.com/project/p1?environmentId=e1",
      tokensUrl: "https://railway.com/project/p1/settings/tokens?environmentId=e1",
    })
  })

  await test("an invite link can be emailed once, to one address, only while it works and only when the circle has email", async () => {
    const { emailInvite } = await import("../lib/server/invite-email")
    const { createMemoryDb } = await import("../lib/cloud/local-db")
    const db = createMemoryDb()
    await db.put("users", { id: "usr_1", displayName: "Mara Vale", handle: "mara" } as never)
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const invite = { createdBy: "usr_1", createdAt: new Date().toISOString(), expiresAt: future, maxUses: 1, uses: 0, revokedAt: null, revision: 1 }
    await db.put("groupInvites", { id: "code_live", ...invite } as never)
    await db.put("groupInvites", { id: "code_taken_back", ...invite, revokedAt: new Date().toISOString() } as never)
    await db.put("groupInvites", { id: "code_used_up", ...invite, uses: 1 } as never)
    const sent: { to: string | string[]; subject: string; text: string; fromName?: string }[] = []
    const deps = (available: boolean, result: { sent: boolean; reason?: string } = { sent: true }) => ({
      db,
      base: "https://write.example.com/",
      emailAvailable: async () => available,
      send: async (message: (typeof sent)[number]) => {
        sent.push(message)
        return result
      },
    })

    assert.deepEqual(await emailInvite(deps(true) as never, "usr_1", { code: "code_live", to: " Friend@Example.com " }), { ok: true })
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, "friend@example.com")
    assert.equal(sent[0].subject, "Mara Vale invited you to Our circle")
    assert.match(sent[0].text, /https:\/\/write\.example\.com\/join\/code_live\b/)
    assert.equal(sent[0].fromName, "Our circle")

    const refused = async (input: Record<string, unknown>, available = true, result?: { sent: boolean; reason?: string }) => {
      const outcome = await emailInvite(deps(available, result) as never, "usr_1", input)
      assert.equal(outcome.ok, false)
      return outcome as { ok: false; status: number; message: string }
    }
    assert.equal((await refused({ code: "code_live", to: "nope" })).status, 400)
    assert.equal((await refused({ code: "code_live", to: "a@b.co" }, false)).status, 409)
    assert.match((await refused({ code: "code_live", to: "a@b.co" }, false)).message, /Copy the link/)
    assert.equal((await refused({ code: "nothing", to: "a@b.co" })).status, 404)
    assert.equal((await refused({ code: "code_taken_back", to: "a@b.co" })).status, 409)
    assert.equal((await refused({ code: "code_used_up", to: "a@b.co" })).status, 409)
    assert.equal(sent.length, 1, "nothing was sent for any of those")
    const failed = await refused({ code: "code_live", to: "a@b.co" }, true, { sent: false, reason: "Resend didn't accept this API key." })
    assert.equal(failed.status, 502)
    assert.equal(failed.message, "Resend didn't accept this API key.")
  })

  await test("the scheduler's five-minute work lines up with the clock", () => {
    assert.ok(cronMatches("*/5 * * * *", new Date(Date.UTC(2026, 9, 21, 12, 35))))
    assert.ok(!cronMatches("*/5 * * * *", new Date(Date.UTC(2026, 9, 21, 12, 36))))
    assert.ok(cronMatches("45 2,14 * * *", new Date(Date.UTC(2026, 9, 21, 14, 45))))
    assert.ok(!cronMatches("45 2,14 * * *", new Date(Date.UTC(2026, 9, 21, 13, 45))))
    assert.ok(!cronMatches("not cron", new Date()))
  })

  await test("a rate limit lets a few through, then waits out its window", () => {
    const tooMany = slidingWindow(2, 1000)
    assert.equal(tooMany("a", 0), false)
    assert.equal(tooMany("a", 10), false)
    assert.equal(tooMany("a", 20), true)
    assert.equal(tooMany("b", 20), false)
    assert.equal(tooMany("a", 1005), false)
  })

  await test("the database is reached without TLS only on a private network, through one shared pool", async () => {
    for (const url of [
      "postgres://postgres:pw@db:5432/postgres",
      "postgres://postgres:pw@localhost:5432/postgres",
      "postgres://postgres:pw@127.0.0.1:55432/postgres",
      "postgres://postgres:pw@[::1]:5432/postgres",
      "postgres://postgres:pw@db.railway.internal:5432/postgres",
      "postgres://postgres:pw@db.example.com:5432/postgres?sslmode=disable",
    ]) {
      assert.equal(isPrivateDatabase(url), true, url)
    }
    for (const url of ["postgres://postgres:pw@db.example.com:5432/postgres", "postgres://u:pw@aws-0.pooler.supabase.com:6543/postgres", "postgres://u:pw@railway.internal.example.com/x"]) {
      assert.equal(isPrivateDatabase(url), false, url)
    }
    try {
      delete process.env.DATABASE_URL
      assert.throws(() => sharedSql(), /DATABASE_URL is missing/)
      // Nothing connects until the first query, so these never reach a database.
      process.env.DATABASE_URL = "postgres://postgres:pw@127.0.0.1:1/postgres"
      const pool = sharedSql()
      assert.equal(sharedSql(), pool, "every caller shares one pool")
      assert.equal(pool.options.max, 5)
      assert.equal(pool.options.ssl, false)
      process.env.DATABASE_URL = "postgres://postgres:pw@127.0.0.1:2/postgres"
      assert.notEqual(sharedSql(), pool, "a new address gets a new pool")
      await closeSharedSql()
    } finally {
      restoreEnv()
    }
  })

  await test("the health check holds Railway back while the database updates, and after a failed update", async () => {
    const status = async () => (await health.GET()).status
    try {
      setStartup(null)
      assert.equal(await status(), 200)
      setStartup({ state: "migrating" })
      assert.equal(await status(), 503)
      setStartup({ state: "failed", firstInstall: false, problem: "migration_failed" })
      assert.equal(await status(), 503)
      // A brand-new circle that couldn't finish goes live, so the setup page can explain.
      setStartup({ state: "failed", firstInstall: true, problem: "wrong_password" })
      assert.equal(await status(), 200)
      setStartup({ state: "ready" })
      assert.equal(await status(), 200)
    } finally {
      setStartup(null)
    }
  })

  await test("/api/setup says whether the circle needs an owner, and nothing once it has one or while it's starting", async () => {
    const setupRoute = await import("../app/api/setup/route")
    const { forgetSetupCheck } = await import("../lib/server/startup")
    // A stand-in for the sign-in service: healthy, and with or without accounts.
    let accounts: { id: string }[] = []
    const auth = createServer((request, response) => {
      if (request.url === "/health") {
        response.writeHead(200, { "content-type": "application/json" })
        return void response.end("{}")
      }
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ users: accounts, aud: "authenticated" }))
    })
    await new Promise<void>((resolve) => auth.listen(0, "127.0.0.1", resolve))
    const asked = async () => {
      forgetSetupCheck()
      const response = await setupRoute.GET()
      const text = await response.text()
      return { text, body: JSON.parse(text) as { ready: boolean; needsOwner: boolean } }
    }
    try {
      process.env.JWT_SECRET = SECRET
      process.env.DATABASE_URL = "postgres://postgres:pw@127.0.0.1:1/postgres"
      process.env.SUPABASE_AUTH_URL = `http://127.0.0.1:${(auth.address() as AddressInfo).port}`
      const first = await asked()
      assert.equal(first.body.ready, true)
      assert.equal(first.body.needsOwner, true)
      assert.ok(!first.text.includes(SECRET), "the answer never holds a secret")

      accounts = [{ id: "00000000-0000-4000-8000-000000000001" }]
      const owned = await asked()
      assert.equal(owned.body.needsOwner, false)

      // Nor while the database is still being brought up to date.
      accounts = []
      setStartup({ state: "migrating" })
      const starting = await asked()
      assert.equal(starting.body.ready, false)
      assert.equal(starting.body.needsOwner, false)
    } finally {
      setStartup(null)
      forgetSetupCheck()
      restoreEnv()
      auth.close()
    }
  })

  await test("a writing room's door answers what isn't a room, or a server without a secret, plainly (npm run test:collab has the rest)", async () => {
    const answer = async (rooms: ReturnType<typeof attachRooms>, url: string) => {
      const socket = new PassThrough()
      let written = ""
      socket.on("data", (chunk: Buffer) => (written += chunk.toString()))
      const headers = { host: "circle.example", origin: "https://circle.example", upgrade: "websocket" }
      rooms.upgrade({ url, headers } as unknown as IncomingMessage, socket, Buffer.alloc(0))
      await new Promise((resolve) => setTimeout(resolve, 20))
      return written.split("\r\n")[0]
    }
    const store = memoryRoomStore()
    const rooms = attachRooms({ secret: "s", appUrl: "", allowedOrigins: [], store })
    assert.equal(await answer(rooms, "/collab/"), "HTTP/1.1 404 Not Found")
    assert.equal(await answer(rooms, "/collab/a/b"), "HTTP/1.1 404 Not Found")
    const unset = attachRooms({ secret: "", appUrl: "", allowedOrigins: [], store })
    assert.equal(await answer(unset, "/collab/p_1?ticket=x"), "HTTP/1.1 503 Service Unavailable")
    // The app's routes reach the rooms through globalThis (lib/server/room-registry.ts).
    setRoomRegistry(rooms)
    assert.equal(roomRegistry(), rooms)
    assert.deepEqual({ ...roomRegistry()!.stats(), since: "" }, { rooms: 0, writers: 0, bytesIn: 0, bytesOut: 0, since: "" })
    await roomRegistry()!.forget(["p_1"])
    setRoomRegistry(null)
    await rooms.shutdown()
    await unset.shutdown()
    // Closed for a restart: no room opens.
    assert.equal(await answer(rooms, "/collab/p_1?ticket=x"), "HTTP/1.1 503 Service Unavailable")
  })

  const failed = results.filter((result) => result.error)
  for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
