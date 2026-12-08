// Talking to S3-compatible storage (Backblaze B2, Cloudflare R2, Amazon S3, Wasabi, MinIO, anything that speaks
// S3) with nothing but the few requests a backup needs: put a file (in parts when it's big), read one back,
// delete one and list a folder. Requests are signed with AWS Signature Version 4, written out here in
// about sixty lines rather than pulling in a whole SDK, and checked against Amazon's published examples
// (scripts/backups-check.ts). The bucket is in the path (https://endpoint/bucket/key), which every one of
// those services accepts, or in the address (https://bucket.endpoint/key) for storage that wants it that
// way, like Railway's buckets, where the circle keeps its files (lib/server/files.ts).
//
// Every request goes out through lib/server/outbound.ts, because the storage address is one the owner typed:
// https only, a public address, no redirects, and a time limit. Everything that goes wrong comes back as an
// AppProblem in words the owner can act on, never the storage's own XML.
//
// No "server-only" here, so the tests can reach it.

import { createHash, createHmac } from "node:crypto"
import { AppProblem } from "../apps"
import { outboundFetch, OutboundError, type OutboundOptions, type OutboundResponse } from "../outbound"

export interface S3Config {
  endpoint: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  // Where the bucket's name goes: in the path (the default) or in the address, as Railway's buckets want.
  urlStyle?: "path" | "virtual"
}

/** How a request is sent: lib/server/outbound.ts, unless a check gives its own. */
export type S3Send = (address: string, options: OutboundOptions) => Promise<OutboundResponse>

export interface StoredObject {
  key: string
  size: number
  lastModified: string
}

/* ---------- Signature Version 4 ------------------------------------------------------------------- */

const sha256Hex = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex")
const hmac = (key: string | Buffer, data: string): Buffer => createHmac("sha256", key).update(data, "utf8").digest()

export const EMPTY_SHA256 = sha256Hex("")

// RFC 3986: everything but letters, digits and - _ . ~ is written as %XX.
const encode = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)

/** "20130524T000000Z" */
export const amzDate = (date: Date): string => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")

export interface SignInput {
  method: string
  url: URL
  // The headers to sign besides host and x-amz-date, like x-amz-content-sha256 and range.
  headers?: Record<string, string>
  // The hex SHA-256 of the body ("" hashes to EMPTY_SHA256).
  payloadHash: string
  region: string
  service: string
  accessKeyId: string
  secretAccessKey: string
  date: Date
}

/** The Authorization header for a request, and the x-amz-date it was signed with. S3 style: the path is encoded once, not twice. */
export function signRequest(input: SignInput): { authorization: string; amzDate: string; signedHeaders: string; canonicalRequest: string } {
  const stamp = amzDate(input.date)
  const day = stamp.slice(0, 8)
  const headers: Record<string, string> = { host: input.url.host, "x-amz-date": stamp }
  for (const [name, value] of Object.entries(input.headers ?? {})) headers[name.toLowerCase()] = value
  const names = Object.keys(headers).sort()
  const canonicalHeaders = names.map((name) => `${name}:${headers[name].trim().replace(/\s+/g, " ")}\n`).join("")
  const signedHeaders = names.join(";")
  const path = input.url.pathname
    .split("/")
    .map((segment) => encode(decodeURIComponent(segment)))
    .join("/")
  const query = [...input.url.searchParams.entries()]
    .map(([name, value]) => [encode(name), encode(value)] as const)
    .sort(([a, aValue], [b, bValue]) => (a === b ? (aValue < bValue ? -1 : aValue > bValue ? 1 : 0) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join("&")
  const canonicalRequest = [input.method, path || "/", query, canonicalHeaders, signedHeaders, input.payloadHash].join("\n")
  const scope = `${day}/${input.region}/${input.service}/aws4_request`
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256Hex(canonicalRequest)].join("\n")
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), input.service), "aws4_request")
  const signature = createHmac("sha256", signingKey).update(toSign, "utf8").digest("hex")
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    amzDate: stamp,
    signedHeaders,
    canonicalRequest,
  }
}

/* ---------- reading what the storage says --------------------------------------------------------- */

