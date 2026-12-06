// Checks the Backups app without the internet or a database: the backup file (a round trip, the wrong passphrase,
// a file cut short anywhere, changed anywhere, reordered, and that the server's writer and the backup tool's
// reader agree), AWS Signature Version 4 against Amazon's published examples, the storage client against a stand-in
// S3 that checks every signature (one request, parts, retries, an upload that fails half way, errors in plain
// words, and that it only ever goes out through lib/server/outbound.ts), pg_dump's output, a failing dump and a
// secret-free environment, keeping only the newest backups without touching anything else in the bucket, the
// app's own checks (the address, Test, the nightly run, Back up now, a failure telling the owner), the Dockerfile and
// the words the owner reads.
// Run with `npm run test:backups`.
//
// With a MinIO and a Postgres of your own it also runs the real thing, as `npm run test:backups:minio`: set
// BACKUPS_TEST_S3_ENDPOINT (like http://127.0.0.1:59000), BACKUPS_TEST_S3_KEY and BACKUPS_TEST_S3_SECRET, and
// DATABASE_URL (npm run dev:stack writes one to .env.local). It makes a bucket, backs the database up into it with
// the real pg_dump, opens the file with the backup tool and lists it with pg_restore. MinIO is on this computer,
// which the server's outbound rules would refuse, so this part sends with plain fetch.

import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { formatSize } from "../lib/apps/backups"
import { appDef } from "../lib/apps/registry"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { HOUSE_USER_ID } from "../lib/community/groups"
import type { Notification } from "../lib/community/types"
import { AppProblem, getApp, setApp } from "../lib/server/apps"
import { makeBackupsApp, startBackupNow } from "../lib/server/apps/backups"
import { serverApp } from "../lib/server/apps/index"
import { listApps, saveApp, testApp, type AppsServiceDeps } from "../lib/server/apps-service"
import { runAppTask } from "../lib/server/app-tasks"
import { dumpArguments, dumpDatabase, DUMP_SCHEMAS, PG_DUMP_MISSING, pgEnvironment, dumpProblem } from "../lib/server/backups/dump"
import { DEFAULT_CHUNK_LOG2, DEFAULT_LOG_N, encryptBackup, HEADER_BYTES, MAGIC, TAG_BYTES } from "../lib/server/backups/format"
import { backupsAmong, circleFolderName, describeBackups, folderOf, forgetBackupState, isBackupRunning, keyFor, madeAt, readSettings, runBackup, toRemove } from "../lib/server/backups/run"
import { amzDate, EMPTY_SHA256, problemFrom, S3Client, signRequest, type S3Config, type S3Send } from "../lib/server/backups/s3"
import { OutboundError, type OutboundOptions, type OutboundResponse } from "../lib/server/outbound"
import { deriveSecret } from "../lib/server/stack"
import { BackupFormatError, decryptBackup } from "./backup-tool.mjs"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const TOOL = fileURLToPath(new URL("./backup-tool.mjs", import.meta.url))
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex")
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function* pieces(chunks: Buffer[]): AsyncGenerator<Buffer> {
  for (const chunk of chunks) yield chunk
}

/** The bytes of a stream, and the error that ended it if one did. */
async function drain(source: AsyncIterable<Buffer>): Promise<{ bytes: Buffer; error: unknown }> {
  const parts: Buffer[] = []
  try {
    for await (const piece of source) parts.push(piece)
  } catch (error) {
    return { bytes: Buffer.concat(parts), error }
  }
  return { bytes: Buffer.concat(parts), error: null }
}

const collect = async (source: AsyncIterable<Buffer>): Promise<Buffer> => {
  const { bytes, error } = await drain(source)
  if (error) throw error
  return bytes
}

// Small and quick: 10 makes scrypt use 1 MiB and 12 makes chunks of 4096 bytes. The default (17 and 20) has its own check.
const FAST = { logN: 10, chunkLog2: 12 }
const CHUNK = 2 ** FAST.chunkLog2
const PASSPHRASE = "correct horse battery staple"

const seal = async (plain: Buffer, passphrase = PASSPHRASE, options: { logN?: number; chunkLog2?: number } = FAST, split = 1000): Promise<Buffer> => {
  const parts: Buffer[] = []
  for (let offset = 0; offset < plain.length; offset += split) parts.push(plain.subarray(offset, offset + split))
  return collect(encryptBackup(pieces(parts), passphrase, options))
}

const open = (file: Buffer, passphrase = PASSPHRASE, split = 777) => {
  const parts: Buffer[] = []
  for (let offset = 0; offset < file.length; offset += split) parts.push(file.subarray(offset, offset + split))
  return drain(decryptBackup(pieces(parts), passphrase))
}

const problemOf = (error: unknown): string => (error instanceof BackupFormatError ? (error as { problem: string }).problem : `not a BackupFormatError: ${String(error)}`)

/* ---------- a stand-in for S3 that checks every signature --------------------------------------------- */

const answer = (status: number, body: string | Buffer = "", headers: Record<string, string> = {}): OutboundResponse => {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body)
  return { status, ok: status >= 200 && status < 300, headers, body: buffer, text: () => buffer.toString("utf8"), json: <T>() => JSON.parse(buffer.toString("utf8")) as T }
}

const S3_CONFIG: S3Config = { endpoint: "https://s3.example.com", region: "us-west-004", bucket: "circle-backups", accessKeyId: "AKIAEXAMPLE1234", secretAccessKey: "very-secret-value-1a2b" }

interface Seen {
  method: string
  key: string
  query: Record<string, string>
}
type Fault = (seen: Seen) => OutboundResponse | Error | null

