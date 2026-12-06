// The setup code: what stops a stranger claiming a new circle before its owner opens it.
//
// A new circle on Railway gets a public *.up.railway.app address, and new certificates are published
// where scanners read them, so for a little while anyone could open /setup first and become the owner.
// Setting a circle up now takes a code that only the person who put it online can see: in the Railway
// template's ASCRIVIA_SETUP_CODE variable, in the server's log (the first thing it prints when it has
// no owner, with a link that has the code in it) and, for docker compose, from `npm run instance`.
//
// A code is twelve characters from Crockford's base32 (the alphabet the owner's spare keys use), shown
// as XXXX-XXXX-XXXX. It's compared without caring about case, spaces or dashes, with O read as 0 and
// I or L as 1, so it survives being read off a screen. Where it comes from, in order:
//
//   ASCRIVIA_SETUP_CODE   when it's set (the Railway template makes one with ${{secret(12, ...)}}),
//   otherwise             derived from JWT_SECRET under a label of its own (lib/server/stack.ts),
//                         so Docker, development and circles made before this need no new setting.
//
// scripts/setup-code.mjs repeats the derivation for `npm run instance`; the checks keep the two equal.
// The code is never returned by a route and never put in an error: /api/setup says only where it comes
// from. No "server-only" here: server.ts imports this file too, and so do the tests.

import { createHash, timingSafeEqual } from "node:crypto"
import { normalizeSpareKey } from "./spare-keys"
import { deriveSecret } from "./stack"

export const SETUP_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
export const SETUP_CODE_LENGTH = 12
// A variable shorter than this isn't a code worth having: the derived one is used instead.
const MIN_VARIABLE_LENGTH = 8

export type SetupCodeSource = "variable" | "derived"

export interface SetupCode {
  // As it's shown: XXXX-XXXX-XXXX.
  code: string
  source: SetupCodeSource
}

/** A code the way it's compared: capitals, no spaces or dashes, O as zero and I or L as one. */
export const normalizeSetupCode = (input: string): string => normalizeSpareKey(input)

/** A code the way it's shown: groups of four, like 7K4M-PQ2X-9DRF. */
export const formatSetupCode = (input: string): string => normalizeSetupCode(input).replace(/(.{4})(?=.)/g, "$1-")

/** The code made from JWT_SECRET, or empty without one. */
export function derivedSetupCode(secret: string): string {
  const bytes = Buffer.from(deriveSecret("setup-code", secret), "hex")
  // 256 is a multiple of 32, so taking each byte mod 32 favours no character.
  return bytes.length === 0 ? "" : formatSetupCode(Array.from(bytes.subarray(0, SETUP_CODE_LENGTH), (byte) => SETUP_CODE_ALPHABET[byte % 32]).join(""))
}

/** Whether ASCRIVIA_SETUP_CODE is set but too short to use. */
export const variableTooShort = (env: Record<string, string | undefined> = process.env): boolean => {
  const set = env.ASCRIVIA_SETUP_CODE?.trim()
  return Boolean(set) && normalizeSetupCode(set!).length < MIN_VARIABLE_LENGTH
}

/** This circle's setup code and where it comes from, or null when the server has neither a variable nor JWT_SECRET. */
export function setupCode(env: Record<string, string | undefined> = process.env): SetupCode | null {
  const variable = normalizeSetupCode(env.ASCRIVIA_SETUP_CODE ?? "")
  if (variable.length >= MIN_VARIABLE_LENGTH) return { code: formatSetupCode(variable), source: "variable" }
  const derived = derivedSetupCode(env.JWT_SECRET ?? "")
  return derived ? { code: derived, source: "derived" } : null
}

/** Where this circle's code comes from, for the setup page's help; never the code. */
export const setupCodeSource = (env: Record<string, string | undefined> = process.env): SetupCodeSource | null => setupCode(env)?.source ?? null

const digest = (text: string) => createHash("sha256").update(text).digest()

/**
 * Whether what a visitor typed is the circle's code. Both sides are normalized, then compared in the
 * same time however much of them matches. Nothing matches an empty code.
 */
export function setupCodeMatches(given: unknown, expected: string): boolean {
  const wanted = normalizeSetupCode(expected)
  const typed = typeof given === "string" && given.length <= 200 ? normalizeSetupCode(given) : ""
  const same = timingSafeEqual(digest(typed), digest(wanted))
  return same && wanted.length > 0 && typed.length > 0
}

/** The link that opens the setup page with the code filled in; the code sits after the #, which browsers never send anywhere. */
export const setupLink = (base: string, code: string): string => `${base.replace(/\/+$/, "")}/setup#code=${code}`

export interface AnnounceSetup {
  // Whether the circle has an account yet, asked of the sign-in service the way /api/setup does. Throws when it can't say.
  hasAccount: () => Promise<boolean>
  // The circle's address (APP_URL), or where it listens when it has none.
  base: string
  env?: Record<string, string | undefined>
  log?: (line: string) => void
  // How many times to ask, and how long to wait between.
  tries?: number
  waitMs?: number
}

/**
 * At startup, once the database is up to date: when the circle has no owner yet, one line in the log
 * with the link to set it up (Railway's Deploy Logs and `docker logs` show it, to the same people who
 * can see the project's variables). Says nothing once the circle has an account.
 */
export async function announceSetup(options: AnnounceSetup): Promise<void> {
  const env = options.env ?? process.env
  const log = options.log ?? ((line: string) => console.log(line))
  const wanted = setupCode(env)
  if (!wanted) return
  const tries = options.tries ?? 6
  let asked = false
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, options.waitMs ?? 5_000))
    try {
      if (await options.hasAccount()) return
      asked = true
      break
    } catch {
      // The sign-in service may still be settling; ask again.
    }
  }
  if (!asked) {
    log("Couldn't check whether this circle has an owner yet, so its setup link isn't shown here.")
    return
  }
  if (variableTooShort(env)) log("ASCRIVIA_SETUP_CODE needs at least 8 letters or numbers, so the code made from JWT_SECRET is used instead.")
  log(`This circle has no owner yet. Set it up at ${setupLink(options.base, wanted.code)}`)
}
