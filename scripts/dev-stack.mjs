#!/usr/bin/env node
// A circle's database and sign-in service on this computer, for `npm run dev`:
//
//   npm run dev:stack          starts them (Docker), and writes what the server needs to .env.local
//   npm run dev:stack -- down  stops them, keeping what's in the database
//   npm run dev:stack -- reset stops them and deletes the database
//
// Only the db and auth services of docker-compose.yml run, as a compose project of their own named
// after this folder (so two checkouts never share one), on ports of this computer alone: 5432 and 9999
// when they're free (or ASCRIVIA_DEV_DB_PORT and ASCRIVIA_DEV_AUTH_PORT), otherwise the next free ones. The secrets are made once and kept in .env.local (DATABASE_URL, JWT_SECRET), so the
// database keeps working across restarts; the other lines in .env.local are left as they are. If
// .env.local goes missing, the database still has the old password: `-- reset` starts it over.

import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const envFile = join(root, ".env.local")
const PROJECT = `ascrivia-dev-${basename(root).toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`.slice(0, 60)
const command = process.argv[2] ?? "up"

const readEnv = () => {
  const values = {}
  if (!existsSync(envFile)) return values
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2")
  }
  return values
}

// Sets these keys in .env.local, in place where they already are, and keeps every other line.
const writeEnv = (updates) => {
  const lines = existsSync(envFile) ? readFileSync(envFile, "utf8").replace(/\n+$/, "").split("\n") : []
  const pending = new Map(Object.entries(updates))
  const next = lines.map((line) => {
    const key = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]
    if (!key || !pending.has(key)) return line
    const value = pending.get(key)
    pending.delete(key)
    return `${key}=${value}`
  })
  if (pending.size > 0) {
    if (next.length > 0 && next[next.length - 1] !== "") next.push("")
    next.push("# A circle's database and sign-in service on this computer (npm run dev:stack).")
    for (const [key, value] of pending) next.push(`${key}=${value}`)
  }
  writeFileSync(envFile, `${next.join("\n")}\n`, { mode: 0o600 })
}

const portFree = (port) =>
  new Promise((resolve) => {
    const probe = createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)))
  })

const freePort = async (preferred, from) => {
  if (await portFree(preferred)) return preferred
  for (let port = from; port < from + 200; port += 1) if (await portFree(port)) return port
  throw new Error(`No free port near ${from}.`)
}

const portOf = (url) => {
  try {
    return Number(new URL(url).port) || null
  } catch {
    return null
  }
}

const compose = (args, env) =>
  execFileSync("docker", ["compose", "-p", PROJECT, "-f", join(root, "docker-compose.yml"), "-f", join(root, "deploy/dev-stack.yml"), ...args], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...env },
  })

const current = readEnv()
const passwordFromUrl = (() => {
  try {
    return current.DATABASE_URL ? decodeURIComponent(new URL(current.DATABASE_URL).password) : ""
  } catch {
    return ""
  }
})()
// Compose wants every secret it names, even to stop.
const secrets = {
  POSTGRES_PASSWORD: passwordFromUrl || randomBytes(24).toString("hex"),
  JWT_SECRET: current.JWT_SECRET || randomBytes(32).toString("hex"),
  APP_URL: process.env.APP_URL || current.APP_URL || `http://localhost:${process.env.PORT || current.PORT || 3000}`,
}

if (command === "down" || command === "reset") {
  compose(["down", ...(command === "reset" ? ["--volumes"] : [])], { ...secrets, ASCRIVIA_DEV_DB_PORT: "5432", ASCRIVIA_DEV_AUTH_PORT: "9999" })
  console.log(command === "reset" ? "Stopped, and the database is deleted." : "Stopped. The database is kept for next time.")
  process.exit(0)
}
if (command !== "up") {
  console.error(`Unknown command "${command}". Use nothing (to start), down, or reset.`)
  process.exit(1)
}

// The ports chosen last time, if this stack still has them; otherwise free ones.
let running = ""
try {
  running = execFileSync("docker", ["compose", "-p", PROJECT, "ps", "--status", "running", "--services"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
} catch {
  // Docker isn't running: compose says so below.
}
const keep = (name, url) => (running.split("\n").includes(name) ? portOf(url) : null)
const wanted = (name) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : null)
const dbPort = keep("db", current.DATABASE_URL) ?? (await freePort(wanted("ASCRIVIA_DEV_DB_PORT") ?? portOf(current.DATABASE_URL) ?? 5432, 54329))
const authPort = keep("auth", current.SUPABASE_AUTH_URL) ?? (await freePort(wanted("ASCRIVIA_DEV_AUTH_PORT") ?? portOf(current.SUPABASE_AUTH_URL) ?? 9999, 19999))

compose(["up", "--detach", "--build", "--wait", "db", "auth"], { ...secrets, ASCRIVIA_DEV_DB_PORT: String(dbPort), ASCRIVIA_DEV_AUTH_PORT: String(authPort) })

writeEnv({
  DATABASE_URL: `postgres://postgres:${encodeURIComponent(secrets.POSTGRES_PASSWORD)}@127.0.0.1:${dbPort}/postgres`,
  SUPABASE_AUTH_URL: `http://127.0.0.1:${authPort}`,
  JWT_SECRET: secrets.JWT_SECRET,
  APP_URL: secrets.APP_URL,
})
console.log(`
The circle's database is on port ${dbPort} and its sign-in service on port ${authPort} (this computer only).
.env.local has what the server needs. Next: npm run dev, then open ${secrets.APP_URL}.
Stop them with npm run dev:stack -- down (or -- reset to delete the database too).`)