function fakeStorage(config: S3Config = S3_CONFIG, pageSize = 1000) {
  const objects = new Map<string, Buffer>()
  const uploads = new Map<string, { key: string; parts: Map<number, Buffer> }>()
  const log: string[] = []
  const faults: Fault[] = []
  let counter = 0
  let stamp = Date.parse("2026-10-30T03:30:00Z")

  const send: S3Send = async (address: string, options: OutboundOptions) => {
    const url = new URL(address)
    const method = options.method ?? "GET"
    const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]))
    const body = options.body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body)
    assert.equal(url.protocol, "https:")
    assert.ok(options.timeoutMs && options.timeoutMs >= 1000, "every request has a time limit")

    // Check the signature the way S3 does: from the request as it arrived.
    const found = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(headers.authorization ?? "")
    assert.ok(found, `an Authorization header: ${headers.authorization}`)
    const [, keyId, day, region, signedNames, signature] = found
    assert.equal(keyId, config.accessKeyId)
    assert.equal(region, config.region)
    const extra: Record<string, string> = {}
    for (const name of signedNames.split(";")) if (name !== "host" && name !== "x-amz-date") extra[name] = headers[name]
    assert.ok(signedNames.split(";").includes("x-amz-content-sha256"), "the body's hash is signed")
    assert.equal(headers["x-amz-content-sha256"], sha256(body), "the hash is of the body that was sent")
    const date = headers["x-amz-date"]
    assert.ok(date.startsWith(day))
    const recomputed = signRequest({
      method,
      url,
      headers: extra,
      payloadHash: headers["x-amz-content-sha256"],
      region,
      service: "s3",
      accessKeyId: keyId,
      secretAccessKey: config.secretAccessKey,
      date: new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${date.slice(9, 11)}:${date.slice(11, 13)}:${date.slice(13, 15)}Z`),
    })
    if (recomputed.authorization.split("Signature=")[1] !== signature) return answer(403, "<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match.</Message></Error>")

    const query = Object.fromEntries(url.searchParams.entries())
    const path = decodeURIComponent(url.pathname)
    assert.ok(path === `/${config.bucket}` || path.startsWith(`/${config.bucket}/`), `the bucket is in the path: ${path}`)
    const key = path.slice(config.bucket.length + 2)
    const seen: Seen = { method, key, query }
    log.push(`${method} ${key}${query.uploadId ? " (part/complete/abort)" : query.uploads !== undefined ? " (start)" : ""}`)
    for (const fault of faults) {
      const outcome = fault(seen)
      if (outcome instanceof Error) throw outcome
      if (outcome) return outcome
    }

    if (method === "GET" && key === "") {
      const prefix = query.prefix ?? ""
      const names = [...objects.keys()].filter((name) => name.startsWith(prefix)).sort()
      const from = query["continuation-token"] ? names.findIndex((name) => name > query["continuation-token"]) : 0
      const page = from < 0 ? [] : names.slice(from, from + pageSize)
      const more = from >= 0 && from + pageSize < names.length
      return answer(
        200,
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${config.bucket}</Name><Prefix>${prefix}</Prefix><KeyCount>${page.length}</KeyCount><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${page[page.length - 1]}</NextContinuationToken>` : ""}${page
          .map((name) => `<Contents><Key>${name}</Key><LastModified>2026-10-30T03:30:00.000Z</LastModified><Size>${objects.get(name)!.length}</Size></Contents>`)
          .join("")}</ListBucketResult>`,
      )
    }
    if (method === "GET") {
      const stored = objects.get(key)
      return stored ? answer(200, stored) : answer(404, "<Error><Code>NoSuchKey</Code></Error>")
    }
    if (method === "DELETE" && query.uploadId) {
      uploads.delete(query.uploadId)
      return answer(204)
    }
    if (method === "DELETE") {
      objects.delete(key)
      return answer(204)
    }
    if (method === "POST" && query.uploads !== undefined) {
      counter += 1
      uploads.set(`upload-${counter}`, { key, parts: new Map() })
      return answer(200, `<InitiateMultipartUploadResult><Bucket>${config.bucket}</Bucket><Key>${key}</Key><UploadId>upload-${counter}</UploadId></InitiateMultipartUploadResult>`)
    }
    if (method === "POST" && query.uploadId) {
      const upload = uploads.get(query.uploadId)
      if (!upload) return answer(404, "<Error><Code>NoSuchUpload</Code></Error>")
      const listed = [...body.toString("utf8").matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag>/g)].map((match) => [Number(match[1]), match[2]] as const)
      assert.deepEqual(listed.map(([number]) => number), [...upload.parts.keys()].sort((a, b) => a - b), "every part, in order")
      for (const [number, etag] of listed) assert.equal(etag, `"${sha256(upload.parts.get(number)!).slice(0, 32)}"`, "each part's ETag is the one the storage gave")
      objects.set(upload.key, Buffer.concat(listed.map(([number]) => upload.parts.get(number)!)))
      uploads.delete(query.uploadId)
      return answer(200, `<CompleteMultipartUploadResult><Key>${upload.key}</Key></CompleteMultipartUploadResult>`)
    }
    if (method === "PUT" && query.uploadId) {
      const upload = uploads.get(query.uploadId)
      if (!upload) return answer(404, "<Error><Code>NoSuchUpload</Code></Error>")
      upload.parts.set(Number(query.partNumber), body)
      return answer(200, "", { etag: `"${sha256(body).slice(0, 32)}"` })
    }
    if (method === "PUT") {
      objects.set(key, body)
      return answer(200, "", { etag: `"${sha256(body).slice(0, 32)}"` })
    }
    return answer(400, "<Error><Code>InvalidRequest</Code></Error>")
  }
  const client = (options: { partBytes?: number } = {}) => new S3Client(config, { send, now: () => new Date(stamp), partBytes: options.partBytes, retryDelayMs: 1 })
  return { send, client, objects, uploads, log, faults, tick: (ms: number) => (stamp += ms), config }
}

async function main() {
  const spoken = { error: console.error, warn: console.warn, log: console.log }
  const quiet = () => Object.assign(console, { error: () => {}, warn: () => {} })
  const loud = () => Object.assign(console, spoken)

  /* ---------- Signature Version 4 ---------------------------------------------------------------------- */

  await test("signing matches Amazon's published examples", () => {
    // From AWS's Signature Version 4 test suite (get-vanilla).
    const vanilla = signRequest({
      method: "GET",
      url: new URL("https://example.amazonaws.com/"),
      payloadHash: EMPTY_SHA256,
      region: "us-east-1",
      service: "service",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      date: new Date("2015-08-30T12:36:00Z"),
    })
    assert.equal(
      vanilla.authorization,
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    )

    // The examples in Amazon S3's own documentation ("Examples: Signature Calculations").
    const s3 = { region: "us-east-1", service: "s3", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", date: new Date("2013-05-24T00:00:00Z") }
    const get = signRequest({ ...s3, method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"), headers: { range: "bytes=0-9", "x-amz-content-sha256": EMPTY_SHA256 }, payloadHash: EMPTY_SHA256 })
    assert.equal(get.signedHeaders, "host;range;x-amz-content-sha256;x-amz-date")
    assert.match(get.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/, "GET Object")

    const body = sha256("Welcome to Amazon S3.")
    assert.equal(body, "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072")
    const put = signRequest({
      ...s3,
      method: "PUT",
      url: new URL("https://examplebucket.s3.amazonaws.com/test$file.text"),
      headers: { date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY", "x-amz-content-sha256": body },
      payloadHash: body,
    })
    assert.match(put.authorization, /Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd$/, "PUT Object")

    const list = signRequest({ ...s3, method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J"), headers: { "x-amz-content-sha256": EMPTY_SHA256 }, payloadHash: EMPTY_SHA256 })
    assert.match(list.authorization, /Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/, "GET Bucket (List Objects)")
  })

  await test("signing encodes the path and the query the way S3 reads them", () => {
    const base = { method: "GET", payloadHash: EMPTY_SHA256, region: "auto", service: "s3", accessKeyId: "id", secretAccessKey: "secret", date: new Date("2026-10-30T03:30:00Z") }
    const plain = signRequest({ ...base, url: new URL("https://x.example/b/ascrivia/abc/2026.dump.enc?uploads") })
    assert.match(plain.canonicalRequest, /^GET\n\/b\/ascrivia\/abc\/2026\.dump\.enc\nuploads=\n/, "?uploads is signed as uploads=")
    const awkward = signRequest({ ...base, url: new URL("https://x.example/b/a b/it's(1)*!~.txt?prefix=a b&list-type=2&z=%2F") })
    assert.match(awkward.canonicalRequest, /^GET\n\/b\/a%20b\/it%27s%281%29%2A%21~\.txt\nlist-type=2&prefix=a%20b&z=%2F\n/, "everything but letters, digits and -_.~ is escaped, once, and the query is sorted")
    assert.equal(amzDate(new Date("2013-05-24T00:00:00.000Z")), "20130524T000000Z")
  })

  /* ---------- the backup file ---------------------------------------------------------------------------- */

  await test("a backup opens with its passphrase and gives back exactly what went in, whatever the sizes", async () => {
    // Nothing, one byte, just under, exactly and just over a chunk, and several chunks, fed in odd pieces.
    for (const length of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, CHUNK * 2, CHUNK * 3 + 17, CHUNK * 10]) {
      const plain = randomBytes(length)
      const file = await seal(plain, PASSPHRASE, FAST, 313)
      const opened = await open(file)
      assert.equal(opened.error, null, `length ${length}`)
      assert.ok(opened.bytes.equals(plain), `length ${length} comes back the same`)
      // The file is the header, then a sealed chunk for every chunk of the dump, the last one possibly empty.
      const chunks = Math.max(1, Math.ceil(length / CHUNK))
      assert.equal(file.length, HEADER_BYTES + length + chunks * TAG_BYTES, `length ${length} has ${chunks} chunk${chunks === 1 ? "" : "s"}`)
    }
  })

  await test("the file starts the way docs/backup-format.md says, and a stream's pieces can be any size", async () => {
    const plain = randomBytes(CHUNK * 2 + 5)
    const file = await seal(plain, PASSPHRASE, FAST, 1)
    assert.ok(file.subarray(0, 8).equals(MAGIC) && MAGIC.toString("ascii") === "ASCRBKUP")
    assert.deepEqual([...file.subarray(8, 16)], [1, 1, FAST.logN, 8, 1, FAST.chunkLog2, 0, 0], "version, scrypt, log2 N, r, p, log2 chunk size, two zero bytes")
    assert.equal(HEADER_BYTES, 48)
    // Pieces of one byte and one piece the size of everything make the same bytes.
    const once = await collect(encryptBackup(pieces([plain]), PASSPHRASE, { ...FAST, salt: file.subarray(16, 32) }))
    const bytewise = await collect(encryptBackup(pieces([...plain].map((byte) => Buffer.from([byte]))), PASSPHRASE, { ...FAST, salt: file.subarray(16, 32) }))
    assert.ok(once.equals(bytewise), "with the same salt, the same backup however the dump arrives")
    const other = await seal(plain, PASSPHRASE, FAST, 1000)
    assert.ok(!other.subarray(16, 32).equals(file.subarray(16, 32)) && !other.subarray(48).equals(file.subarray(48)), "every file has a salt and a key of its own")
  })

  await test("the real settings (scrypt 2^17, 1 MiB chunks) work end to end", async () => {
    assert.equal(DEFAULT_LOG_N, 17)
    assert.equal(DEFAULT_CHUNK_LOG2, 20)
    const plain = randomBytes(2 * 1024 * 1024 + 123)
    const file = await collect(encryptBackup(pieces([plain]), PASSPHRASE))
    assert.deepEqual([...file.subarray(10, 14)], [17, 8, 1, 20])
    assert.equal(file.length, HEADER_BYTES + plain.length + 3 * TAG_BYTES, "three chunks")
    assert.ok((await collect(decryptBackup(pieces([file]), PASSPHRASE))).equals(plain))
  })

  await test("a wrong passphrase is said to be wrong, before anything is opened, and spaces and accents don't matter", async () => {
    const plain = randomBytes(CHUNK * 3)
    const file = await seal(plain)
    for (const wrong of ["correct horse battery stapl", "Correct horse battery staple", "something else entirely", " "]) {
      const attempt = await open(file, wrong)
      assert.equal(problemOf(attempt.error), "wrong-passphrase", wrong)
      assert.equal(attempt.bytes.length, 0, "not a byte is released")
    }
    // Spaces at either end aren't part of a passphrase (the settings form drops them), and é is é however it was typed.
    assert.ok((await open(file, `  ${PASSPHRASE}\n`)).bytes.equals(plain))
    const accented = await seal(plain, "café au lait, s'il vous plaît")
    assert.ok((await open(accented, "café au lait, s'il vous plaît")).bytes.equals(plain), "composed and decomposed accents make the same key")
  })

  await test("a file that is cut short anywhere is refused, and what was released before is only ever the true beginning", async () => {
    const plain = randomBytes(CHUNK * 4 + 100)
    const file = await seal(plain)
    const lengthOfChunk = CHUNK + TAG_BYTES
    const cuts = new Set<number>([0, 1, 7, 8, 9, HEADER_BYTES - 1, HEADER_BYTES, HEADER_BYTES + 1, file.length - 1, file.length - TAG_BYTES, file.length - TAG_BYTES - 1])
    for (let chunk = 1; chunk <= 5; chunk += 1) for (const nudge of [-1, 0, 1]) cuts.add(HEADER_BYTES + chunk * lengthOfChunk + nudge)
    for (let sample = 0; sample < 12; sample += 1) cuts.add(Math.floor(Math.random() * file.length))
    cuts.delete(file.length)
    for (const cut of [...cuts].filter((length) => length >= 0 && length < file.length)) {
      const attempt = await open(file.subarray(0, cut))
      assert.ok(attempt.error instanceof BackupFormatError, `cut at ${cut} of ${file.length} is refused`)
      assert.ok(plain.subarray(0, attempt.bytes.length).equals(attempt.bytes), `cut at ${cut}: what came out is the start of the real dump`)
    }
    // Exactly between two chunks, the one that is left looks whole but was not sealed as the last: it can't pass.
    const atBoundary = await open(file.subarray(0, HEADER_BYTES + 2 * lengthOfChunk))
    assert.equal(problemOf(atBoundary.error), "damaged")
    assert.match((atBoundary.error as Error).message, /damaged|cut short/)
    // Not even a header, and not a backup at all.
    assert.equal(problemOf((await open(Buffer.alloc(0))).error), "not-a-backup")
    assert.equal(problemOf((await open(Buffer.from("PGDMP\u0001\u000e\u0000 and the rest of an ordinary dump, which this isn't"))).error), "not-a-backup")
    assert.match(((await open(file.subarray(0, 20))).error as Error).message, /cut short/)
  })

  await test("a file that is changed anywhere is refused: its header, any chunk, the end, the order, or anything added", async () => {
    const plain = randomBytes(CHUNK * 4 + 100)
    const file = await seal(plain)
    const lengthOfChunk = CHUNK + TAG_BYTES
    const flip = (at: number) => {
      const copy = Buffer.from(file)
      copy[at] ^= 0x01
      return copy
    }
    // The header: version, the scrypt settings, the salt, the key check.
    for (const at of [8, 9, 10, 11, 12, 13, 14, 16, 31, 32, 47]) {
      const attempt = await open(flip(at))
      assert.ok(attempt.error instanceof BackupFormatError, `header byte ${at}`)
      assert.equal(attempt.bytes.length, 0)
    }
    // Magic.
    assert.equal(problemOf((await open(flip(0))).error), "not-a-backup")
    // Chunks: the first byte, the middle, the tag, and the last chunk.
    for (const at of [HEADER_BYTES, HEADER_BYTES + 100, HEADER_BYTES + CHUNK + 5, HEADER_BYTES + lengthOfChunk * 2 + 1, HEADER_BYTES + lengthOfChunk * 3 + CHUNK, file.length - 1, file.length - 20, file.length - TAG_BYTES - 3]) {
      const attempt = await open(flip(at))
      assert.equal(problemOf(attempt.error), "damaged", `byte ${at}`)
      assert.ok(plain.subarray(0, attempt.bytes.length).equals(attempt.bytes), `byte ${at}: only the true beginning came out`)
    }
    // Chunks moved, repeated, or dropped from the middle.
    const header = file.subarray(0, HEADER_BYTES)
    const parts = [0, 1, 2, 3].map((index) => file.subarray(HEADER_BYTES + index * lengthOfChunk, HEADER_BYTES + (index + 1) * lengthOfChunk))
    const last = file.subarray(HEADER_BYTES + 4 * lengthOfChunk)
    for (const [name, order] of [
      ["swapped", [parts[1], parts[0], parts[2], parts[3], last]],
      ["repeated", [parts[0], parts[1], parts[1], parts[2], parts[3], last]],
      ["one dropped", [parts[0], parts[2], parts[3], last]],
      ["the last one repeated", [...parts, last, last]],
    ] as const) {
      const attempt = await open(Buffer.concat([header, ...order]))
      assert.ok(attempt.error instanceof BackupFormatError, name)
      assert.ok(plain.subarray(0, attempt.bytes.length).equals(attempt.bytes), `${name}: only the true beginning came out`)
    }
    // Something added at the end, even one byte.
    for (const extra of [Buffer.from([0]), randomBytes(TAG_BYTES), randomBytes(CHUNK + TAG_BYTES + 1)]) {
      assert.ok((await open(Buffer.concat([file, extra]))).error instanceof BackupFormatError, `${extra.length} bytes added`)
    }
    // One backup's chunks under another backup's header (the header is signed into every chunk).
    const other = await seal(plain)
    assert.ok((await open(Buffer.concat([other.subarray(0, HEADER_BYTES), file.subarray(HEADER_BYTES)]))).error instanceof BackupFormatError)
  })

  await test("a hostile header can't ask the reader for gigabytes", async () => {
    const file = await seal(randomBytes(100))
    for (const [at, value] of [[10, 30], [11, 200], [12, 99], [13, 40], [13, 3]] as const) {
      const copy = Buffer.from(file)
      copy[at] = value
      const attempt = await open(copy)
      assert.equal(problemOf(attempt.error), "damaged", `byte ${at} = ${value}`)
    }
    const newer = Buffer.from(file)
    newer[8] = 2
    assert.equal(problemOf((await open(newer)).error), "unsupported")
  })

  /* ---------- the backup tool --------------------------------------------------------------------------- */

  const workDir = mkdtempSync(join(tmpdir(), "ascrivia-backups-"))
  const tool = (args: string[], passphrase?: string, input?: string) =>
    spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", input, env: { ...process.env, ...(passphrase === undefined ? {} : { ASCRIVIA_BACKUP_PASSPHRASE: passphrase }) } })

  try {
    await test("the tool opens a backup into a dump, refuses to overwrite one, and verifies without writing anything", async () => {
      const dump = Buffer.concat([Buffer.from("PGDMP"), randomBytes(CHUNK * 3)])
      const file = join(workDir, "ascrivia-backup.dump.enc")
      writeFileSync(file, await seal(dump))
      const info = tool(["info", file])
      assert.equal(info.status, 0, info.stderr)
      assert.match(info.stdout, /format version 1/)
      assert.match(info.stdout, /scrypt \(N=1024, r=8, p=1\)/)

      const verified = tool(["verify", file], PASSPHRASE)
      assert.equal(verified.status, 0, verified.stderr)
      assert.match(verified.stdout, /This backup is intact/)
      assert.deepEqual(readdirSync(workDir), ["ascrivia-backup.dump.enc"], "verify writes nothing")

      const opened = tool(["decrypt", file], PASSPHRASE)
      assert.equal(opened.status, 0, opened.stderr)
      assert.match(opened.stdout, /It’s a PostgreSQL dump/)
      assert.ok(readFileSync(join(workDir, "ascrivia-backup.dump")).equals(dump), "the .enc is dropped from the name")
      assert.deepEqual(readdirSync(workDir).sort(), ["ascrivia-backup.dump", "ascrivia-backup.dump.enc"])

      const again = tool(["decrypt", file], PASSPHRASE)
      assert.equal(again.status, 1)
      assert.match(again.stderr, /already there/)
      assert.equal(tool(["decrypt", file, "--force"], PASSPHRASE).status, 0)
      assert.equal(tool(["decrypt", file, "--out", join(workDir, "circle.dump")], PASSPHRASE).status, 0)
      assert.ok(readFileSync(join(workDir, "circle.dump")).equals(dump))
      // The passphrase can also be piped in.
      assert.equal(tool(["verify", file], undefined, `${PASSPHRASE}\n`).status, 0)
    })

    await test("the tool leaves no dump behind for a wrong passphrase, a damaged backup or a file that isn't one", async () => {
      const dump = Buffer.concat([Buffer.from("PGDMP"), randomBytes(CHUNK * 3)])
      const sealed = await seal(dump)
      const good = join(workDir, "good.dump.enc")
      writeFileSync(good, sealed)
      const before = readdirSync(workDir).sort()

      const wrong = tool(["decrypt", good, "--out", join(workDir, "wrong.dump")], "not the passphrase at all")
      assert.equal(wrong.status, 1)
      assert.match(wrong.stderr, /isn’t the passphrase this backup was made with/)

      const cut = join(workDir, "cut.dump.enc")
      writeFileSync(cut, sealed.subarray(0, sealed.length - 40))
      const truncated = tool(["decrypt", cut], PASSPHRASE)
      assert.equal(truncated.status, 1)
      assert.match(truncated.stderr, /damaged, has been changed, or is cut short/)

      const changed = Buffer.from(sealed)
      changed[HEADER_BYTES + CHUNK * 2 + 40] ^= 0xff
      const bad = join(workDir, "bad.dump.enc")
      writeFileSync(bad, changed)
      const damaged = tool(["decrypt", bad], PASSPHRASE)
      assert.equal(damaged.status, 1)
      assert.match(damaged.stderr, /part 3 failed its check/, "it says where")

      const other = join(workDir, "notes.txt")
      writeFileSync(other, "just some notes")
      const notBackup = tool(["decrypt", other], PASSPHRASE)
      assert.equal(notBackup.status, 1)
      assert.match(notBackup.stderr, /isn’t an Ascrivia backup file/)

      assert.equal(tool(["decrypt", join(workDir, "missing.enc")], PASSPHRASE).status, 1)
      assert.equal(tool(["decrypt"], PASSPHRASE).status, 1)
      assert.equal(tool(["help"]).status, 0)
      // None of those left a .dump or a .partial.
      assert.deepEqual(
        readdirSync(workDir).sort().filter((name) => !before.includes(name)),
        ["bad.dump.enc", "cut.dump.enc", "notes.txt"],
        "only the files the test made",
      )
    })
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }

  /* ---------- the storage client ------------------------------------------------------------------------ */

  await test("a small file is one request; a bigger one goes up in signed parts and comes out whole", async () => {
    const storage = fakeStorage()
    const client = storage.client({ partBytes: 1000 })
    const small = randomBytes(900)
    assert.deepEqual(await client.upload("ascrivia/x/small.dump.enc", pieces([small.subarray(0, 400), small.subarray(400)])), { bytes: 900, parts: 1 })
    assert.deepEqual(storage.log, ["PUT ascrivia/x/small.dump.enc"], "one request")
    assert.ok(storage.objects.get("ascrivia/x/small.dump.enc")!.equals(small))

    storage.log.length = 0
    for (const length of [1001, 2000, 2500, 9999]) {
      const big = randomBytes(length)
      const stored = await client.upload(`ascrivia/x/big-${length}.dump.enc`, pieces([big.subarray(0, 333), big.subarray(333, 1500), big.subarray(1500)]))
      assert.equal(stored.bytes, length)
      assert.equal(stored.parts, Math.ceil(length / 1000))
      assert.ok(storage.objects.get(`ascrivia/x/big-${length}.dump.enc`)!.equals(big), `${length} bytes come out whole`)
    }
    assert.equal(storage.uploads.size, 0, "nothing left half-done")
    assert.match(storage.log[0], /^POST .*\(start\)$/)
    // The same stream that filled exactly two parts has two parts, not a third that's empty.
    storage.log.length = 0
    assert.equal((await client.upload("ascrivia/x/two.dump.enc", pieces([randomBytes(2000)]))).parts, 2)
  })

  await test("a part that fails is tried again, a refusal isn't, and a stream that breaks leaves nothing in the bucket", async () => {
    const storage = fakeStorage()
    const client = storage.client({ partBytes: 1000 })
    // The storage is busy for the first two tries of part 2.
    let busy = 2
    storage.faults.push((seen) => (seen.query.partNumber === "2" && busy-- > 0 ? answer(503, "<Error><Code>SlowDown</Code></Error>") : null))
    const data = randomBytes(3500)
    assert.equal((await client.upload("ascrivia/x/retry.dump.enc", pieces([data]))).parts, 4)
    assert.ok(storage.objects.get("ascrivia/x/retry.dump.enc")!.equals(data))
    assert.equal(storage.log.filter((line) => line.includes("part/complete/abort") && line.startsWith("PUT")).length, 4 + 2, "four parts and two tries again")

    // A connection that drops, then comes back.
    storage.faults.length = 0
    let drops = 1
    storage.faults.push((seen) => (seen.query.partNumber === "1" && drops-- > 0 ? new OutboundError("network", "Ascrivia couldn’t connect to that address.") : null))
    assert.equal((await client.upload("ascrivia/x/drop.dump.enc", pieces([randomBytes(2500)]))).parts, 3)

    // The key is refused: no point trying again, and the upload is thrown away.
    storage.faults.length = 0
    storage.faults.push((seen) => (seen.query.partNumber === "2" ? answer(403, "<Error><Code>AccessDenied</Code></Error>") : null))
    storage.log.length = 0
    await assert.rejects(client.upload("ascrivia/x/denied.dump.enc", pieces([randomBytes(3000)])), (error: unknown) => error instanceof AppProblem && /isn’t allowed to add files/.test(error.message))
    assert.equal(storage.log.filter((line) => line.startsWith("PUT") && line.includes("part")).length, 2, "no second try")
    assert.equal(storage.uploads.size, 0, "the half-finished upload was aborted")
    assert.ok(!storage.objects.has("ascrivia/x/denied.dump.enc"))

    // The dump itself breaks half way (pg_dump stops): nothing is completed, and the upload is aborted.
    storage.faults.length = 0
    async function* breaking(): AsyncGenerator<Buffer> {
      yield randomBytes(2600)
      throw new AppProblem("pg_dump stopped before it finished.")
    }
    await assert.rejects(client.upload("ascrivia/x/broken.dump.enc", breaking()), /pg_dump stopped/)
    assert.equal(storage.uploads.size, 0)
    assert.ok(!storage.objects.has("ascrivia/x/broken.dump.enc"))
    // And a small one that breaks never gets as far as asking the storage for anything.
    storage.log.length = 0
    async function* breaksEarly(): AsyncGenerator<Buffer> {
      yield randomBytes(100)
      throw new AppProblem("pg_dump stopped before it finished.")
    }
    await assert.rejects(client.upload("ascrivia/x/early.dump.enc", breaksEarly()), /pg_dump stopped/)
    assert.deepEqual(storage.log, [])
  })

  await test("S3 can say 200 and mean failure when it finishes an upload, and that is a failure", async () => {
    const storage = fakeStorage()
    const client = storage.client({ partBytes: 1000 })
    storage.faults.push((seen) => (seen.method === "POST" && seen.query.uploadId ? answer(200, "<Error><Code>InternalError</Code><Message>We encountered an internal error.</Message></Error>") : null))
    await assert.rejects(client.upload("ascrivia/x/odd.dump.enc", pieces([randomBytes(2500)])), (error: unknown) => error instanceof AppProblem && /had trouble just now/.test(error.message))
    assert.ok(!storage.objects.has("ascrivia/x/odd.dump.enc"))
    assert.equal(storage.uploads.size, 0)
  })

  await test("a file is listed across pages, read back and removed", async () => {
    const storage = fakeStorage(S3_CONFIG, 2)
    const client = storage.client()
    for (const name of ["a", "b", "c", "d", "e"]) await client.putObject(`ascrivia/x/${name}.dump.enc`, Buffer.from(name.repeat(3)))
    await client.putObject("ascrivia/y/other.dump.enc", Buffer.from("not ours"))
    const listed = await client.list("ascrivia/x/")
    assert.deepEqual(listed.map((object) => [object.key, object.size]), ["a", "b", "c", "d", "e"].map((name) => [`ascrivia/x/${name}.dump.enc`, 3]))
    assert.equal(listed[0].lastModified, "2026-10-30T03:30:00.000Z")
    assert.equal((await client.getObject("ascrivia/x/c.dump.enc")).toString(), "ccc")
    await client.deleteObject("ascrivia/x/c.dump.enc")
    await client.deleteObject("ascrivia/x/c.dump.enc")
    assert.equal((await client.list("ascrivia/x/")).length, 4, "deleting what isn't there is fine")
    await assert.rejects(client.getObject("ascrivia/x/c.dump.enc"), /wouldn’t read files|didn’t|isn’t/)
  })

  await test("what the storage says is put in plain words, and never as its XML", () => {
    const config = { bucket: "circle-backups", region: "us-west-004" }
    const say = (status: number, code: string | null, extra = "") => problemFrom(answer(status, code ? `<Error><Code>${code}</Code>${extra}</Error>` : ""), "add files", config).message
    assert.match(say(403, "InvalidAccessKeyId"), /doesn’t know that key ID/)
    assert.match(say(403, "SignatureDoesNotMatch"), /secret key is exactly as it was shown, and that the region \(us-west-004\)/)
    assert.match(say(400, "AuthorizationHeaderMalformed", "<Region>eu-central-1</Region>"), /expects “eu-central-1”/)
    assert.match(say(301, "PermanentRedirect"), /region doesn’t match/)
    assert.match(say(403, "RequestTimeTooSkewed"), /clock/)
    assert.match(say(404, "NoSuchBucket"), /bucket “circle-backups” isn’t there/)
    assert.match(say(403, "AccessDenied"), /isn’t allowed to add files\. Give it permission to list, add and remove files in the bucket “circle-backups”/)
    assert.match(say(503, "SlowDown"), /had trouble just now \(it answered 503\)/)
    assert.match(say(418, "Teapot", "<Message>I am a teapot</Message>"), /wouldn’t add files: “I am a teapot”/)
    assert.match(say(401, null), /doesn’t know that key ID/)
    for (const text of [say(403, "AccessDenied"), say(404, "NoSuchBucket"), say(500, "InternalError")]) assert.doesNotMatch(text, /<|>|Code/, "no XML reaches the owner")
  })

  await test("everything goes out through the outbound rules: https only, never this computer or a private network, and no redirects", async () => {
    const reach = (endpoint: string) => new S3Client({ ...S3_CONFIG, endpoint }).list("ascrivia/x/")
    await assert.rejects(reach("http://s3.example.com"), (error: unknown) => error instanceof OutboundError && error.reason === "insecure")
    await assert.rejects(reach("https://127.0.0.1:9000"), (error: unknown) => error instanceof OutboundError && error.reason === "blocked")
    await assert.rejects(reach("https://169.254.169.254"), (error: unknown) => error instanceof OutboundError && error.reason === "blocked")
    await assert.rejects(reach("https://10.0.0.5"), (error: unknown) => error instanceof OutboundError && error.reason === "blocked")
    await assert.rejects(reach("https://localhost"), (error: unknown) => error instanceof OutboundError && error.reason === "blocked")
    // A redirect (the usual sign of the wrong region or address) is explained, not followed.
    const redirecting: S3Send = async () => {
      throw new OutboundError("redirect", "That address answered by sending Ascrivia somewhere else, and Ascrivia doesn’t follow that. Use the final address instead.")
    }
    await assert.rejects(new S3Client(S3_CONFIG, { send: redirecting }).list("x/"), /different address, which usually means the address or the region is wrong/)
  })

  await test("a storage address with a folder in it keeps the folder, and the bucket is always in the path", async () => {
    const seen: string[] = []
    const send: S3Send = async (address) => {
      seen.push(address)
      return answer(200, "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>")
    }
    await new S3Client({ ...S3_CONFIG, endpoint: "https://gateway.example.com:8443/s3/", bucket: "b.with.dots" }, { send }).list("ascrivia/abc/")
    assert.equal(seen[0], "https://gateway.example.com:8443/s3/b.with.dots?list-type=2&prefix=ascrivia%2Fabc%2F")
  })

  /* ---------- pg_dump ----------------------------------------------------------------------------------- */

  const node = process.execPath
  const script = (code: string) => ({ command: node, args: ["-e", code], environment: {} as Record<string, string> })

  await test("pg_dump is told where the database is through its environment, the password never on the command line", () => {
    const environment = pgEnvironment("postgres://postgres:p%40ss%2Fw%3Ard@db.railway.internal:5432/postgres")
    assert.deepEqual(environment, {
      PGHOST: "db.railway.internal",
      PGPORT: "5432",
      PGUSER: "postgres",
      PGDATABASE: "postgres",
      PGAPPNAME: "ascrivia-backup",
      PGCONNECT_TIMEOUT: "30",
      PGPASSWORD: "p@ss/w:rd",
    })
    assert.equal(pgEnvironment("postgres://u@[::1]:6543/circle?sslmode=require").PGHOST, "::1")
    assert.equal(pgEnvironment("postgres://u@[::1]:6543/circle?sslmode=require").PGSSLMODE, "require")
    assert.equal(pgEnvironment("postgres://db").PGPORT, "5432")
    assert.throws(() => pgEnvironment("not a url"), AppProblem)
    assert.throws(() => pgEnvironment("https://example.com/db"), AppProblem)
    const args = dumpArguments()
    assert.deepEqual(args.filter((arg) => arg.startsWith("--schema=")), DUMP_SCHEMAS.map((schema) => `--schema=${schema}`))
    assert.deepEqual([...DUMP_SCHEMAS], ["public", "auth", "ascrivia_private"])
    assert.ok(args.includes("--format=custom"))
    assert.ok(!args.join(" ").includes("p@ss"), "no password in the arguments")
  })

  await test("the dump streams out as it is made, and gets none of the server's own environment", async () => {
    const kept = { JWT_SECRET: process.env.JWT_SECRET, DATABASE_URL: process.env.DATABASE_URL }
    process.env.JWT_SECRET = "a-server-secret-that-pg_dump-must-never-see"
    process.env.DATABASE_URL = "postgres://postgres:leaky@db/postgres"
    try {
      const out = await drain(dumpDatabase("", { ...script("process.stdout.write(JSON.stringify(Object.keys(process.env).sort()))"), environment: { PGHOST: "db", PGPASSWORD: "pw" } }))
      assert.equal(out.error, null)
      const names = JSON.parse(out.bytes.toString("utf8")) as string[]
      assert.ok(names.includes("PGHOST") && names.includes("PGPASSWORD") && names.includes("PATH"))
      assert.ok(!names.includes("JWT_SECRET") && !names.includes("DATABASE_URL") && !names.includes("RESEND_API_KEY"), `the child saw ${names.join(", ")}`)
    } finally {
      for (const [name, value] of Object.entries(kept)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
    const big = await drain(dumpDatabase("", script("const b = Buffer.alloc(65536, 7); for (let i = 0; i < 100; i++) process.stdout.write(b)")))
    assert.equal(big.error, null)
    assert.equal(big.bytes.length, 65536 * 100)
  })

  await test("a dump that stops is an error in plain words, with no password in it, and a missing pg_dump says so", async () => {
    const signIn = await drain(
      dumpDatabase("", {
        ...script(
          'process.stderr.write(\'pg_dump: error: connection to server at "db" (10.0.0.5), port 5432 failed: FATAL:  password authentication failed for user "postgres" using hunter2\\n\', () => process.stdout.write("PGDMP-half", () => process.exit(1)))',
        ),
        environment: { PGPASSWORD: "hunter2" },
      }),
    )
    assert.ok(signIn.error instanceof AppProblem)
    assert.match((signIn.error as Error).message, /couldn’t sign in to the circle’s database/)
    assert.doesNotMatch((signIn.error as Error).message, /hunter2/)
    assert.ok(signIn.bytes.length > 0, "it had started: the caller must not take that for a whole dump")

    const other = await drain(
      dumpDatabase("", {
        ...script('process.stderr.write("pg_dump: error: query failed: ERROR:  permission denied for table records using hunter2\\n", () => process.exit(1))'),
        environment: { PGPASSWORD: "hunter2" },
      }),
    )
    assert.match((other.error as Error).message, /^pg_dump stopped before it finished: “query failed: ERROR:  permission denied for table records using …”/)
    assert.match(dumpProblem("pg_dump: error: aborting because of server version mismatch\npg_dump: detail: server version: 17.5; pg_dump version: 15.1", undefined).message, /older than the circle’s database/)
    assert.match(dumpProblem('pg_dump: error: connection to server at "db" failed: Connection refused', undefined).message, /couldn’t reach the circle’s database/)

    const missing = await drain(dumpDatabase("", { command: "/nonexistent/pg_dump", args: [], environment: {} }))
    assert.ok(missing.error instanceof AppProblem)
    assert.equal((missing.error as Error).message, PG_DUMP_MISSING)
    assert.match(PG_DUMP_MISSING, /install the PostgreSQL 17 client tools/)

    const stuck = await drain(dumpDatabase("", { ...script("setTimeout(() => {}, 60000)"), limitMs: 300 }))
    assert.match((stuck.error as Error).message, /took too long/)
  })

  await test("a dump nobody reads to the end is stopped", async () => {
    const stream = dumpDatabase("", script("process.stdout.write(String(process.pid) + '\\n'); setInterval(() => process.stdout.write('x'.repeat(1000)), 5)"))
    const first = (await stream.next()).value as Buffer
    const pid = Number(first.toString("utf8").split("\n")[0])
    assert.ok(pid > 0)
    process.kill(pid, 0)
    await stream.return(undefined)
    await sleep(400)
    assert.throws(() => process.kill(pid, 0), /ESRCH/, "pg_dump isn't left running after the upload failed")
  })

  /* ---------- names, keeping the newest, and one backup at a time ------------------------------------- */

  const KEY = deriveSecret("apps", "super-secret-jwt-token-with-at-least-32-characters-long")
  const OTHER_KEY = deriveSecret("apps", "another-circle-entirely-with-its-own-long-secret-value")
  const NAME = circleFolderName(KEY)

  await test("backups are named by when they were made, in a folder that belongs to this circle alone", () => {
    assert.match(NAME, /^[0-9a-f]{10}$/)
    assert.equal(circleFolderName(KEY), NAME, "the same circle always has the same folder")
    assert.notEqual(circleFolderName(OTHER_KEY), NAME, "another circle has its own")
    assert.ok(!NAME.includes(KEY.slice(0, 8)) && !KEY.includes(NAME), "the folder name doesn't give the key away")
    const key = keyFor(NAME, new Date("2026-10-30T03:30:12.345Z"))
    assert.equal(key, `ascrivia/${NAME}/20261030T033012Z.dump.enc`)
    assert.equal(madeAt(key, NAME)?.toISOString(), "2026-10-30T03:30:12.000Z")
    assert.equal(madeAt(key, circleFolderName(OTHER_KEY)), null, "another circle's folder isn't read as this one's")
    for (const notOurs of [
      `ascrivia/${NAME}/notes.txt`,
      `ascrivia/${NAME}/20261030T033012Z.dump`,
      `ascrivia/${NAME}/20261030T033012Z.dump.enc.bak`,
      `ascrivia/${NAME}/20261330T033012Z.dump.enc`,
      `ascrivia/${NAME}/20261031T253012Z.dump.enc`,
      `other/${NAME}/20261030T033012Z.dump.enc`,
      `ascrivia/${NAME}/sub/20261030T033012Z.dump.enc`,
      `ascrivia/${NAME}/test-ab12.txt`,
    ]) {
      assert.equal(madeAt(notOurs, NAME), null, notOurs)
    }
    assert.equal(folderOf(NAME), `ascrivia/${NAME}/`)
  })

  await test("only the newest are kept, and nothing that isn't a backup of this circle is ever removed", () => {
    const days = ["01", "02", "03", "04", "05", "06", "07"]
    const objects = [
      ...days.map((day) => ({ key: `ascrivia/${NAME}/202610${day}T033000Z.dump.enc`, size: 100, lastModified: "" })),
      { key: `ascrivia/${NAME}/readme.txt`, size: 1, lastModified: "" },
      { key: `ascrivia/${NAME}/20261001T033000Z.dump.enc.partial`, size: 1, lastModified: "" },
      { key: `ascrivia/${circleFolderName(OTHER_KEY)}/20260101T033000Z.dump.enc`, size: 1, lastModified: "" },
    ]
    const backups = backupsAmong(objects, NAME)
    assert.equal(backups.length, 7, "the seven backups, and not the readme, the .partial file or another circle's backup")
    assert.deepEqual(backups.map((backup) => backup.at.slice(0, 10)), ["2026-10-07", "2026-10-06", "2026-10-05", "2026-10-04", "2026-10-03", "2026-10-02", "2026-10-01"])
    assert.deepEqual(toRemove(backups, 3).map((backup) => backup.at.slice(0, 10)), ["2026-10-04", "2026-10-03", "2026-10-02", "2026-10-01"], "all but the newest three")
    assert.deepEqual(toRemove(backups, 7), [])
    assert.deepEqual(toRemove(backups, 100), [])
    assert.equal(toRemove(backups, 1).length, 6)
    assert.equal(toRemove(backups, 0).length, 6, "never all of them")
    assert.deepEqual(toRemove(backups, 3, backups[4].key).map((backup) => backup.at.slice(0, 10)), ["2026-10-04", "2026-10-02", "2026-10-01"], "the one just made is never removed, even if the clock put it out of order")
  })

  /* ---------- a backup, start to finish ---------------------------------------------------------------- */

  const settingsFor = (over: Record<string, string | number> = {}) => ({ ...S3_CONFIG, passphrase: PASSPHRASE, keep: 3, ...over })
  const circle = (db: CloudDb, config = settingsFor(), clock = { now: Date.parse("2026-10-30T03:30:00Z") }) => ({
    db,
    keyHex: KEY,
    emailKeyHex: deriveSecret("email-config", "super-secret-jwt-token-with-at-least-32-characters-long"),
    env: { DATABASE_URL: "postgres://postgres:pw@db:5432/postgres" } as Record<string, string | undefined>,
    adminIds: [] as string[],
    now: () => clock.now,
    appId: "backups" as const,
    config,
  })
  const dumpOf = (plain: Buffer) => () => pieces([plain.subarray(0, plain.length >> 1), plain.subarray(plain.length >> 1)])

  await test("a backup is a dump, locked, uploaded, checked, and the oldest removed; the page remembers it", async () => {
    forgetBackupState()
    const storage = fakeStorage()
    const db = createMemoryDb()
    const clock = { now: Date.parse("2026-10-30T03:30:00Z") }
    const context = circle(db, settingsFor(), clock)
    const folder = folderOf(NAME)
    // Another circle in the same bucket, and a file of the owner's own in this one's folder.
    storage.objects.set(`ascrivia/${circleFolderName(OTHER_KEY)}/20250101T000000Z.dump.enc`, Buffer.from("someone else's backup"))
    storage.objects.set(`${folder}notes.txt`, Buffer.from("mine"))
    const dumps: Buffer[] = []
    for (let night = 0; night < 5; night += 1) {
      clock.now = Date.parse("2026-10-30T03:30:00Z") + night * 24 * 60 * 60_000
      const plain = Buffer.concat([Buffer.from("PGDMP"), randomBytes(CHUNK * 2 + night)])
      dumps.push(plain)
      const result = await runBackup(context, { client: storage.client({ partBytes: 5000 }), dump: dumpOf(plain), encrypt: FAST })
      assert.ok(result)
      assert.equal(result.key, `${folder}${["20261030", "20261031", "20261101", "20261102", "20261103"][night]}T033000Z.dump.enc`)
      assert.equal(result.removed, night >= 3 ? 1 : 0)
      assert.equal(result.warning, null)
      assert.equal(result.bytes, storage.objects.get(result.key)!.length)
      assert.ok((await open(storage.objects.get(result.key)!)).bytes.equals(plain), `night ${night}'s backup opens to its dump`)
    }
    const ours = [...storage.objects.keys()].filter((key) => madeAt(key, NAME)).sort()
    assert.equal(ours.length, 3, "only the newest three are kept")
    assert.deepEqual(ours.map((key) => madeAt(key, NAME)!.toISOString().slice(0, 10)), ["2026-11-01", "2026-11-02", "2026-11-03"])
    assert.ok(storage.objects.has(`${folder}notes.txt`), "the owner's own file in the folder is untouched")
    assert.ok(storage.objects.has(`ascrivia/${circleFolderName(OTHER_KEY)}/20250101T000000Z.dump.enc`), "another circle's backups are untouched")
    const extra = await describeBackups(context)
    assert.equal(extra.stored.length, 3)
    assert.equal(extra.last?.at, "2026-11-03T03:30:00.000Z")
    assert.equal(extra.last?.bytes, storage.objects.get(ours[2])!.length)
    assert.equal(extra.keep, 3)
    assert.equal(extra.folder, folder)
    assert.equal(extra.running, null)
    assert.equal(extra.outcome?.ok, true)
    assert.match(extra.outcome?.message ?? "", /^Backed up \(\d+(\.\d)? KB\)\.$/)
    assert.equal(extra.warning, null)
    assert.ok(!storage.log.some((line) => line.startsWith("DELETE") && line.includes("notes")), "never asked to delete the owner's file")
  })

  await test("a backup that can't be trusted is an error and removes nothing: a dump that fails, a storage that loses the file, or a size that is wrong", async () => {
    forgetBackupState()
    const db = createMemoryDb()
    const storage = fakeStorage()
    const context = circle(db)
    const first = await runBackup(context, { client: storage.client(), dump: dumpOf(randomBytes(3000)), encrypt: FAST, now: () => new Date("2026-10-29T03:30:00Z") })
    assert.ok(first)

    async function* failing(): AsyncGenerator<Buffer> {
      yield randomBytes(9000)
      throw new AppProblem("pg_dump couldn’t reach the circle’s database. Check that the database service is running.")
    }
    const before = [...storage.objects.keys()]
    await assert.rejects(runBackup(context, { client: storage.client({ partBytes: 4000 }), dump: failing, encrypt: FAST, now: () => new Date("2026-10-30T03:30:00Z") }), /couldn’t reach the circle’s database/)
    assert.deepEqual([...storage.objects.keys()], before, "nothing new, nothing removed")
    assert.equal(storage.uploads.size, 0)
    assert.equal(isBackupRunning(), false, "and the next one can start")
    assert.equal((await describeBackups(context)).outcome?.ok, false)
    assert.match((await describeBackups(context)).outcome?.message ?? "", /couldn’t reach the circle’s database/, "the page is told what the owner is told")

    // The storage not answering is said in the same plain words (an OutboundError, not an AppProblem).
    const silent: S3Send = async () => {
      throw new OutboundError("timeout", "That address didn’t answer within 30 seconds.")
    }
    await assert.rejects(runBackup(context, { client: new S3Client(S3_CONFIG, { send: silent }), dump: dumpOf(randomBytes(100)) }), /didn’t answer within 30 seconds/)
    assert.equal((await describeBackups(context)).outcome?.message, "That address didn’t answer within 30 seconds.")

    // The storage says yes and then doesn't list it.
    storage.faults.push((seen) => (seen.method === "GET" && seen.key === "" && storage.log.filter((line) => line === "GET ").length >= 2 ? answer(200, "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>") : null))
    await assert.rejects(runBackup(context, { client: storage.client(), dump: dumpOf(randomBytes(2000)), encrypt: FAST, now: () => new Date("2026-10-31T03:30:00Z") }), /doesn’t list it\. Nothing was removed/)
    storage.faults.length = 0

    // The storage lists it at a different size.
    storage.faults.push((seen) =>
      seen.method === "GET" && seen.key === "" && storage.log.filter((line) => line === "GET ").length >= 4
        ? answer(200, `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>${keyFor(NAME, new Date("2026-11-01T03:30:00Z"))}</Key><Size>12</Size><LastModified>x</LastModified></Contents></ListBucketResult>`)
        : null,
    )
    await assert.rejects(runBackup(context, { client: storage.client(), dump: dumpOf(randomBytes(2000)), encrypt: FAST, now: () => new Date("2026-11-01T03:30:00Z") }), /may be incomplete\. Nothing was removed/)
    storage.faults.length = 0
    assert.ok(storage.objects.has(first.key), "the earlier backup is still there")

    // The key can't be used at all: found out before the dump is even started.
    const refused = fakeStorage()
    refused.faults.push(() => answer(403, "<Error><Code>InvalidAccessKeyId</Code></Error>"))
    let started = false
    await assert.rejects(
      runBackup(context, {
        client: refused.client(),
        dump: () => {
          started = true
          return pieces([])
        },
      }),
      /doesn’t know that key ID/,
    )
    assert.equal(started, false, "pg_dump never ran")
  })

  await test("an old backup that can't be removed is a note on the page, not a failed backup", async () => {
    forgetBackupState()
    const storage = fakeStorage()
    const db = createMemoryDb()
    const context = circle(db, settingsFor({ keep: 1 }))
    for (const day of ["27", "28"]) await runBackup(context, { client: storage.client(), dump: dumpOf(randomBytes(500)), encrypt: FAST, now: () => new Date(`2026-10-${day}T03:30:00Z`) }).catch(() => undefined)
    storage.faults.push((seen) => (seen.method === "DELETE" ? answer(403, "<Error><Code>AccessDenied</Code></Error>") : null))
    const result = await runBackup(context, { client: storage.client(), dump: dumpOf(randomBytes(500)), encrypt: FAST, now: () => new Date("2026-10-29T03:30:00Z") })
    assert.ok(result)
    assert.match(result.warning ?? "", /The newest backup is safe, but an old one couldn’t be removed: The key isn’t allowed to remove files/)
    assert.equal((await describeBackups(context)).warning, result.warning)
    assert.equal((await describeBackups(context)).last?.at, "2026-10-29T03:30:00.000Z")
    assert.ok(storage.objects.has(result.key))
  })

  await test("two backups never run at once, and the settings are checked before anything starts", async () => {
    forgetBackupState()
    const storage = fakeStorage()
    const db = createMemoryDb()
    const context = circle(db)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    async function* slow(): AsyncGenerator<Buffer> {
      await gate
      yield randomBytes(100)
    }
    const running = runBackup(context, { client: storage.client(), dump: slow, encrypt: FAST })
    assert.equal(isBackupRunning(), true)
    assert.equal((await describeBackups(context)).running?.phase, "starting")
    await sleep(50)
    assert.equal((await describeBackups(context)).running?.phase, "working", "the page can see the stage")
    assert.equal(await runBackup(context, { client: storage.client(), dump: slow }), null, "a second one is told one is already going")
    release()
    assert.ok(await running)
    assert.equal(isBackupRunning(), false)
    assert.throws(() => readSettings({ ...settingsFor(), passphrase: "" }), /storage details and the passphrase are all needed/)
    assert.throws(() => readSettings({}), AppProblem)
    assert.equal(readSettings({ ...settingsFor(), keep: undefined as never }).keep, 14)
    await assert.rejects(runBackup({ ...circle(db), env: {} }), /no database address/)
    await assert.rejects(runBackup(circle(db, {} as never)), /aren’t set up yet/)
  })

  /* ---------- the app in the Apps framework ------------------------------------------------------------ */

  let clock = Date.parse("2026-10-30T03:30:00Z")
  const user = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, handle: name.toLowerCase(), displayName: name, createdAt: "2026-01-01T00:00:00.000Z", ...over })
  const seedCircle = async (db: CloudDb) => {
    await db.put("users", user("usr_owner", "Mara") as never)
    await db.put("users", user("usr_co", "Ines") as never)
    await db.put("users", user("usr_member", "Bo") as never)
    await db.put("users", { ...user(HOUSE_USER_ID, "Tuesday Writers"), house: true } as never)
    await db.put("siteRoles", { id: "usr_owner", userId: "usr_owner", role: "owner", grantedBy: null, grantedAt: "2026-01-01T00:00:00.000Z" } as never)
    await db.put("siteRoles", { id: "usr_co", userId: "usr_co", role: "admin", grantedBy: "usr_owner", grantedAt: "2026-01-01T00:00:00.000Z" } as never)
  }
  const appsDeps = (db: CloudDb, storage: ReturnType<typeof fakeStorage>, over: { pgDump?: () => Promise<string | null>; env?: Record<string, string | undefined>; dump?: () => AsyncIterable<Buffer> } = {}): AppsServiceDeps => {
    // The app's own storage client, sending to the stand-in instead of the internet.
    const hook = makeBackupsApp({
      client: (config) => new S3Client(config, { send: storage.send, now: () => new Date(clock), partBytes: 5000, retryDelayMs: 1 }),
      pgDump: over.pgDump ?? (async () => "17.5"),
      dump: over.dump,
      encrypt: FAST,
    })
    return {
      db,
      keyHex: KEY,
      emailKeyHex: deriveSecret("email-config", "super-secret-jwt-token-with-at-least-32-characters-long"),
      env: over.env ?? { DATABASE_URL: "postgres://postgres:pw@db:5432/postgres" },
      adminIds: [],
      now: () => clock,
      emailOf: async () => "mara@example.com",
      circleName: async () => "Tuesday Writers",
      hook: (id) => (id === "backups" ? hook : { ready: false }),
    }
  }
  // 8.8.8.8 is a public address, so it passes the outbound check without a name lookup; the stand-in answers whatever host it's asked.
  const form = { endpoint: "https://8.8.8.8", region: "us-west-004", bucket: "circle-backups", accessKeyId: "AKIAEXAMPLE1234", secretAccessKey: "very-secret-value-1a2b", passphrase: PASSPHRASE, keep: 3 }

  await test("the real app is built, in the map, and says plainly what it does with the passphrase", () => {
    assert.equal(serverApp("backups").ready, true)
    const def = appDef("backups")
    const words = JSON.stringify([def.about, def.sends, def.steps, def.configFields.map((field) => field.help)])
    assert.match(words, /locked inside the circle’s database/)
    assert.match(words, /anyone who had this server’s secret \(JWT_SECRET\) and its database could open that copy/)
    assert.match(words, /backup files in your storage can’t be opened without the passphrase/)
    assert.match(words, /that locked copy would go with it, so keep the passphrase somewhere else too/)
    assert.match(def.sends, /locked with your passphrase before it leaves/)
    assert.match(def.sends, /sees a file it can’t read/)
    assert.doesNotMatch(words, /\bAI\b|\bGPT|\bLLM|OpenAI|Anthropic|Claude|machine learning|artificial intelligence/i)
    assert.deepEqual(def.schedule, { cron: "30 3 * * *", what: "backs up the whole circle" })
    for (const field of ["endpoint", "region", "bucket", "accessKeyId", "secretAccessKey", "passphrase", "keep"]) assert.ok(def.configFields.some((entry) => entry.key === field), field)
    assert.equal(def.configFields.find((field) => field.key === "passphrase")?.type, "secret")
    assert.equal(def.configFields.find((field) => field.key === "secretAccessKey")?.type, "secret")
    assert.equal(formatSize(12_345_678), "12 MB")
  })

  await test("the owner's storage address is checked, the settings are sealed, and the passphrase is never shown again", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = appsDeps(db, fakeStorage())
    const refused = async (endpoint: string, message: RegExp) => {
      const answer = await saveApp(d, "usr_owner", "backups", { config: { ...form, endpoint } })
      assert.equal(answer.ok, false, endpoint)
      assert.match((answer as { message: string }).message, message, endpoint)
    }
    await refused("http://8.8.8.8", /only sends to addresses that start with https/)
    await refused("https://127.0.0.1:9000", /points to this computer or a private network/)
    await refused("https://169.254.169.254", /points to this computer or a private network/)
    await refused("https://192.168.1.20", /points to this computer or a private network/)
    await refused("https://localhost", /points to this computer or a private network/)
    await refused("https://8.8.8.8/?x=1", /anything after a \? or #/)
    await refused("https://user:pw@8.8.8.8", /can’t have a name or password in it/)
    for (const [over, message] of [
      [{ region: "us west" }, /region should be a short name/],
      [{ bucket: "a/b" }, /bucket’s name looks wrong/],
      [{ accessKeyId: "AKIA EXAMPLE" }, /key ID looks wrong/],
      [{ passphrase: "short" }, /at least 12 characters/],
      [{ keep: 0 }, /between 1 and 365/],
    ] as const) {
      const answer = await saveApp(d, "usr_owner", "backups", { config: { ...form, ...over } })
      assert.equal(answer.ok, false)
      assert.match((answer as { message: string }).message, message)
    }
    const saved = await saveApp(d, "usr_owner", "backups", { config: { ...form, endpoint: "https://8.8.8.8/s3/" } })
    assert.ok(saved.ok, JSON.stringify(saved))
    const shown = (saved as { app: { config: Record<string, unknown> } }).app.config
    assert.equal(shown.endpoint, "https://8.8.8.8/s3", "the trailing slash is dropped")
    assert.deepEqual(shown.passphrase, { set: true, ending: null }, "no part of the passphrase is shown")
    assert.deepEqual(shown.secretAccessKey, { set: true, ending: "1a2b" })
    // Nothing the owner typed in secret appears anywhere in what any viewer is sent, and the record holds it only sealed.
    const everything = JSON.stringify([await listApps(d, { userId: "usr_owner", role: "owner" }), await listApps(d, { userId: "usr_co", role: "admin" }), await listApps(d, { userId: "usr_member", role: null })])
    assert.ok(!everything.includes(PASSPHRASE) && !everything.includes("very-secret-value-1a2b"))
    const record = JSON.stringify(await db.get("apps", "backups"))
    assert.ok(!record.includes(PASSPHRASE) && !record.includes("very-secret-value-1a2b") && !record.includes("AKIAEXAMPLE"), "sealed in the database")
    assert.match(record, /"sealed":"v1\./)
    // Co-owners and members see no settings and can't change any.
    for (const viewer of [{ userId: "usr_co", role: "admin" as const }, { userId: "usr_member", role: null }]) assert.equal((await listApps(d, viewer)).apps.find((app) => app.id === "backups")?.config, null)
    // Leaving the passphrase blank when saving other things keeps it.
    const edited = await saveApp(d, "usr_owner", "backups", { config: { bucket: "second-bucket", passphrase: "", secretAccessKey: "" } })
    assert.ok(edited.ok)
    assert.deepEqual((edited as { app: { config: Record<string, unknown> } }).app.config.passphrase, { set: true, ending: null })
  })

  await test("Backups won't be turned on on a server that can't make a backup, and Test says what it found", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const storage = fakeStorage()
    const noDump = appsDeps(db, storage, { pgDump: async () => null })
    assert.ok((await saveApp(noDump, "usr_owner", "backups", { config: form })).ok, "settings can be saved either way")
    const refusedOn = await saveApp(noDump, "usr_owner", "backups", { enabled: true })
    assert.equal(refusedOn.ok, false)
    assert.equal((refusedOn as { status: number }).status, 409)
    assert.match((refusedOn as { message: string }).message, /no pg_dump, which backups need/)
    const noUrl = appsDeps(db, storage, { env: {} })
    assert.match(((await saveApp(noUrl, "usr_owner", "backups", { enabled: true })) as { message: string }).message, /no database address/)
    assert.equal((await getApp(noDump, "backups")).enabled, false)

    const d = appsDeps(db, storage)
    assert.ok((await saveApp(d, "usr_owner", "backups", { enabled: true })).ok)
    assert.equal((await getApp(d, "backups")).enabled, true)

    const tested = await testApp(d, "usr_owner", "backups")
    assert.ok(tested.ok, JSON.stringify(tested))
    assert.match((tested as { message: string }).message, /^It worked\. Ascrivia added a small file to “circle-backups”, read it back and removed it, and pg_dump 17\.5 is ready on this server\. Backups run every night at 03:30 UTC; press Back up now to make the first one\.$/)
    assert.deepEqual([...storage.objects.keys()], [], "the test file is gone again")
    assert.deepEqual(storage.log.map((line) => line.split(" ")[0]), ["PUT", "GET", "DELETE", "GET"], "write, read back, remove, list")

    // A key that can add files but not remove them, which pruning needs.
    storage.faults.push((seen) => (seen.method === "DELETE" ? answer(403, "<Error><Code>AccessDenied</Code></Error>") : null))
    const stuck = await testApp(d, "usr_owner", "backups")
    assert.equal(stuck.ok, false)
    assert.match((stuck as { message: string }).message, /can add files but not remove them, and keeping only the newest backups needs that/)
    assert.equal((await getApp(d, "backups")).status, "error", "a failed test marks an app that's on")
    storage.faults.length = 0

    // pg_dump missing is found by Test too.
    const gone = appsDeps(db, storage, { pgDump: async () => null })
    assert.match(((await testApp(gone, "usr_owner", "backups")) as { message: string }).message, /no pg_dump/)
  })

  await test("the nightly run backs up while the app is on, marks it working, and a failure marks it and tells the owner through Lucy", async () => {
    forgetBackupState()
    const db = createMemoryDb()
    await seedCircle(db)
    const storage = fakeStorage()
    const plain = Buffer.concat([Buffer.from("PGDMP"), randomBytes(12_000)])
    const d = appsDeps(db, storage, { dump: dumpOf(plain) })
    assert.deepEqual(await runAppTask(d, "backups"), { skipped: "not on" }, "off means nothing is sent anywhere")
    assert.equal(storage.log.length, 0)
    await setApp(d, "backups", { enabled: true, config: form, userId: "usr_owner" })
    clock = Date.parse("2026-10-30T03:30:00Z")
    const ran = await runAppTask(d, "backups")
    assert.equal(ran.backedUp, 1)
    assert.equal(ran.removed, 0)
    const stored = [...storage.objects.entries()].filter(([key]) => madeAt(key, NAME))
    assert.equal(stored.length, 1)
    assert.ok((await open(stored[0][1])).bytes.equals(plain), "the nightly backup opens to the dump with the passphrase")
    assert.equal((await getApp(d, "backups")).status, "ok")
    assert.equal((await getApp(d, "backups")).lastRunAt, new Date(clock).toISOString())

    // The storage starts refusing the key: the app needs attention, in plain words, and the owner hears once.
    storage.faults.push(() => answer(403, "<Error><Code>InvalidAccessKeyId</Code></Error>"))
    clock += 24 * 60 * 60_000
    quiet()
    try {
      assert.deepEqual(await runAppTask(d, "backups"), { failed: 1 })
      clock += 60 * 60_000
      assert.deepEqual(await runAppTask(d, "backups"), { failed: 1 })
    } finally {
      loud()
    }
    const record = await getApp(d, "backups")
    assert.equal(record.status, "error")
    assert.match(record.lastError ?? "", /The storage doesn’t know that key ID/)
    const notes = (await db.getAll<Notification>("notifications")).filter((note) => note.kind === "apps")
    assert.equal(notes.length, 1, "told once, however many times it fails in a day")
    assert.equal(notes[0].userId, "usr_owner")
    assert.equal(notes[0].link, "/settings?tab=apps&app=backups")
    assert.match(notes[0].label, /Backups stopped working/)
    assert.equal((await listApps(d, { userId: "usr_owner", role: "owner" })).apps.find((app) => app.id === "backups")?.status, "error")
    assert.equal((await listApps(d, { userId: "usr_member", role: null })).apps.find((app) => app.id === "backups")?.lastError, null, "only the owner sees why")
  })

  await test("Back up now starts a backup in the background and answers at once; it needs the app on and its settings saved", async () => {
    forgetBackupState()
    const db = createMemoryDb()
    await seedCircle(db)
    const storage = fakeStorage()
    const plain = Buffer.concat([Buffer.from("PGDMP"), randomBytes(9000)])
    const d = appsDeps(db, storage)
    // The same stand-ins the app's own hooks get, handed to the backup directly.
    const runtime = (dump: () => AsyncIterable<Buffer>) => ({ client: storage.client({ partBytes: 5000 }), dump, encrypt: FAST })
    const off = await startBackupNow(d, runtime(dumpOf(plain)))
    assert.deepEqual(off, { ok: false, status: 409, message: "Turn on Backups first." })
    await setApp(d, "backups", { enabled: true, userId: "usr_owner" })
    const unsaved = await startBackupNow(d, runtime(dumpOf(plain)))
    assert.deepEqual(unsaved, { ok: false, status: 409, message: "Save its settings first." })
    await setApp(d, "backups", { config: form, userId: "usr_owner" })

    const gate = { release: () => {} }
    const waiting = new Promise<void>((resolve) => (gate.release = resolve))
    async function* held(): AsyncGenerator<Buffer> {
      await waiting
      yield plain
    }
    clock = Date.parse("2026-10-30T09:00:00Z")
    assert.deepEqual(await startBackupNow(d, runtime(held)), { ok: true, started: true })
    assert.equal(isBackupRunning(), true, "it answered while the backup was still going")
    assert.deepEqual(await startBackupNow(d, runtime(held)), { ok: true, started: false }, "a second press doesn't start a second backup")
    gate.release()
    for (let wait = 0; wait < 100 && ((await getApp(d, "backups")).lastRunAt === null || isBackupRunning()); wait += 1) await sleep(20)
    assert.equal(isBackupRunning(), false)
    const record = await getApp(d, "backups")
    assert.equal(record.status, "ok")
    assert.equal(record.lastRunAt, new Date(clock).toISOString())
    const extra = await describeBackups({ ...d, config: form })
    assert.equal(extra.stored.length, 1)
    assert.equal(extra.last?.at, "2026-10-30T09:00:00.000Z")
    assert.ok((await open([...storage.objects.values()][0])).bytes.equals(plain))

    // And when it fails, the app is marked and the owner told, as for the nightly run.
    storage.faults.push(() => answer(404, "<Error><Code>NoSuchBucket</Code></Error>"))
    clock += 60 * 60_000
    quiet()
    try {
      assert.deepEqual(await startBackupNow(d, runtime(dumpOf(plain))), { ok: true, started: true })
      for (let wait = 0; wait < 100 && (await getApp(d, "backups")).status !== "error"; wait += 1) await sleep(20)
    } finally {
      loud()
    }
    assert.equal((await getApp(d, "backups")).status, "error")
    assert.match((await getApp(d, "backups")).lastError ?? "", /bucket “circle-backups” isn’t there/)
    assert.equal((await db.getAll<Notification>("notifications")).filter((note) => note.kind === "apps" && note.userId === "usr_owner").length, 1)
  })

  /* ---------- the Dockerfile and the docs ----------------------------------------------------------------- */

  await test("the image has pg_dump 17 in the runtime stage, and the docs give the restore steps and the format", () => {
    const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8")
    const runtime = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "))
    assert.match(runtime, /apk add --no-cache postgresql17-client/)
    assert.ok(runtime.indexOf("postgresql17-client") < runtime.indexOf("USER node"), "installed while still root")
    const guide = readFileSync(new URL("../docs/deploying.md", import.meta.url), "utf8")
    const section = guide.slice(guide.indexOf("## Backups and restoring"), guide.indexOf("## Moving off Railway"))
    for (const needed of [/backup-tool\.mjs decrypt/, /pg_restore/, /npm run instance/, /TCP Proxy/, /JWT_SECRET/, /passphrase/, /--schema=ascrivia_private/, /verify/]) assert.match(section, needed, String(needed))
    // postgres can't replace the sign-in service's tables; the restore has to be done as supabase_admin (found by restoring into a fresh database).
    assert.equal(section.match(/--dbname="postgres:\/\/supabase_admin:/g)?.length, 1, "the Railway command restores as supabase_admin")
    assert.match(section, /-U supabase_admin -d postgres --clean --if-exists --exit-on-error --single-transaction/, "and so does the Docker one")
    assert.doesNotMatch(section.slice(section.indexOf("### Restoring")), /-U postgres|postgres:\/\/postgres:/, "no restore command runs as postgres")
    const format = readFileSync(new URL("../docs/backup-format.md", import.meta.url), "utf8")
    for (const needed of [/ASCRBKUP/, /scrypt/, /AES-256-GCM/, /last chunk/i, /48 bytes/]) assert.match(format, needed, String(needed))
    assert.ok(existsSync(new URL("./backup-tool.mjs", import.meta.url)))
  })

  /* ---------- the real storage and database, when there are ones ----------------------------------------- */

  const endpoint = process.env.BACKUPS_TEST_S3_ENDPOINT
  if (endpoint && process.env.DATABASE_URL && process.env.BACKUPS_TEST_S3_KEY && process.env.BACKUPS_TEST_S3_SECRET) {
    const real: S3Config = {
      endpoint,
      region: process.env.BACKUPS_TEST_S3_REGION ?? "us-east-1",
      bucket: process.env.BACKUPS_TEST_S3_BUCKET ?? "ascrivia-backups-check",
      accessKeyId: process.env.BACKUPS_TEST_S3_KEY,
      secretAccessKey: process.env.BACKUPS_TEST_S3_SECRET,
    }
    // MinIO is on this computer, which the outbound rules refuse, so this sends with plain fetch.
    const plainSend: S3Send = async (address, options) => {
      const response = await fetch(address, { method: options.method, headers: options.headers, body: options.body ? new Uint8Array(options.body as Buffer) : undefined })
      const body = Buffer.from(await response.arrayBuffer())
      return { status: response.status, ok: response.ok, headers: Object.fromEntries(response.headers.entries()), body, text: () => body.toString("utf8"), json: <T>() => JSON.parse(body.toString("utf8")) as T }
    }
    const client = (partBytes?: number) => new S3Client(real, { send: plainSend, partBytes })

    await test("against a real S3 (MinIO): the bucket, signed requests, one request and parts, listing and removing", async () => {
      // Make the bucket if it isn't there (the client itself never does).
      const url = new URL(`${endpoint.replace(/\/+$/, "")}/${real.bucket}`)
      const signed = signRequest({ method: "PUT", url, headers: { "x-amz-content-sha256": EMPTY_SHA256 }, payloadHash: EMPTY_SHA256, region: real.region, service: "s3", accessKeyId: real.accessKeyId, secretAccessKey: real.secretAccessKey, date: new Date() })
      const made = await fetch(url, { method: "PUT", headers: { "x-amz-content-sha256": EMPTY_SHA256, "x-amz-date": signed.amzDate, authorization: signed.authorization } })
      assert.ok(made.ok || made.status === 409, `bucket: ${made.status} ${await made.text()}`)

      const s3 = client()
      const folder = `ascrivia/check-${randomBytes(4).toString("hex")}/`
      const small = randomBytes(1234)
      await s3.putObject(`${folder}small.bin`, small)
      assert.ok((await s3.getObject(`${folder}small.bin`)).equals(small))
      // 5 MiB is the least S3 allows for every part but the last.
      const big = randomBytes(13 * 1024 * 1024 + 99)
      const uploaded = await client(5 * 1024 * 1024).upload(`${folder}big.bin`, pieces([big.subarray(0, 3_000_000), big.subarray(3_000_000, 9_000_000), big.subarray(9_000_000)]))
      assert.deepEqual(uploaded, { bytes: big.length, parts: 3 })
      const listed = await s3.list(folder)
      assert.deepEqual(listed.map((object) => [object.key.slice(folder.length), object.size]).sort(), [["big.bin", big.length], ["small.bin", small.length]])
      await s3.deleteObject(`${folder}big.bin`)
      await s3.deleteObject(`${folder}small.bin`)
      assert.deepEqual(await s3.list(folder), [])
      // A wrong secret is said to be wrong, in words.
      await assert.rejects(new S3Client({ ...real, secretAccessKey: "not-the-secret" }, { send: plainSend }).list(folder), /didn’t accept the key|doesn’t know that key ID/)
      await assert.rejects(new S3Client({ ...real, bucket: "no-such-bucket-here" }, { send: plainSend }).list(folder), /isn’t there/)
    })

    await test("against a real S3 and a real Postgres: a backup of the circle, opened with the tool, listed by pg_restore", async () => {
      forgetBackupState()
      const db = createMemoryDb()
      const folderName = `real-${randomBytes(3).toString("hex")}`
      const config = { ...real, passphrase: PASSPHRASE, keep: 2 }
      const context = { ...circle(db, config as never), env: { DATABASE_URL: process.env.DATABASE_URL } as Record<string, string | undefined>, keyHex: deriveSecret("apps", folderName.padEnd(40, "x")) }
      const stamps = ["2026-10-28", "2026-10-29", "2026-10-30"]
      const keys: string[] = []
      for (const day of stamps) {
        const result = await runBackup(context, { client: client(), now: () => new Date(`${day}T03:30:00Z`) })
        assert.ok(result)
        keys.push(result.key)
      }
      const left = (await client().list(folderOf(circleFolderName(context.keyHex)))).map((object) => object.key)
      assert.deepEqual(left, keys.slice(1), "the oldest of three was removed")
      const stored = await client().getObject(keys[2], 512 * 1024 * 1024)
      const dir = mkdtempSync(join(tmpdir(), "ascrivia-real-"))
      try {
        const file = join(dir, "backup.dump.enc")
        writeFileSync(file, stored)
        const opened = tool(["decrypt", file], PASSPHRASE)
        assert.equal(opened.status, 0, opened.stderr)
        const listing = spawnSync("pg_restore", ["--list", join(dir, "backup.dump")], { encoding: "utf8" })
        assert.equal(listing.status, 0, listing.stderr)
        assert.match(listing.stdout, /TABLE public records/)
        assert.match(listing.stdout, /SCHEMA - auth|TABLE auth users/)
      } finally {
        rmSync(dir, { recursive: true, force: true })
        for (const key of left) await client().deleteObject(key)
      }
    })
  }

  Object.assign(console, spoken)
  const failed = results.filter((result) => result.error)
  for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