const unescapeXml = (text: string): string =>
  text.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (_match, name: string, decimal?: string, hex?: string) => {
    if (decimal) return String.fromCodePoint(Number(decimal))
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16))
    return { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[name.toLowerCase()] ?? ""
  })

/** The text inside the first <tag>…</tag>, or null. */
export const xmlText = (xml: string, tag: string): string | null => {
  const found = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)
  return found ? unescapeXml(found[1]) : null
}

const xmlBlocks = (xml: string, tag: string): string[] => [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((match) => match[1])

/** What the storage's error answer says: its code, and its own message. */
export function storageError(body: string): { code: string | null; message: string | null; region: string | null } {
  return { code: xmlText(body, "Code"), message: xmlText(body, "Message"), region: xmlText(body, "Region") }
}

/** An answer that wasn't a success, in words for the owner. */
export function problemFrom(response: Pick<OutboundResponse, "status" | "text">, doing: string, config: Pick<S3Config, "bucket" | "region">): AppProblem {
  const { code, message, region } = storageError(response.text())
  const by = (...codes: string[]) => code !== null && codes.includes(code)
  if (by("InvalidAccessKeyId", "NoSuchAccessKey") || (response.status === 401 && !code)) {
    return new AppProblem("The storage doesn’t know that key ID. Check it for typos, and that the key hasn’t been deleted.")
  }
  if (by("SignatureDoesNotMatch")) {
    return new AppProblem(`The storage didn’t accept the key. Check that the secret key is exactly as it was shown, and that the region (${config.region}) is the one your bucket is in.`)
  }
  if (by("AuthorizationHeaderMalformed", "IllegalLocationConstraintException", "InvalidRegion", "PermanentRedirect", "AuthorizationQueryParametersError")) {
    return new AppProblem(`The region doesn’t match the storage. ${region ? `It expects “${region}”.` : "Use the region your storage service shows for the bucket."}`)
  }
  if (by("RequestTimeTooSkewed")) {
    return new AppProblem("The storage says this server’s clock is too far off, so it won’t take the request. That fixes itself once the server’s clock is right.", 502)
  }
  if (by("NoSuchBucket") || (response.status === 404 && !by("NoSuchKey"))) {
    return new AppProblem(`The storage says the bucket “${config.bucket}” isn’t there. Check its name, and that the address is the one for the bucket’s region.`)
  }
  if (by("AccessDenied", "AllAccessDisabled", "AccountProblem") || response.status === 403) {
    return new AppProblem(`The key isn’t allowed to ${doing}. Give it permission to list, add and remove files in the bucket “${config.bucket}”.`)
  }
  if (by("SlowDown", "ServiceUnavailable", "InternalError", "RequestTimeout") || response.status >= 500 || response.status === 429) {
    return new AppProblem(`The storage had trouble just now${response.status ? ` (it answered ${response.status})` : ""}. Ascrivia will try again at the next backup.`, 502)
  }
  return new AppProblem(`The storage wouldn’t ${doing}${message ? `: “${message.slice(0, 160)}”` : ` (it answered ${response.status})`}.`)
}

/* ---------- the client ---------------------------------------------------------------------------- */

// Parts of a big upload: S3 wants at least 5 MiB for every part but the last, and takes at most 10,000.
export const PART_BYTES = 8 * 1024 * 1024
// A part is sent in one request, so it gets as long as a slow connection needs for it.
const PART_TIMEOUT_MS = 5 * 60_000
const QUIET_TIMEOUT_MS = 30_000
const RETRIES = 3

export interface S3Options {
  send?: S3Send
  now?: () => Date
  // Tests: how big a part is, and how long to wait before trying a part again.
  partBytes?: number
  retryDelayMs?: number
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class S3Client {
  private readonly base: URL
  private readonly send: S3Send
  private readonly now: () => Date
  readonly partBytes: number
  private readonly retryDelayMs: number

  constructor(
    private readonly config: S3Config,
    options: S3Options = {},
  ) {
    this.base = new URL(config.endpoint)
    this.send = options.send ?? ((address, sendOptions) => outboundFetch(address, sendOptions))
    this.now = options.now ?? (() => new Date())
    this.partBytes = options.partBytes ?? PART_BYTES
    this.retryDelayMs = options.retryDelayMs ?? 1500
  }

  private urlFor(key: string, query: Record<string, string> = {}): URL {
    const prefix = this.base.pathname.replace(/\/+$/, "")
    const virtual = this.config.urlStyle === "virtual"
    const path = [prefix, ...(virtual ? [] : [encode(this.config.bucket)]), ...(key === "" ? [] : key.split("/").map(encode))].join("/") || "/"
    // "?uploads" with nothing after it, the way S3's own tools write it; signing reads it as uploads=.
    const search = Object.entries(query)
      .map(([name, value]) => (value === "" ? encode(name) : `${encode(name)}=${encode(value)}`))
      .join("&")
    const origin = virtual ? `${this.base.protocol}//${this.config.bucket}.${this.base.host}` : this.base.origin
    return new URL(`${origin}${path}${search ? `?${search}` : ""}`)
  }

  /** One signed request. Resolves with the answer whatever its status; throws an AppProblem when the storage can't be reached. */
  private async call(
    method: "GET" | "PUT" | "POST" | "DELETE",
    key: string,
    options: { query?: Record<string, string>; body?: Buffer; headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number } = {},
  ): Promise<OutboundResponse> {
    const url = this.urlFor(key, options.query)
    const payloadHash = options.body ? sha256Hex(options.body) : EMPTY_SHA256
    const signed = signRequest({
      method,
      url,
      headers: { "x-amz-content-sha256": payloadHash },
      payloadHash,
      region: this.config.region,
      service: "s3",
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      date: this.now(),
    })
    try {
      return await this.send(url.toString(), {
        method,
        body: options.body,
        headers: { ...options.headers, "x-amz-content-sha256": payloadHash, "x-amz-date": signed.amzDate, authorization: signed.authorization },
        timeoutMs: options.timeoutMs ?? QUIET_TIMEOUT_MS,
        maxBytes: options.maxBytes,
      })
    } catch (error) {
      if (error instanceof OutboundError && error.reason === "redirect") {
        throw new AppProblem("The storage answered by sending Ascrivia to a different address, which usually means the address or the region is wrong. Use the address your storage service shows for this bucket.")
      }
      throw error
    }
  }

  private async ok(response: OutboundResponse, doing: string): Promise<OutboundResponse> {
    if (response.ok) return response
    throw problemFrom(response, doing, this.config)
  }

  /** Puts a whole file. */
  async putObject(key: string, body: Buffer, contentType = "application/octet-stream"): Promise<void> {
    await this.ok(await this.call("PUT", key, { body, headers: { "content-type": contentType }, timeoutMs: PART_TIMEOUT_MS }), "add files")
  }

  /** Reads a small file (the test file); not for backups. */
  async getObject(key: string, maxBytes = 64 * 1024): Promise<Buffer> {
    return (await this.ok(await this.call("GET", key, { maxBytes }), "read files")).body
  }

  /** Reads a whole file, or null when the storage doesn't have it. */
  async getObjectIfThere(key: string, maxBytes: number): Promise<Buffer | null> {
    const response = await this.call("GET", key, { maxBytes, timeoutMs: PART_TIMEOUT_MS })
    // A missing bucket is a 404 too, and isn't the same as a missing file.
    if (response.status === 404 && storageError(response.text()).code !== "NoSuchBucket") return null
    return (await this.ok(response, "read files")).body
  }

  async deleteObject(key: string): Promise<void> {
    const response = await this.call("DELETE", key)
    // Deleting what isn't there is the same as having deleted it.
    if (response.status === 404) return
    await this.ok(response, "remove files")
  }

  /** Every file whose name starts with `prefix`, up to `limit` of them. */
  async list(prefix: string, limit = 5000): Promise<StoredObject[]> {
    const found: StoredObject[] = []
    let token: string | null = null
    do {
      const query: Record<string, string> = { "list-type": "2", prefix }
      if (token) query["continuation-token"] = token
      const response = await this.ok(await this.call("GET", "", { query, maxBytes: 8 * 1024 * 1024 }), "list files")
      const xml = response.text()
      for (const block of xmlBlocks(xml, "Contents")) {
        const name = xmlText(block, "Key")
        if (name === null) continue
        found.push({ key: name, size: Number(xmlText(block, "Size") ?? 0), lastModified: xmlText(block, "LastModified") ?? "" })
      }
      token = xmlText(xml, "IsTruncated") === "true" ? xmlText(xml, "NextContinuationToken") : null
    } while (token && found.length < limit)
    return found
  }

  /** Sends a part, trying again a couple of times when the storage or the connection hiccups. */
  private async sendPart(key: string, query: Record<string, string>, body: Buffer): Promise<OutboundResponse> {
    let last: unknown
    for (let attempt = 1; attempt <= RETRIES; attempt += 1) {
      try {
        const response = await this.call("PUT", key, { query, body, headers: { "content-type": "application/octet-stream" }, timeoutMs: PART_TIMEOUT_MS })
        // Worth another try: the storage is busy or broke, or the answer was lost on the way.
        if (response.status >= 500 || response.status === 429) {
          last = problemFrom(response, "add files", this.config)
        } else {
          return await this.ok(response, "add files")
        }
      } catch (error) {
        // A network hiccup or a timeout is worth another try; a refusal (a bad address, a wrong key) isn't.
        if (!(error instanceof OutboundError) || !["network", "timeout"].includes(error.reason)) throw error
        last = error
      }
      if (attempt < RETRIES) await sleep(this.retryDelayMs * attempt)
    }
    throw last instanceof Error ? last : new AppProblem("The storage couldn’t take a part of the backup.")
  }

  /**
   * Uploads a stream of bytes as one file. A stream that fits in one part is put in a single request; a bigger one
   * goes up in parts, and is thrown away (not left half-finished in the bucket) if anything goes wrong. Nothing
   * is final until the stream has ended without an error, so a dump that fails half way never becomes a backup.
   * Returns how many bytes were stored.
   */
  async upload(key: string, source: AsyncIterable<Buffer>): Promise<{ bytes: number; parts: number }> {
    const size = this.partBytes
    let pieces: Buffer[] = []
    let held = 0
    let bytes = 0
    // Set once the first part is full; a holder rather than a variable so the checks below see it change.
    const upload: { id: string | null } = { id: null }
    const etags: { part: number; etag: string }[] = []

    const sendNext = async (part: Buffer) => {
      if (!upload.id) {
        const started = await this.ok(await this.call("POST", key, { query: { uploads: "" }, headers: { "content-type": "application/octet-stream" } }), "add files")
        upload.id = xmlText(started.text(), "UploadId")
        if (!upload.id) throw new AppProblem("The storage didn’t start the upload the way S3 storage should. Check that it is S3-compatible.")
      }
      const number = etags.length + 1
      const response = await this.sendPart(key, { partNumber: String(number), uploadId: upload.id }, part)
      const etag = response.headers.etag
      if (!etag) throw new AppProblem("The storage took a part of the backup but didn’t confirm it, which S3 storage always does. Check that it is S3-compatible.")
      etags.push({ part: number, etag })
    }

    try {
      for await (const piece of source) {
        pieces.push(piece)
        held += piece.length
        bytes += piece.length
        // A full part is only sent once more has come, so the last part is never empty.
        while (held > size) {
          const all = Buffer.concat(pieces)
          await sendNext(all.subarray(0, size))
          const rest = all.subarray(size)
          pieces = [rest]
          held = rest.length
        }
      }
      const last = Buffer.concat(pieces)
      if (!upload.id) {
        await this.putObject(key, last)
        return { bytes, parts: 1 }
      }
      await sendNext(last)
      const body = Buffer.from(
        `<CompleteMultipartUpload>${etags.map((entry) => `<Part><PartNumber>${entry.part}</PartNumber><ETag>${entry.etag}</ETag></Part>`).join("")}</CompleteMultipartUpload>`,
        "utf8",
      )
      const done = await this.ok(await this.call("POST", key, { query: { uploadId: upload.id }, body, headers: { "content-type": "application/xml" }, timeoutMs: 2 * 60_000 }), "add files")
      // S3 can answer 200 and still say it failed, in the body.
      if (/<Error>/.test(done.text())) throw problemFrom({ status: 500, text: () => done.text() }, "add files", this.config)
      return { bytes, parts: etags.length }
    } catch (error) {
      if (upload.id) await this.call("DELETE", key, { query: { uploadId: upload.id } }).catch(() => undefined)
      throw error
    }
  }
}
