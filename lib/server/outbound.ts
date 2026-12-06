// The one way the server sends a request to an address the owner typed in: a chat webhook, a LanguageTool
// server, the endpoint of the storage backups go to. An address like that is chosen by a person, so
// before anything is sent it has to be somewhere the internet can reach:
//
//   - https only. Plain http is allowed for hosts ending in .railway.internal, and only when the app
//     says so (LanguageTool does; it runs in the same Railway project, on its private network).
//   - the name is looked up first, and every address it answers with must be a public one: not this
//     computer, not a private network, not link-local or the cloud metadata address, not multicast or
//     otherwise reserved. One bad answer among good ones refuses it.
//   - the connection then goes to the address that was checked, not to the name again, so a name that
//     answers differently the second time (DNS rebinding) can't slip past the check.
//   - redirects are refused, not followed: a redirect is how an allowed address would point somewhere
//     that isn't.
//   - the answer is read only up to a size limit, and the whole request has a time limit (10 seconds).
//
// Everything that says no says why in plain words, because the owner reads it. Apps use `outboundFetch`
// to send and `checkOutboundAddress` to check an address when it is saved, before anything is sent.
//
// No "server-only" here, so the tests can reach it.

import { lookup } from "node:dns/promises"
import { request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { isIP } from "node:net"

export type OutboundReason = "bad-address" | "insecure" | "blocked" | "not-found" | "redirect" | "too-large" | "timeout" | "network"

export class OutboundError extends Error {
  constructor(
    readonly reason: OutboundReason,
    message: string,
  ) {
    super(message)
    this.name = "OutboundError"
  }
}

export const DEFAULT_TIMEOUT_MS = 10_000

const seconds = (ms: number) => {
  const count = Math.max(1, Math.round(ms / 1000))
  return `${count} second${count === 1 ? "" : "s"}`
}
export const DEFAULT_MAX_BYTES = 1024 * 1024

/* ---------- which addresses are the internet's ---------------------------------------------------- */

/** The four numbers of a dotted IPv4 address, or null. */
function parseIPv4(text: string): number[] | null {
  const parts = text.split(".")
  if (parts.length !== 4) return null
  const numbers = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN))
  return numbers.every((number) => number >= 0 && number <= 255) ? numbers : null
}

/** The eight 16-bit groups of an IPv6 address (a dotted IPv4 tail counts as two), or null. */
function parseIPv6(text: string): number[] | null {
  let rest = text
  if (rest.includes("%") || !rest.includes(":")) return null
  const dotted = rest.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/)
  if (dotted) {
    const four = parseIPv4(dotted[2])
    if (!four) return null
    rest = `${dotted[1]}${((four[0] << 8) | four[1]).toString(16)}:${((four[2] << 8) | four[3]).toString(16)}`
  }
  const halves = rest.split("::")
  if (halves.length > 2) return null
  const groups = (side: string) => (side === "" ? [] : side.split(":"))
  const head = groups(halves[0])
  const tail = halves.length === 2 ? groups(halves[1]) : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail]
  const numbers = all.map((group) => (/^[0-9a-f]{1,4}$/i.test(group) ? Number.parseInt(group, 16) : Number.NaN))
  return numbers.length === 8 && numbers.every((number) => number >= 0) ? numbers : null
}

