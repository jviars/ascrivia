// The circle's server: one Node process for the whole app, on Railway, in docker compose, or on your own
// machine (`npm run dev`). Next.js serves the pages and the app's routes; in front of it this server
//
//   - passes /auth/v1/* to the circle's sign-in service (server/auth-gateway.ts),
//   - opens writing rooms on /collab/<projectId> WebSockets (server/rooms),
//   - puts the security headers on every response (lib/server/security-headers.ts),
//   - brings the database up to date as it starts (scripts/migrate.mjs; /api/health answers 503 until
//     it's done, so Railway keeps the previous deployment serving),
//   - and runs the background work every few minutes (server/scheduler.ts).
//
// Writing rooms live in this process's memory, so a circle runs exactly one copy of this server.
//
//   PORT                  where to listen (Railway sets it; 3000 in development)
//   APP_URL               the circle's public address (Railway: https://${{RAILWAY_PUBLIC_DOMAIN}})
//   JWT_SECRET            the one secret: keys, sign-in checks and every other signing secret
//   DATABASE_URL          the circle's Postgres
//   SUPABASE_AUTH_URL     the sign-in service on the private network
//   ASCRIVIA_SETUP_CODE   the code that sets up a new circle (the Railway template makes one); without
//                         it, one is made from JWT_SECRET. A circle with no owner prints the setup link
//                         with it as the server starts (lib/server/setup-code.ts)
//   ASCRIVIA_SCHEDULER    "off": no background work in this process
//
// Built for production by scripts/build-server.mjs into dist/server.mjs; `npm run dev` runs this file.

import "./server/load-env"
import { EventEmitter } from "node:events"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import next from "next"
import { createPostgresDb } from "./lib/cloud/postgres-db"
import { closeSharedSql, sharedSql } from "./lib/server/postgres"
import { describeRecovery } from "./lib/server/recovery"
import { setRoomRegistry } from "./lib/server/room-registry"
import { announceSetup } from "./lib/server/setup-code"
import { anonKey, AUTH_PREFIX, authServiceUrl, collabTicketSecret, getAuthAdmin, platformOf, serverSigningSecret } from "./lib/server/stack"
import { setStartup, startup } from "./lib/server/startup"
import { siteUrl } from "./lib/site-address"
import { authGateway } from "./server/auth-gateway"
import { pathOf, sendWebResponse, toWebRequest } from "./server/http"
import { migrate, migrateScript } from "./server/migrations"
import { attachRooms, memoryRoomStore, postgresRoomStore } from "./server/rooms"
import { appTasks, hostingTask, maintenanceTask, outboxTask, railwayTask, startScheduler } from "./server/scheduler"
import { secureResponse } from "./server/security"
import { createSignInGuard } from "./server/sign-in-guard"
import { visitorIp } from "./server/visitor"

const dev = process.env.NODE_ENV !== "production"
const port = Number(process.env.PORT || 3000)
const platform = platformOf()
const databaseUrl = process.env.DATABASE_URL?.trim() ?? ""

// Next attaches its own WebSocket listener (hot reloading in development) to this stand-in rather than
// the real server, so it never sees a room's upgrade; the server hands it the rest.
const nextUpgrades = new EventEmitter()
const app = next({ dev, dir: process.cwd(), hostname: "localhost", port, httpServer: nextUpgrades as unknown as Server })
const handle = app.getRequestHandler()
const guard = createSignInGuard()

async function serveAuth(request: IncomingMessage, response: ServerResponse, visitor: string) {
  let key: string
  try {
    key = anonKey()
  } catch {
    response.writeHead(503, { "content-type": "application/json" })
    response.end(JSON.stringify({ code: 503, error_code: "unavailable", message: "Sign-in isn't set up on this server yet." }))
    return
  }
  const answer = await authGateway(toWebRequest(request), { upstream: authServiceUrl(), anonKey: key, visitor, guard })
  await sendWebResponse(answer, response)
}

async function serve(request: IncomingMessage, response: ServerResponse) {
  // The visitor's address as the proxy in front gave it, in place of anything the visitor sent; the
  // app's routes read it from here for their rate limits (lib/server/rate-limit.ts).
  const visitor = visitorIp(request, platform)
  request.headers["x-real-ip"] = visitor
  secureResponse(request, response, dev)
  const path = pathOf(request.url)
  if (path === AUTH_PREFIX || path.startsWith(`${AUTH_PREFIX}/`)) return serveAuth(request, response, visitor)
  await handle(request, response)
}

