#!/usr/bin/env node
// A whole circle on this computer, with Docker: the same three services the Railway template makes
// (docker-compose.yml; deploy/README.md explains the template).
//
//   npm run instance            start it (or update it to this checkout), then print its address
//   npm run instance -- stop    stop it; everything written stays in the database
//   npm run instance -- logs    follow what the services say
//
// The first run writes .env.instance with new secrets (the database password and JWT_SECRET). Keep
// that file: the database and every sign-in depend on them. The circle is at http://localhost:8080, on
// this computer alone; ASCRIVIA_PORT and APP_URL in .env.instance (or the environment, the first time)
// change that. (From Crewtavo's scripts/instance.mjs.)
//
// A circle with no owner yet also needs its setup code to be set up (lib/server/setup-code.ts), so
// when it's ready and waiting for one, this prints the setup link with the code in it. The server never
// gives the code out, so it's worked out here from .env.instance, the way the server does.

import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { setupCodeFor } from "./setup-code.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const envFile = join(root, ".env.instance")
const command = process.argv[2] ?? "start"

if (!["start", "stop", "logs"].includes(command)) {
  console.error(`Unknown command "${command}". Use nothing (to start), stop, or logs.`)
  process.exit(1)
}

if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
  console.error("Docker isn't running. Install Docker Desktop (https://www.docker.com/products/docker-desktop/), start it, and try again.")
  process.exit(1)
}

if (!existsSync(envFile)) {
  if (command !== "start") {
    console.log("There's no circle on this computer yet. npm run instance starts one.")
    process.exit(0)
  }
  const hex = (bytes) => randomBytes(bytes).toString("hex")
  const port = process.env.ASCRIVIA_PORT || "8080"
  writeFileSync(
    envFile,
    [
      "# Secrets for the circle on this computer (npm run instance). Keep this file: the database and",
      "# every sign-in depend on these values.",
      `POSTGRES_PASSWORD=${hex(24)}`,
      `JWT_SECRET=${hex(32)}`,
      "",
      "# The address the circle is opened at, and its port on this computer.",
      `APP_URL=${process.env.APP_URL || `http://localhost:${port}`}`,
      `ASCRIVIA_PORT=${port}`,
      "",
      "# Optional (see .env.example): email through Resend, a way back in, and a setup code of your own",
      "# (without one, the setup code is made from JWT_SECRET).",
      "# RESEND_API_KEY=",
      "# EMAIL_FROM=",
      "# ASCRIVIA_ADMIN_IDS=",
      "# ASCRIVIA_SETUP_CODE=",
      "",
    ].join("\n"),
    { mode: 0o600 },
  )
  console.log("Wrote .env.instance with new secrets. Keep it: the database is locked with them.")
}

const file = {}
for (const line of readFileSync(envFile, "utf8").split("\n")) {
  const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
  if (match) file[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2")
}
// As compose reads them: the environment first, then .env.instance.
const setting = (key) => process.env[key] || file[key] || ""
const port = setting("ASCRIVIA_PORT") || "8080"
const address = setting("APP_URL") || `http://localhost:${port}`
// The circle answers on ASCRIVIA_BIND: this computer alone unless that's changed.
const bind = setting("ASCRIVIA_BIND")
const host = !bind || bind === "0.0.0.0" || bind === "::" ? "127.0.0.1" : bind.includes(":") && !bind.startsWith("[") ? `[${bind}]` : bind

// The commit this checkout is at, for /api/health and problem reports: the image builds without .git.
const commit = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: root, encoding: "utf8" }).stdout?.trim() ?? ""

// Docker's standard builder, which is named after the current context ("desktop-linux" on Docker
// Desktop): a docker-container builder (a buildx multi-platform setup) can't load what it builds into
// Docker, so compose would hang.
// Without the build record Docker attaches to each image, an unchanged checkout builds the very same
// image again, so running this again leaves the database running instead of restarting it.
const context = spawnSync("docker", ["context", "show"], { encoding: "utf8" }).stdout?.trim() || "default"
const env = {
  ...process.env,
  BUILDX_BUILDER: process.env.BUILDX_BUILDER ?? context,
  BUILDX_NO_DEFAULT_ATTESTATIONS: process.env.BUILDX_NO_DEFAULT_ATTESTATIONS ?? "1",
  ASCRIVIA_COMMIT: process.env.ASCRIVIA_COMMIT ?? commit,
}
const compose = (...args) => spawnSync("docker", ["compose", "--env-file", envFile, ...args], { cwd: root, stdio: "inherit", env }).status ?? 1

if (command === "stop") {
  const status = compose("stop")
  if (status === 0) console.log("Stopped. Everything written is kept; npm run instance starts it again.")
  process.exit(status)
}
if (command === "logs") process.exit(compose("logs", "--follow", "--tail", "100"))

// --remove-orphans: services an older version had are stopped and removed.
if (compose("up", "--build", "--detach", "--remove-orphans") !== 0) {
  console.error("\nThe circle didn't start. What Docker said is above; npm run instance -- logs shows what the services said.")
  process.exit(1)
}

const ask = (path) =>
  fetch(`http://${host}:${port}${path}`, { signal: AbortSignal.timeout(10_000) }).then(
    async (response) => ({ ok: response.ok, body: await response.json().catch(() => null) }),
    () => ({ ok: false, body: null }),
  )

process.stdout.write("Waiting for the circle to start (the first time takes a minute or two)")
const deadline = Date.now() + 10 * 60_000
for (;;) {
  if ((await ask("/api/health")).ok) break
  if (Date.now() > deadline) {
    console.log("\nIt still isn't answering after 10 minutes. See what's happening with: npm run instance -- logs")
    process.exit(1)
  }
  process.stdout.write(".")
  await new Promise((resolve) => setTimeout(resolve, 3_000))
}

const setup = (await ask("/api/setup")).body
console.log(`\nYour circle is running at ${address}`)
if (setup?.ready && setup.needsOwner) {
  // The container reads ASCRIVIA_SETUP_CODE from .env.instance only (compose passes it no other way); JWT_SECRET it takes as compose does.
  const code = setupCodeFor({ ASCRIVIA_SETUP_CODE: file.ASCRIVIA_SETUP_CODE, JWT_SECRET: setting("JWT_SECRET") })
  console.log("Next: open this link, name your circle and make your account. Then invite your friends from Settings.")
  console.log(`\n  ${address.replace(/\/+$/, "")}/setup${code ? `#code=${code}` : ""}\n`)
  if (code) console.log("The link has your setup code in it. It makes sure only you can set up this circle. Run npm run instance again to see it again.")
} else if (!setup?.ready) console.log("It isn't ready yet: open it to see what's wrong and what to do, or see npm run instance -- logs.")
console.log("Stop it with npm run instance -- stop; everything written is kept.")