const inV4 = (address: number[], prefix: [number, number, number, number], bits: number): boolean => {
  const toNumber = (parts: number[]) => ((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3]
  const size = 2 ** (32 - bits)
  return Math.floor(toNumber(address) / size) === Math.floor(toNumber(prefix) / size)
}

const BLOCKED_V4: [[number, number, number, number], number][] = [
  [[0, 0, 0, 0], 8],
  [[10, 0, 0, 0], 8],
  [[100, 64, 0, 0], 10],
  [[127, 0, 0, 0], 8],
  [[169, 254, 0, 0], 16],
  [[172, 16, 0, 0], 12],
  [[192, 0, 0, 0], 24],
  [[192, 0, 2, 0], 24],
  [[192, 88, 99, 0], 24],
  [[192, 168, 0, 0], 16],
  [[198, 18, 0, 0], 15],
  [[198, 51, 100, 0], 24],
  [[203, 0, 113, 0], 24],
  [[224, 0, 0, 0], 4],
  [[240, 0, 0, 0], 4],
  // Azure's own service address, which isn't in a private range.
  [[168, 63, 129, 16], 32],
]

// Where Railway puts a project's services on its private network: IPv6 addresses starting fd12, and
// for newer environments private IPv4 ones.
const RAILWAY_V4: [[number, number, number, number], number][] = [
  [[10, 0, 0, 0], 8],
  [[100, 64, 0, 0], 10],
]

const blockedV4 = (address: number[]) => BLOCKED_V4.some(([prefix, bits]) => inV4(address, prefix, bits))
const railwayV4 = (address: number[]) => RAILWAY_V4.some(([prefix, bits]) => inV4(address, prefix, bits))

// The IPv4 address inside an IPv4-mapped IPv6 one (::ffff:a.b.c.d), if it is one.
const mappedV4 = (groups: number[]): number[] | null =>
  groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff ? [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255] : null

const startsWith = (groups: number[], prefix: number[], bits: number): boolean => {
  for (let index = 0; bits > 0; index += 1, bits -= 16) {
    const shift = bits >= 16 ? 0 : 16 - bits
    if (groups[index] >> shift !== prefix[index] >> shift) return false
  }
  return true
}

/**
 * Whether an address is anything but a public one on the internet: this computer, private and shared
 * networks, link-local (cloud metadata is 169.254.169.254), multicast, documentation and reserved ranges.
 * An address that doesn't parse counts as not public.
 */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) {
    const parts = parseIPv4(address)
    return !parts || blockedV4(parts)
  }
  if (family === 6) {
    const groups = parseIPv6(address)
    if (!groups) return true
    const mapped = mappedV4(groups)
    if (mapped) return blockedV4(mapped)
    // Only 2000::/3 is global unicast; the rest (unspecified, loopback, unique-local, link-local,
    // multicast, NAT64, mapped, deprecated site-local) is not the internet's.
    if (!startsWith(groups, [0x2000], 3)) return true
    const special: [number[], number][] = [
      [[0x2001, 0], 32],
      [[0x2001, 2, 0], 48],
      [[0x2001, 0x10], 28],
      [[0x2001, 0xdb8], 32],
      [[0x2002], 16],
      [[0x3fff], 20],
    ]
    return special.some(([prefix, bits]) => startsWith(groups, prefix, bits))
  }
  return true
}

/** An address on Railway's private network: the only non-public kind a .railway.internal name may answer with. */
export function isRailwayPrivateAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) {
    const parts = parseIPv4(address)
    return Boolean(parts) && railwayV4(parts!)
  }
  if (family === 6) {
    const groups = parseIPv6(address)
    if (!groups) return false
    const mapped = mappedV4(groups)
    if (mapped) return railwayV4(mapped)
    return startsWith(groups, [0xfc00], 7)
  }
  return false
}

/* ---------- checking an address ------------------------------------------------------------------- */

export interface ResolvedAddress {
  address: string
  family: 4 | 6
}

export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>

const resolveWithDns: Resolver = async (hostname) => {
  const found = await lookup(hostname, { all: true, verbatim: true })
  return found.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 }))
}

export interface CheckOptions {
  // Plain http to hosts ending in .railway.internal. Only an app whose server runs in the circle's own
  // Railway project asks for it (LanguageTool).
  allowRailwayInternal?: boolean
  // Looks a name up. Tests give it their own.
  resolve?: Resolver
  // The whole check, name lookup included, has to be done in this long.
  timeoutMs?: number
}

export interface Target {
  url: URL
  // Every address the name answered with, all of them checked: a request goes to one of these.
  addresses: ResolvedAddress[]
  viaRailway: boolean
}

const RAILWAY_SUFFIX = ".railway.internal"
// The circle's own services on Railway's private network: not places to send text to.
const OWN_SERVICES = new Set(["ascrivia", "db", "auth", "postgres"])

const BLOCKED_MESSAGE = "That address points to this computer or a private network, so Ascrivia won’t send anything there. Use an address on the public internet."

const bare = (hostname: string) => hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase()