async function main() {
  // Until the database is up to date, /api/health says so, from the first request on.
  if (databaseUrl) setStartup({ state: "migrating" })
  await app.prepare()

  // Rooms keep what's typed in the circle's database; without one (a quick look at the app with no
  // database), in memory until the server stops. An address that can't be read is the setup page's
  // to explain (the database update reports it), not a reason for the server not to start.
  const roomStore = (() => {
    if (!databaseUrl) return memoryRoomStore()
    try {
      return postgresRoomStore(databaseUrl)
    } catch (error) {
      console.error("Writing rooms can't use DATABASE_URL, so they keep what's typed in memory only:", error instanceof Error ? error.message : error)
      return memoryRoomStore()
    }
  })()
  const rooms = attachRooms({
    secret: collabTicketSecret(),
    appUrl: siteUrl(),
    allowedOrigins: (process.env.COLLAB_ALLOWED_ORIGINS ?? "").split(",").map((entry) => entry.trim()).filter(Boolean),
    store: roomStore,
  })
  setRoomRegistry(rooms)

  const server = createServer((request, response) => {
    serve(request, response).catch((error: unknown) => {
      console.error("Ascrivia couldn't answer a request:", error)
      if (!response.headersSent) {
        response.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
        response.end("Something went wrong. Try again in a moment.")
      } else response.destroy()
    })
  })

  server.on("upgrade", (request: IncomingMessage, socket, head: Buffer) => {
    const path = pathOf(request.url)
    if (path === "/collab" || path.startsWith("/collab/")) return rooms.upgrade(request, socket, head)
    // In development, Next's hot reloading; nothing else upgrades.
    if (dev && nextUpgrades.listenerCount("upgrade") > 0) return void nextUpgrades.emit("upgrade", request, socket, head)
    socket.destroy()
  })

  // No address: every interface, IPv6 and IPv4 alike where the system has both (Railway's private
  // network is IPv6), and IPv4 alone where it doesn't.
  server.listen(port, () => {
    console.log(`Ascrivia listening on port ${port}${dev ? " (development)" : ""}${siteUrl() ? `, at ${siteUrl()}` : ""}`)
  })

  let stopScheduler: (() => void) | null = null
  void (async () => {
    const script = migrateScript()
    if (!databaseUrl || !script) {
      setStartup(null)
      console.log(databaseUrl ? "Startup: the database update script is missing, so nothing was updated." : "Startup: no DATABASE_URL, so there's no database to update.")
      return
    }
    await migrate(script)
    const state = startup()
    if (state?.state !== "ready") return
    // If the server was started with a recovery code, say so (never the code), for whoever is watching the log.
    void describeRecovery(createPostgresDb(sharedSql()))
      .then((line) => line && console.log(line))
      .catch(() => undefined)
    // A circle with no owner yet: one line with the link to set it up, setup code and all, for whoever
    // can read the log (the same people who can see the project's variables). Nothing once it has one.
    void announceSetup({
      base: siteUrl() || `http://localhost:${port}`,
      // The same look at the sign-in service that /api/setup takes.
      hasAccount: async () => {
        const { data, error } = await getAuthAdmin().auth.admin.listUsers({ page: 1, perPage: 1 })
        if (error) throw error
        return data.users.length > 0
      },
    })
    const secret = serverSigningSecret()
    if (process.env.ASCRIVIA_SCHEDULER === "off" || !secret) {
      console.log("Background work: off in this process.")
      return
    }
    // What the circle costs is Railway's to say, so its checks run only there.
    stopScheduler = startScheduler([
      maintenanceTask(port, secret),
      outboxTask(port, secret),
      ...appTasks(port, secret),
      ...(platform === "railway" ? [hostingTask(port, secret), railwayTask(port, secret)] : []),
    ])
  })()

  let stopping = false
  const shutdown = async (signal: string) => {
    if (stopping) return
    stopping = true
    console.log(`${signal} received, shutting down.`)
    // Whatever is still going after a few seconds is let go: Railway stops the process soon after anyway.
    setTimeout(() => process.exit(0), 8_000).unref()
    stopScheduler?.()
    // No new connections; requests already under way get to finish.
    const closed = new Promise<void>((resolve) => server.close(() => resolve()))
    server.closeIdleConnections()
    // Rooms keep what's been typed, then let their writers go.
    await rooms.shutdown().catch((error: unknown) => console.error("The writing rooms didn't close cleanly:", error))
    setRoomRegistry(null)
    await roomStore.close().catch(() => {})
    // In development, Next's hot-reloading sockets would hold the server open; closing Next ends them.
    if (dev) await app.close().catch(() => {})
    await closed
    // Every request is done with the database; let its connections go.
    await closeSharedSql().catch(() => {})
    process.exit(0)
  }
  process.on("SIGTERM", () => void shutdown("SIGTERM"))
  process.on("SIGINT", () => void shutdown("SIGINT"))
}

main().catch((error: unknown) => {
  console.error("Ascrivia couldn't start:", error)
  process.exit(1)
})
