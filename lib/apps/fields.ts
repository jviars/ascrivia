// Checking what was typed into an app's form against the fields the registry declares (lib/apps/registry.ts),
// and turning what's saved back into what a browser may see. Both sides use it: the server to decide what
// is kept, the tests to say what a form accepts. Secrets are never returned: a field of type "secret"
// comes back as whether it's set and its last four characters, or just whether it's set when the registry
// says `hint: false` (a passphrase, where four characters would be a third of it).
//
// No "server-only" and no Node-only imports, so the tests and the browser can reach it.

import type { FieldDef } from "./registry"

export type FieldValue = string | number | string[]
export type FieldValues = Record<string, FieldValue>

/** What a browser is shown in place of a secret: that it's saved, and which one. */
export interface SecretView {
  set: boolean
  ending: string | null
}

export type FieldView = FieldValue | SecretView | null

const DEFAULT_LONGEST = 200
const SECRET_LONGEST = 500

/** The last four characters of a secret, enough to tell which one is saved. Not for short ones, where it would give half away. */
export const endingOf = (secret: string): string | null => (secret.length >= 12 ? secret.slice(-4) : null)

export type FieldsCheck = { ok: true; values: FieldValues } | { ok: false; message: string }

const refuse = (message: string): FieldsCheck => ({ ok: false, message })

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

/** Whether this is a timezone the browser's own list knows ("Europe/London"). */
export function isTimezone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,60}$/.test(value)) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value })
    return true
  } catch {
    return false
  }
}

type One = { ok: true; value: FieldValue | null } | { ok: false; message: string }

function checkOne(field: FieldDef, raw: unknown): One {
  const fail = (message: string): One => ({ ok: false, message })
  const label = field.label
  switch (field.type) {
    case "text":
    case "secret":
    case "url":
    case "email": {
      if (typeof raw !== "string") return fail(`${label} should be text.`)
      const text = raw.trim()
      if (!text) return { ok: true, value: null }
      // A line break in a value ends up in a header or a URL.
      if (/[\u0000-\u001f\u007f]/.test(text)) return fail(`${label} can’t have line breaks in it.`)
      const longest = field.max ?? (field.type === "secret" ? SECRET_LONGEST : field.type === "url" ? 500 : DEFAULT_LONGEST)
      if (text.length > longest) return fail(`${label} is too long. Keep it under ${longest} characters.`)
      if (field.min && text.length < field.min) return fail(`${label} needs at least ${field.min} characters.`)
      if (field.type === "email") {
        const address = text.toLowerCase()
        return EMAIL.test(address) && address.length <= 254 ? { ok: true, value: address } : fail(`${label} doesn’t look like an email address.`)
      }
      if (field.type === "url") {
        try {
          const url = new URL(text)
          if (url.protocol !== "https:" && url.protocol !== "http:") return fail(`${label} should start with https://.`)
          if (url.username || url.password) return fail(`${label} can’t have a name or password in it. Put those in their own boxes.`)
        } catch {
          return fail(`${label} doesn’t look like a web address. It should start with https://.`)
        }
      }
      // A browser's zone this server doesn't know is no reason to refuse a save, least of all turning an app off:
      // it is kept as none, and none counts as UTC (lib/server/local-time.ts).
      if (field.key === "timezone" && !isTimezone(text)) return { ok: true, value: null }
      return { ok: true, value: text }
    }
    case "select": {
      if (typeof raw !== "string" || !raw) return { ok: true, value: null }
      return field.options?.some((option) => option.value === raw) ? { ok: true, value: raw } : fail(`Pick one of the choices for ${label}.`)
    }
    case "number": {
      if (raw === null || raw === "" || raw === undefined) return { ok: true, value: null }
      const number = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : Number.NaN
      if (!Number.isInteger(number)) return fail(`${label} should be a whole number.`)
      const low = field.min ?? 0
      const high = field.max ?? 1_000_000
      return number >= low && number <= high ? { ok: true, value: number } : fail(`${label} should be between ${low} and ${high}.`)
    }
    case "checks": {
      if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== "string")) return fail(`Pick from the choices for ${label}.`)
      const allowed = new Set(field.options?.map((option) => option.value))
      if (raw.some((entry) => !allowed.has(entry))) return fail(`Pick from the choices for ${label}.`)
      return { ok: true, value: field.options?.map((option) => option.value).filter((value) => raw.includes(value)) ?? [] }
    }
  }
}

const isBlank = (value: FieldValue | null | undefined): boolean => value === null || value === undefined || value === ""

// Nothing filled in. For ticks that includes none ticked, which is a choice for a field that isn't required.
const lacks = (field: FieldDef, value: FieldValue | null | undefined): boolean => isBlank(value) || (field.required === true && field.type === "checks" && Array.isArray(value) && value.length === 0)

/**
 * What a form sent, checked against the fields: only the declared fields are kept. A field left out
 * keeps what was saved (`existing`), which is how a secret stays when the form comes back blank; a field
 * sent blank is cleared, unless it's a secret. What neither has falls to the field's default. Anything
 * that's required and still missing is asked for, unless `partial` (saving for later, not turning on).
 */
export function checkFields(fields: FieldDef[], input: Record<string, unknown>, existing: FieldValues = {}, options: { partial?: boolean } = {}): FieldsCheck {
  const values: FieldValues = {}
  for (const field of fields) {
    const sent = Object.prototype.hasOwnProperty.call(input, field.key) ? input[field.key] : undefined
    let value: FieldValue | null | undefined
    if (sent === undefined || (field.type === "secret" && (sent === null || sent === ""))) {
      value = existing[field.key]
    } else if (sent === null) {
      value = null
    } else {
      const checked = checkOne(field, sent)
      if (!checked.ok) return refuse(checked.message)
      value = checked.value
    }
    if (isBlank(value)) value = field.default
    if (lacks(field, value)) {
      if (field.required && !options.partial) return refuse(`${field.label} is needed.`)
      if (isBlank(value)) continue
    }
    values[field.key] = value as FieldValue
  }
  return { ok: true, values }
}

/** What a browser may see of saved values: secrets as {set, ending} (ending null for a field with `hint: false`), everything else as it is, defaults filled in. */
export function viewFields(fields: FieldDef[], values: FieldValues | null): Record<string, FieldView> {
  const shown: Record<string, FieldView> = {}
  for (const field of fields) {
    const value = values?.[field.key]
    if (field.type === "secret") shown[field.key] = { set: typeof value === "string" && value !== "", ending: field.hint !== false && typeof value === "string" ? endingOf(value) : null }
    else shown[field.key] = isBlank(value) ? (field.default ?? null) : (value as FieldValue)
  }
  return shown
}

/** The fields that are required and not filled in, by label: what's left before an app can be turned on. */
export function missingFields(fields: FieldDef[], values: FieldValues | null): string[] {
  return fields.filter((field) => field.required && lacks(field, values?.[field.key] ?? field.default)).map((field) => field.label)
}