/** The address as a URL, with the scheme and the name checked but nothing looked up yet. */
function parseAddress(address: string, options: CheckOptions): { url: URL; host: string; viaRailway: boolean } {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    throw new OutboundError("bad-address", "That doesn’t look like a web address. It should start with https://.")
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new OutboundError("insecure", "Ascrivia only sends to addresses that start with https://.")
  if (url.username || url.password) throw new OutboundError("bad-address", "The address can’t have a name or password in it.")
  const host = bare(url.hostname)
  if (!host || host.length > 253) throw new OutboundError("bad-address", "That doesn’t look like a web address.")
  const viaRailway = Boolean(options.allowRailwayInternal) && host.endsWith(RAILWAY_SUFFIX) && host.length > RAILWAY_SUFFIX.length
  if (url.protocol === "http:" && !viaRailway) {
    throw new OutboundError(
      "insecure",
      options.allowRailwayInternal
        ? "Plain http:// only works for private Railway addresses ending in .railway.internal. Use https:// for anything else."
        : "Ascrivia only sends to addresses that start with https://.",
    )
  }
  if (viaRailway && OWN_SERVICES.has(host.slice(0, -RAILWAY_SUFFIX.length))) {
    throw new OutboundError("blocked", "That’s one of the circle’s own services, not a place to send anything. Use the address of the service you added for this.")
  }
  if (!viaRailway && isIP(host) === 0) {
    // Names that only ever mean "inside": no dots at all, or the endings for local and internal networks.
    if (!host.includes(".") || host === "localhost" || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) throw new OutboundError("blocked", BLOCKED_MESSAGE)
  }
  return { url, host, viaRailway }
}

const TEMPORARY_LOOKUP_CODES = new Set(["EAI_AGAIN", "ESERVFAIL", "ETIMEOUT", "ECONNREFUSED", "ECONNRESET"])

const withDeadline = <T>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new OutboundError("timeout", `That address didn’t answer within ${seconds(ms)}.`)), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })

/**
 * Checks that an address may be sent to, looking its name up if it has one, and returns what a request
 * needs. Throws an OutboundError, whose message is for the owner, when it may not. Apps call it when an
 * address is saved so a bad one is refused at once; `outboundFetch` calls it again before every send.
 */
export async function checkOutboundAddress(address: string, options: CheckOptions = {}): Promise<Target> {
  const { url, host, viaRailway } = parseAddress(address, options)
  const family = isIP(host)
  let addresses: ResolvedAddress[]
  if (family !== 0) {
    addresses = [{ address: host, family: family === 6 ? 6 : 4 }]
  } else {
    try {
      addresses = await withDeadline((options.resolve ?? resolveWithDns)(host), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    } catch (error) {
      if (error instanceof OutboundError) throw error
      // The name server didn't answer this time: worth trying again, unlike a name that doesn't exist.
      if (TEMPORARY_LOOKUP_CODES.has((error as NodeJS.ErrnoException).code ?? "")) throw new OutboundError("network", "Ascrivia couldn’t look that address up just now. It will try again.")
      throw new OutboundError("not-found", viaRailway ? "Ascrivia couldn’t find that private Railway address. Check the service’s name and that it’s in this project." : "Ascrivia couldn’t find that address. Check it for typos.")
    }
    if (addresses.length === 0) throw new OutboundError("not-found", "Ascrivia couldn’t find that address. Check it for typos.")
  }
  for (const { address: ip } of addresses) {
    const allowed = viaRailway ? isRailwayPrivateAddress(ip) || !isBlockedAddress(ip) : !isBlockedAddress(ip)
    if (!allowed) {
      throw new OutboundError("blocked", viaRailway ? "That private Railway address doesn’t lead to a service in a Railway project." : BLOCKED_MESSAGE)
    }
  }
  return { url, addresses, viaRailway }
}

/* ---------- sending ------------------------------------------------------------------------------- */

export interface OutboundResponse {
  status: number
  ok: boolean
  // Lower-case names.
  headers: Record<string, string>
  body: Buffer
  text(): string
  json<T = unknown>(): T
}

export interface OutboundOptions extends CheckOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "HEAD"
  headers?: Record<string, string>
  body?: string | Buffer
  // The most of the answer that is read.
  maxBytes?: number
  // Replaces the sending itself. Tests give it their own.
  send?: typeof sendPinned
}

interface PinnedRequest {
  url: URL
  addresses: ResolvedAddress[]
  method: string
  headers: Record<string, string>
  body?: Buffer
  timeoutMs: number
  maxBytes: number
}

const CERTIFICATE_CODES = new Set(["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"])

