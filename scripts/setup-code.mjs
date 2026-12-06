// The circle's setup code, worked out the way the server does (lib/server/setup-code.ts), for
// `npm run instance`, which has no way to ask the server for it: no route gives it out. It's
// ASCRIVIA_SETUP_CODE when that's set, otherwise made from JWT_SECRET (HKDF-SHA256 under the label
// "setup-code", the way lib/server/stack.ts derives every secret), twelve characters of Crockford's
// base32 shown as XXXX-XXXX-XXXX. scripts/access-check.ts keeps this and the server's in step.

import { hkdfSync } from "node:crypto"

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const MIN_VARIABLE_LENGTH = 8

// Capitals, no spaces or dashes, O as zero and I or L as one.
const normalize = (input) =>
  String(input ?? "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1")

const format = (input) => normalize(input).replace(/(.{4})(?=.)/g, "$1-")

export function derivedSetupCode(jwtSecret) {
  if (!jwtSecret) return ""
  const bytes = Buffer.from(hkdfSync("sha256", jwtSecret, "ascrivia", "setup-code", 32))
  // 256 is a multiple of 32, so taking each byte mod 32 favours no character.
  return format(Array.from(bytes.subarray(0, 12), (byte) => ALPHABET[byte % 32]).join(""))
}

/**
 * The code for a circle with these settings (ASCRIVIA_SETUP_CODE and JWT_SECRET), or "" when it has
 * neither a variable nor JWT_SECRET.
 * @param {Record<string, string | undefined>} settings
 */
export function setupCodeFor(settings) {
  const variable = normalize(settings.ASCRIVIA_SETUP_CODE)
  return variable.length >= MIN_VARIABLE_LENGTH ? format(variable) : derivedSetupCode(settings.JWT_SECRET)
}