/** Sends to the addresses that were checked (never to the name again), reading no more than maxBytes and giving up after timeoutMs. */
export function sendPinned(request: PinnedRequest): Promise<OutboundResponse> {
  return new Promise((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      action()
    }
    const secure = request.url.protocol === "https:"
    const pinned = request.addresses
    let call: ReturnType<typeof httpRequest>
    try {
      call = (secure ? httpsRequest : httpRequest)(
        request.url,
        {
          method: request.method,
          // A fresh connection every time: nothing is kept open to a place that was only checked once.
          agent: false,
          headers: {
            "user-agent": "Ascrivia",
            "accept-encoding": "identity",
            ...request.headers,
            ...(request.body ? { "content-length": String(request.body.length) } : {}),
          },
          // Whatever the connection asks the system's name lookup for, it's given what was checked.
          lookup: (_hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
            if (options.all) callback(null, pinned.map((entry) => ({ address: entry.address, family: entry.family })))
            else callback(null, pinned[0].address, pinned[0].family)
          },
        } as Parameters<typeof httpsRequest>[1],
        (response) => {
          const status = response.statusCode ?? 0
          if (status >= 300 && status < 400) {
            response.destroy()
            finish(() => reject(new OutboundError("redirect", "That address answered by sending Ascrivia somewhere else, and Ascrivia doesn’t follow that. Use the final address instead.")))
            return
          }
          const tooLarge = () => new OutboundError("too-large", "That address sent back more than Ascrivia will read.")
          if (Number(response.headers["content-length"]) > request.maxBytes) {
            response.destroy()
            finish(() => reject(tooLarge()))
            return
          }
          const chunks: Buffer[] = []
          let total = 0
          response.on("data", (chunk: Buffer) => {
            total += chunk.length
            if (total > request.maxBytes) {
              response.destroy()
              call.destroy()
              finish(() => reject(tooLarge()))
              return
            }
            chunks.push(chunk)
          })
          response.on("error", (error) => finish(() => reject(failure(error))))
          response.on("end", () => {
            const body = Buffer.concat(chunks)
            const headers: Record<string, string> = {}
            for (const [name, value] of Object.entries(response.headers)) headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : (value ?? "")
            finish(() =>
              resolve({
                status,
                ok: status >= 200 && status < 300,
                headers,
                body,
                text: () => body.toString("utf8"),
                json: <T>() => JSON.parse(body.toString("utf8")) as T,
              }),
            )
          })
        },
      )
    } catch (error) {
      // A header the request can't carry, say.
      reject(failure(error instanceof Error ? error : new Error(String(error))))
      return
    }
    timer = setTimeout(() => {
      call.destroy()
      finish(() => reject(new OutboundError("timeout", `That address didn’t answer within ${seconds(request.timeoutMs)}.`)))
    }, request.timeoutMs)
    call.on("error", (error) => finish(() => reject(failure(error))))
    if (request.body) call.write(request.body)
    call.end()
  })
}

function failure(error: Error): OutboundError {
  if (error instanceof OutboundError) return error
  const code = (error as NodeJS.ErrnoException).code ?? ""
  if (CERTIFICATE_CODES.has(code)) return new OutboundError("network", "That address’s security certificate isn’t one Ascrivia can trust, so it won’t connect.")
  return new OutboundError("network", "Ascrivia couldn’t connect to that address.")
}

/**
 * Sends one request to an address the owner typed in, under the rules at the top of this file. Resolves
 * with the answer whatever its status (check `ok`); throws an OutboundError, with words for the owner,
 * when the address isn't allowed, redirects, answers too much or too slowly, or can't be reached.
 */
export async function outboundFetch(address: string, options: OutboundOptions = {}): Promise<OutboundResponse> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const started = Date.now()
  const target = await checkOutboundAddress(address, { ...options, timeoutMs })
  const body = options.body === undefined ? undefined : Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body, "utf8")
  // The name lookup counts against the same time limit.
  const headers = Object.fromEntries(Object.entries(options.headers ?? {}).filter(([name]) => !/^(host|content-length|transfer-encoding|connection)$/i.test(name)))
  return (options.send ?? sendPinned)({
    url: target.url,
    addresses: target.addresses,
    method: options.method ?? "GET",
    headers,
    body,
    timeoutMs: Math.max(1000, timeoutMs - (Date.now() - started)),
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
  })
}
