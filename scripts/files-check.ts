// Checks where the circle keeps files, without the internet or a database: the bucket's addresses (Railway's
// buckets are named in the host, not the path), making the bucket on Railway by itself (the bucket is found or
// made, put in the circle's environment and the app's FILES_ variables pointed at it; not on Railway, not
// connected, changes waiting on the canvas, Railway refusing, waiting before trying again, keys 0.1.2 kept and
// a circle restored into another project), backups copying the bucket's
// files and getting one back, and the books writers add to read (what a file is, an EPUB's text and pictures and a comic's pages, the
// owner's until they share it with the circle, the limits) with an EPUB read the way the browser reads it,
// and pictures nothing uses swept away.
// Run with `npm run test:files`.

import assert from "node:assert/strict"
import { Window } from "happy-dom"
import JSZip from "jszip"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { readCbz, readEpub } from "../lib/epub-import"
import { READER_COVER_ID } from "../lib/reader-book"
import { backUpFiles, fileBackupKey, recoverFile, type BackupFileSource } from "../lib/server/backups/files"
import { S3Client, signRequest, type S3Config, type S3Send } from "../lib/server/backups/s3"
import { sealJson } from "../lib/server/crypto"
import { bucketConfig, environmentBucket, fileStorageView, FILE_STORAGE_ID, RESTARTING, RETRY_MS, setUpFileStorage, type SetUpDeps } from "../lib/server/files"
import type { OutboundOptions, OutboundResponse } from "../lib/server/outbound"
import { setLibraryEntry } from "../lib/server/library"
import { addOwnBook, bookFormatOf, bookPictureKind, bookPicturesUrl, cleanReaderBook, deleteOwnBook, listOwnBooks, listSharedBooks, MAX_BOOK_BYTES, MAX_DATABASE_BOOK_BYTES, ownBookFile, ownBookPicture, READER_TEXT_VERSION, rereadOwnBook, titleFromFileName, updateOwnBook, type OwnBookRecord } from "../lib/server/own-books"
import { picturesMentioned, sweepUnusedPictures, UNUSED_FOR_MS } from "../lib/server/picture-sweep"
import { deriveSecret } from "../lib/server/stack"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

/* ---------- a bucket, as Railway's are: named in the host ---------------------------------------------- */

const answer = (status: number, body: string | Buffer = ""): OutboundResponse => {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body)
  return { status, ok: status >= 200 && status < 300, headers: {}, body: buffer, text: () => buffer.toString("utf8"), json: <T>() => JSON.parse(buffer.toString("utf8")) as T }
}

const BUCKET: S3Config = { endpoint: "https://t3.storageapi.dev", region: "auto", bucket: "files-k2x9q", accessKeyId: "tid_abc", secretAccessKey: "tsec_very_secret", urlStyle: "virtual" }

/** A bucket that checks each request is signed for the address it went to, and names the bucket in the host. */
function fakeBucket(config: S3Config = BUCKET) {
  const objects = new Map<string, Buffer>()
  const addresses: string[] = []
  let missing = false
  const send: S3Send = async (address: string, options: OutboundOptions) => {
    const url = new URL(address)
    addresses.push(`${options.method ?? "GET"} ${url.origin}${url.pathname}`)
    const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]))
    const found = /Credential=[^/]+\/\d{8}\/[^/]+\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(headers.authorization ?? "")
    assert.ok(found, "the request is signed")
    const date = headers["x-amz-date"]
    const extra: Record<string, string> = {}
    for (const name of found[1].split(";")) if (name !== "host" && name !== "x-amz-date") extra[name] = headers[name]
    const again = signRequest({
      method: options.method ?? "GET",
      url,
      headers: extra,
      payloadHash: headers["x-amz-content-sha256"],
      region: config.region,
      service: "s3",
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      date: new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${date.slice(9, 11)}:${date.slice(11, 13)}:${date.slice(13, 15)}Z`),
    })
    assert.equal(again.authorization.split("Signature=")[1], found[2], "signed for the host it went to")
    if (missing) return answer(404, "<Error><Code>NoSuchBucket</Code></Error>")
    assert.equal(url.host, `${config.bucket}.t3.storageapi.dev`, "the bucket is in the host")
    const key = decodeURIComponent(url.pathname.slice(1))
    const method = options.method ?? "GET"
    if (method === "GET" && key === "") {
      const prefix = url.searchParams.get("prefix") ?? ""
      const names = [...objects.keys()].filter((name) => name.startsWith(prefix)).sort()
      return answer(200, `<ListBucketResult><IsTruncated>false</IsTruncated>${names.map((name) => `<Contents><Key>${name}</Key><LastModified>2026-12-01T00:00:00.000Z</LastModified><Size>${objects.get(name)!.length}</Size></Contents>`).join("")}</ListBucketResult>`)
    }
    if (method === "GET") {
      const stored = objects.get(key)
      return stored ? answer(200, stored) : answer(404, "<Error><Code>NoSuchKey</Code></Error>")
    }
    if (method === "PUT") {
      objects.set(key, Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body ?? ""))
      return answer(200)
    }
    if (method === "DELETE") {
      objects.delete(key)
      return answer(204)
    }
    return answer(400, "<Error><Code>InvalidRequest</Code></Error>")
  }
  return { send, objects, addresses, client: () => new S3Client(config, { send, retryDelayMs: 1 }), lose: () => (missing = true) }
}

/* ---------- Railway, as a stand-in for fetch ------------------------------------------------------------ */

const SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"
const ENV = { RAILWAY_PROJECT_ID: "proj-1", RAILWAY_ENVIRONMENT_ID: "env-1", RAILWAY_SERVICE_ID: "svc-ascrivia", RAILWAY_PROJECT_NAME: "Tuesday Writers", DATABASE_URL: "postgres://x" }
const realFetch = globalThis.fetch

interface RailwayWorld {
  buckets: { id: string; name: string }[]
  made: unknown[]
  // The buckets in the circle's environment, and the ones waiting with other changes on the canvas: id → region.
  placed: Record<string, string>
  staged: Record<string, string>
  // How many changes the owner has waiting on the canvas.
  unmerged: number
  // Each time the circle set its app's variables.
  variables: Record<string, string>[]
  refuse?: string
}

const railwayWorld = (start: Partial<RailwayWorld> = {}): RailwayWorld => ({ buckets: [], made: [], placed: {}, staged: {}, unmerged: 0, variables: [], ...start })

function serveRailway(world: RailwayWorld) {
  const queries: string[] = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, any> }
    queries.push(query)
    const data = (value: unknown) => Response.json({ data: value })
    const regions = (patch: { buckets: Record<string, { region: string; isCreated: boolean }> }) => Object.fromEntries(Object.entries(patch.buckets).map(([id, entry]) => [id, entry.region]))
    if (world.refuse && query.includes(world.refuse)) return Response.json({ errors: [{ message: "Not Authorized" }] })
    if (query.includes("projectToken")) return data({ projectToken: { projectId: "proj-1", environmentId: "env-1" } })
    if (query.includes("buckets")) return data({ project: { buckets: { edges: world.buckets.map((node) => ({ node })) } } })
    if (query.includes("project(id")) return data({ project: { name: "Tuesday Writers" } })
    if (query.includes("bucketCreate")) {
      world.made.push(variables.input)
      const bucket = { id: `bkt-${world.buckets.length + 1}`, name: variables.input.name }
      world.buckets.push(bucket)
      return data({ bucketCreate: { id: bucket.id } })
    }
    if (query.includes("environmentPatchCommit")) {
      Object.assign(world.placed, regions(variables.patch))
      return data({ environmentPatchCommit: "commitChanges/env-1/1" })
    }
    if (query.includes("environmentStageChanges")) {
      Object.assign(world.staged, regions(variables.input))
      return data({ environmentStageChanges: { id: "patch-1" } })
    }
    if (query.includes("environment(id")) {
      const buckets = Object.fromEntries(Object.entries(world.placed).map(([id, region]) => [id, { region }]))
      return data({ environment: { unmergedChangesCount: world.unmerged || null, config: { buckets, services: { "svc-ascrivia": { deploy: { multiRegionConfig: { iad: { numReplicas: 1 } } } } } } } })
    }
    if (query.includes("variableCollectionUpsert")) {
      assert.deepEqual([variables.input.projectId, variables.input.environmentId, variables.input.serviceId], ["proj-1", "env-1", "svc-ascrivia"], "on the circle's own app")
      world.variables.push(variables.input.variables)
      return data({ variableCollectionUpsert: true })
    }
    return Response.json({ errors: [{ message: `unexpected ${query.slice(0, 40)}` }] })
  }) as typeof fetch
  return queries
}

// What the circle sets its app's variables to: references Railway fills in with the bucket's address and keys.
const POINTED = {
  FILES_BUCKET: "${{files.BUCKET}}",
  FILES_ENDPOINT: "${{files.ENDPOINT}}",
  FILES_ACCESS_KEY_ID: "${{files.ACCESS_KEY_ID}}",
  FILES_SECRET_ACCESS_KEY: "${{files.SECRET_ACCESS_KEY}}",
  FILES_REGION: "${{files.REGION}}",
}
// The app's variables once Railway has filled them in and redeployed it.
const REDEPLOYED = { ...ENV, FILES_BUCKET: BUCKET.bucket, FILES_ENDPOINT: BUCKET.endpoint, FILES_ACCESS_KEY_ID: BUCKET.accessKeyId, FILES_SECRET_ACCESS_KEY: BUCKET.secretAccessKey, FILES_REGION: "auto" }

/* ---------- books -------------------------------------------------------------------------------------- */

const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n")
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00])

// A tiny PNG, for a cover.
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex")
// A PNG 640 by 480, as far as its header says, and the first bytes of a JPEG and a GIF.
const WIDE_PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000280000001e00806000000", "hex")
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00])
const GIF = Buffer.from("GIF89a\x20\x00\x10\x00", "latin1")

/** An EPUB with pictures: one in the words, one alone on its page, one that isn't a picture at all. */
async function picturedEpub(): Promise<Blob> {
  const zip = new JSZip()
  zip.file("mimetype", "application/epub+zip")
  zip.file("META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Atlas</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/><itemref idref="c"/></spine></package>`,
  )
  const page = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink"><head><title>x</title></head><body>${body}</body></html>`
  zip.file("OEBPS/a.xhtml", page(`<p>The coast, as drawn:</p><img src="art/coast%20map.png" alt="The coast"/><img src="art/evil.png" alt="x"/><img src="art/coast%20map.png"/>`))
  zip.file("OEBPS/b.xhtml", page(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><image xlink:href="art/plate.jpg"/></svg>`))
  zip.file("OEBPS/c.xhtml", page(`<p>The end.</p>`))
  zip.file("OEBPS/art/coast map.png", WIDE_PNG)
  zip.file("OEBPS/art/plate.jpg", JPEG)
  zip.file("OEBPS/art/evil.png", `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`)
  return new Blob([await zip.generateAsync({ type: "arraybuffer" })], { type: "application/epub+zip" })
}

/** A comic: pages named out of order, and what a Mac and dotfiles leave in a zip. */
async function comicFile(info = true): Promise<Blob> {
  const zip = new JSZip()
  zip.file("Vol 1/10.jpg", JPEG)
  zip.file("Vol 1/2.jpg", JPEG)
  zip.file("Vol 1/1.png", WIDE_PNG)
  zip.file("__MACOSX/Vol 1/._1.png", "junk")
  zip.file("Vol 1/.thumb.jpg", JPEG)
  zip.file("Vol 1/notes.txt", "not a page")
  if (info) zip.file("ComicInfo.xml", `<?xml version="1.0"?><ComicInfo><Title>Night Harbour</Title><Series>Harbour Lights</Series><Number>2</Number><Writer>Ada Wren</Writer><Manga>YesAndRightToLeft</Manga></ComicInfo>`)
  return new Blob([await zip.generateAsync({ type: "arraybuffer" })], { type: "application/vnd.comicbook+zip" })
}

// How EPUB 3 says a book is in a series (a "set" it's also in comes first, to be passed over), and how calibre does.
const SERIES_META = {
  none: "",
  epub3:
    '<meta property="belongs-to-collection" id="set">Lighthouse Omnibus</meta><meta refines="#set" property="collection-type">set</meta>' +
    '<meta property="belongs-to-collection" id="s1">The Keepers</meta><meta refines="#s1" property="collection-type">series</meta><meta refines="#s1" property="group-position">2</meta>',
  calibre: '<meta name="calibre:series" content="The Keepers"/><meta name="calibre:series_index" content="3.0"/>',
}

async function epubFile(options: { nav?: boolean; ncx?: boolean; lockChapters?: boolean; fontsOnly?: boolean; cover?: "epub3" | "epub2"; series?: "epub3" | "calibre" } = {}): Promise<Blob> {
  const zip = new JSZip()
  zip.file("mimetype", "application/epub+zip")
  zip.file("META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
  const manifest = [
    `<item id="c1" href="text/one.xhtml" media-type="application/xhtml+xml"/>`,
    `<item id="c2" href="text/two%20words.xhtml" media-type="application/xhtml+xml"/>`,
    `<item id="blank" href="text/blank.xhtml" media-type="application/xhtml+xml"/>`,
    options.nav === false ? "" : `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    options.ncx ? `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>` : "",
    options.cover ? `<item id="art" href="images/front.png" media-type="image/png"${options.cover === "epub3" ? ' properties="cover-image"' : ""}/>` : "",
  ].join("")
  if (options.cover) zip.file("OEBPS/images/front.png", PNG)
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The  Lighthouse</dc:title><dc:creator>Ada Wren</dc:creator><dc:creator>Sam Holt</dc:creator>${options.cover === "epub2" ? '<meta name="cover" content="art"/>' : ""}${SERIES_META[options.series ?? "none"]}</metadata><manifest>${manifest}</manifest><spine${options.ncx ? ' toc="ncx"' : ""}><itemref idref="nav"/><itemref idref="c1"/><itemref idref="blank"/><itemref idref="c2"/></spine></package>`,
  )
  const page = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title><script>alert(1)</script></head><body>${body}</body></html>`
  zip.file("OEBPS/text/one.xhtml", page(`<h1>One</h1><p onclick="steal()">It was <em>night</em>. <a href="two%20words.xhtml#start">Next</a> <a href="https://example.com/">site</a></p><img src="../images/a.png"/><script>alert(2)</script>`))
  zip.file("OEBPS/text/two words.xhtml", page(`<h2>Second heading</h2><p>Morning came.</p>`))
  zip.file("OEBPS/text/blank.xhtml", page(`<div><img src="../images/cover.png"/></div>`))
  if (options.nav !== false) {
    zip.file("OEBPS/nav.xhtml", page(`<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="text/one.xhtml">Chapter One: Night</a></li><li><a href="text/two%20words.xhtml#start">Chapter Two</a></li></ol></nav>`))
  }
  if (options.ncx) {
    zip.file(
      "OEBPS/toc.ncx",
      `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap><navPoint id="p1"><navLabel><text>From the NCX</text></navLabel><content src="text/one.xhtml"/></navPoint></navMap></ncx>`,
    )
  }
  if (options.lockChapters || options.fontsOnly) {
    const uri = options.lockChapters ? "OEBPS/text/one.xhtml" : "OEBPS/fonts/serif.otf"
    zip.file("META-INF/encryption.xml", `<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData></encryption>`)
  }
  return new Blob([await zip.generateAsync({ type: "arraybuffer" })], { type: "application/epub+zip" })
}

async function main() {
  const quiet = { warn: console.warn, error: console.error }
  const hush = () => Object.assign(console, { warn: () => {}, error: () => {} })
  const speak = () => Object.assign(console, quiet)

  /* ---------- the bucket's address ---------- */

  await test("a Railway bucket is named in the host, and the path holds only the file's name", async () => {
    const bucket = fakeBucket()
    const client = bucket.client()
    await client.putObject("media/img_abc", Buffer.from("hello"), "image/png")
    assert.deepEqual(await client.getObjectIfThere("media/img_abc", 100), Buffer.from("hello"))
    assert.equal(await client.getObjectIfThere("media/img_missing", 100), null, "a missing file is null")
    assert.deepEqual((await client.list("media/")).map((entry) => entry.key), ["media/img_abc"])
    assert.deepEqual(bucket.addresses.slice(0, 3), ["PUT https://files-k2x9q.t3.storageapi.dev/media/img_abc", "GET https://files-k2x9q.t3.storageapi.dev/media/img_abc", "GET https://files-k2x9q.t3.storageapi.dev/media/img_missing"])
    assert.equal(bucket.addresses[3], "GET https://files-k2x9q.t3.storageapi.dev/")
    bucket.lose()
    await assert.rejects(client.getObjectIfThere("media/img_abc", 100), "a missing bucket isn't a missing file")
  })

  await test("the FILES_ variables name a bucket of the owner's own, which Ascrivia then uses as it is", () => {
    assert.equal(environmentBucket({}), null)
    assert.equal(environmentBucket({ FILES_BUCKET: "b", FILES_ENDPOINT: "https://s3.example.com" }), null, "not without keys")
    assert.deepEqual(environmentBucket({ FILES_BUCKET: "b", FILES_ENDPOINT: "https://s3.example.com/", FILES_ACCESS_KEY_ID: "k", FILES_SECRET_ACCESS_KEY: "s" }), {
      endpoint: "https://s3.example.com",
      region: "auto",
      bucket: "b",
      accessKeyId: "k",
      secretAccessKey: "s",
      urlStyle: "virtual",
    })
    assert.equal(environmentBucket({ FILES_BUCKET: "b", FILES_ENDPOINT: "https://minio.example.com", FILES_ACCESS_KEY_ID: "k", FILES_SECRET_ACCESS_KEY: "s", FILES_URL_STYLE: "path", FILES_REGION: "us-east-1" })?.urlStyle, "path")
  })

  /* ---------- making the bucket ---------- */

  const access = await import("../lib/server/railway-access")
  const setUp = (db: CloudDb, bucket: ReturnType<typeof fakeBucket>, env: Record<string, string> = ENV, now = Date.now()): SetUpDeps => ({
    db,
    keyHex: deriveSecret("file-storage", SECRET),
    env,
    now: () => now,
    railway: { db, keyHex: deriveSecret("railway-access", SECRET), env, now: () => now },
    s3: { send: bucket.send, retryDelayMs: 1 },
  })
  const connect = async (db: CloudDb, world: RailwayWorld) => {
    serveRailway(world)
    await access.saveRailwayAccess({ db, keyHex: deriveSecret("railway-access", SECRET), env: ENV }, "usr_owner", { method: "token", token: "project-token-123" })
  }

  await test("off Railway, and before Railway is connected, nothing is made", async () => {
    const db = createMemoryDb()
    const bucket = fakeBucket()
    assert.equal(await setUpFileStorage({ ...setUp(db, bucket), env: {} }), "not-railway")
    assert.equal(await setUpFileStorage(setUp(db, bucket)), "not-connected")
    assert.deepEqual(await fileStorageView(setUp(db, bucket)), { where: "database", source: null, bucket: null, problem: null })
  })

  await test("connected, the bucket is made, put in the circle's environment near the app, and the app pointed at it", async () => {
    const db = createMemoryDb()
    const bucket = fakeBucket()
    const world = railwayWorld({ buckets: [{ id: "bkt-other", name: "photos" }] })
    try {
      await connect(db, world)
      assert.equal(await setUpFileStorage(setUp(db, bucket)), "made")
      assert.deepEqual(world.made, [{ projectId: "proj-1", name: "files" }])
      assert.deepEqual(world.placed, { "bkt-2": "iad" }, "in the environment, in the region the app runs in")
      assert.deepEqual(world.variables, [POINTED])
      assert.deepEqual(await fileStorageView(setUp(db, bucket)), { where: "database", source: null, bucket: null, problem: RESTARTING })
      assert.equal(await setUpFileStorage(setUp(db, bucket, ENV, Date.now() + RETRY_MS * 4)), "waiting", "Railway's redeploy brings the variables, so they aren't set again")
      assert.equal(await setUpFileStorage(setUp(db, bucket), { force: true }), "made", "the owner's button sets them again")
      assert.equal(world.made.length, 1, "without a second bucket")
      assert.equal(world.variables.length, 2)
      assert.equal(await setUpFileStorage(setUp(db, bucket, REDEPLOYED)), "ready")
      assert.deepEqual(await fileStorageView(setUp(db, bucket, REDEPLOYED)), { where: "bucket", source: "environment", bucket: "files-k2x9q", problem: null })
    } finally {
      globalThis.fetch = realFetch
    }
  })

  await test("a bucket named files is used rather than another made, and put in the environment if it was only made for the project", async () => {
    const db = createMemoryDb()
    const world = railwayWorld({ buckets: [{ id: "bkt-mine", name: "files" }], placed: { "bkt-mine": "sjc" } })
    try {
      await connect(db, world)
      assert.equal(await setUpFileStorage(setUp(db, fakeBucket())), "made")
      assert.equal(world.made.length, 0)
      assert.deepEqual(world.placed, { "bkt-mine": "sjc" }, "already there, so left as it is")
      assert.deepEqual(world.variables, [POINTED])
      // As 0.1.2 and 0.1.3 left it: made for the project, never put in the environment.
      const db2 = createMemoryDb()
      const halfMade = railwayWorld({ buckets: [{ id: "bkt-half", name: "files" }] })
      await connect(db2, halfMade)
      assert.equal(await setUpFileStorage(setUp(db2, fakeBucket())), "made")
      assert.deepEqual(halfMade.placed, { "bkt-half": "iad" })
      assert.equal(halfMade.made.length, 0)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  await test("with changes waiting on Railway's canvas the bucket waits with them, Railway refusing says what to do, and it waits before trying again", async () => {
    const db = createMemoryDb()
    const world = railwayWorld({ unmerged: 2 })
    const start = Date.now()
    hush()
    try {
      await connect(db, world)
      assert.equal(await setUpFileStorage(setUp(db, fakeBucket(), ENV, start)), "failed")
      assert.deepEqual([world.staged, world.placed], [{ "bkt-1": "iad" }, {}], "staged with the owner's changes, not deployed with them")
      assert.equal(world.variables.length, 0, "the app isn't pointed at a bucket that isn't there yet")
      assert.match((await fileStorageView(setUp(db, fakeBucket()))).problem ?? "", /Press Deploy there/)
      assert.equal(await setUpFileStorage(setUp(db, fakeBucket(), ENV, start + 60_000)), "waiting")
      // The owner deploys what was waiting; then Railway won't let the circle set its variables.
      Object.assign(world, { unmerged: 0, placed: world.staged, staged: {}, refuse: "variableCollectionUpsert" })
      assert.equal(await setUpFileStorage(setUp(db, fakeBucket(), ENV, start + 60_000), { force: true }), "failed", "the owner's button tries now")
      assert.match((await fileStorageView(setUp(db, fakeBucket()))).problem ?? "", /Create → Bucket and name it “files”, then give the ascrivia service the FILES_ variables/)
      world.refuse = undefined
      assert.equal(await setUpFileStorage(setUp(db, fakeBucket(), ENV, start + 60_000 + RETRY_MS + 1)), "made", "and by itself once it's waited")
      assert.deepEqual([world.made.length, world.variables.length], [1, 1])
      assert.equal((await fileStorageView(setUp(db, fakeBucket()))).problem, RESTARTING)
    } finally {
      globalThis.fetch = realFetch
      speak()
    }
  })

  await test("a bucket whose keys 0.1.2 kept is still used, only in its own project, and the app is pointed at it once those keys stop working", async () => {
    const db = createMemoryDb()
    const keyHex = deriveSecret("file-storage", SECRET)
    const earlier = new Date(Date.now() - 2 * RETRY_MS).toISOString()
    await db.put("accountSecrets", { id: FILE_STORAGE_ID, sealed: sealJson(keyHex, BUCKET, "ascrivia:file-storage:v1"), projectId: "proj-1", environmentId: "env-1", bucket: BUCKET.bucket, problem: null, triedAt: earlier })
    assert.deepEqual((await bucketConfig(setUp(db, fakeBucket())))?.config, BUCKET)
    assert.deepEqual(await fileStorageView(setUp(db, fakeBucket())), { where: "bucket", source: "railway", bucket: "files-k2x9q", problem: null })
    const elsewhere = { ...ENV, RAILWAY_PROJECT_ID: "proj-2" }
    assert.equal(await bucketConfig(setUp(db, fakeBucket(), elsewhere)), null, "a circle restored into another project doesn't use the old project's bucket")
    assert.equal((await fileStorageView(setUp(db, fakeBucket(), elsewhere))).where, "database")
    const world = railwayWorld({ buckets: [{ id: "bkt-1", name: "files" }], placed: { "bkt-1": "iad" } })
    hush()
    try {
      await connect(db, world)
      assert.equal(await setUpFileStorage(setUp(db, fakeBucket())), "ready", "without a check, the kept keys are used")
      assert.equal(await setUpFileStorage(setUp(db, fakeBucket()), { recheck: true }), "ready", "keys that still work are kept")
      const rekeyed = fakeBucket({ ...BUCKET, accessKeyId: "tid_new", secretAccessKey: "tsec_new" })
      assert.equal(await setUpFileStorage(setUp(db, rekeyed), { recheck: true }), "made", "reset on Railway: the app is pointed at the bucket instead")
      assert.deepEqual(world.variables, [POINTED])
      assert.deepEqual((await bucketConfig(setUp(db, rekeyed)))?.config, BUCKET, "and the kept keys stay until the redeploy: the files are only there")
    } finally {
      globalThis.fetch = realFetch
      speak()
    }
  })

  /* ---------- backups ---------- */

  await test("backups copy each new file once, locked, and give one back when the bucket loses it", async () => {
    const storage = fakeBucket({ ...BUCKET, bucket: "backups-1" })
    const client = storage.client()
    const files = new Map([
      ["img_one", Buffer.from("a picture")],
      ["file_two", Buffer.alloc(9000, 7)],
    ])
    const source: BackupFileSource = { list: async () => [...files].map(([id, bytes]) => ({ id, size: bytes.length })), read: async (id) => files.get(id) ?? null }
    const input = { name: "tuesday", passphrase: "correct horse battery staple", keep: 14, source, gone: {}, now: new Date("2026-12-01T00:00:00Z"), deadline: Date.now() + 60_000, encrypt: { logN: 10, chunkLog2: 12 } }
    const first = await backUpFiles(client, input)
    assert.equal(first.copied, 2)
    assert.ok(!storage.objects.get(fileBackupKey("tuesday", "img_one"))?.includes(Buffer.from("a picture")), "the copy is locked")
    assert.equal((await backUpFiles(client, input)).copied, 0, "nothing twice")
    assert.deepEqual(await recoverFile(client, "tuesday", input.passphrase, "file_two", 9000), files.get("file_two"))
    hush()
    const wrong = await recoverFile(client, "tuesday", "the wrong passphrase", "img_one", 9).finally(speak)
    assert.equal(wrong, null)
    assert.equal(await recoverFile(client, "tuesday", input.passphrase, "img_unknown", 9), null)

    files.delete("img_one")
    const later = await backUpFiles(client, { ...input, now: new Date("2026-12-05T00:00:00Z") })
    assert.deepEqual(Object.keys(later.gone), [fileBackupKey("tuesday", "img_one")], "a deleted file's copy is kept a while")
    const much = await backUpFiles(client, { ...input, gone: later.gone, now: new Date("2026-12-20T00:00:00Z") })
    assert.equal(much.removed, 1, "and removed after the days backups are kept")
    assert.equal(storage.objects.has(fileBackupKey("tuesday", "img_one")), false)

    files.set("img_three", Buffer.from("x"))
    assert.equal((await backUpFiles(client, { ...input, deadline: 0 })).left, 1, "past the time it has, the rest wait for the next night")
  })

  /* ---------- books ---------- */

  await test("a book is a PDF or an EPUB by its first bytes, whatever its name", () => {
    assert.equal(bookFormatOf(PDF), "pdf")
    assert.equal(bookFormatOf(ZIP), "epub")
    assert.equal(bookFormatOf(Buffer.from("<html>")), null)
    assert.equal(bookFormatOf(new Uint8Array()), null)
    assert.equal(titleFromFileName("the-hobbit_v2.pdf"), "the hobbit v2")
    assert.equal(titleFromFileName(".pdf"), "Untitled")
  })

  await test("an EPUB's text is cleaned again on the server, empty chapters dropped, the cover first", async () => {
    const book = await cleanReaderBook(
      {
        title: "  The   Lighthouse ",
        author: "Ada Wren",
        chapters: [
          { title: "One", html: `<p onclick="x()">Night <script>alert(1)</script><img src="x" onerror="y()"></p><iframe src="https://example.com"></iframe>` },
          { title: "", html: "<div>   </div>" },
          { title: "", html: "<p>Morning came, slowly.</p>" },
        ],
      },
      "fallback",
    )
    assert.equal(book.title, "The Lighthouse")
    assert.equal(book.chapters[0].id, READER_COVER_ID)
    assert.deepEqual(book.chapters.slice(1).map((chapter) => [chapter.id, chapter.title, chapter.wordCount]), [["c1", "One", 1], ["c2", "Chapter 2", 3]])
    assert.doesNotMatch(book.chapters[1].html, /script|onclick|onerror|iframe|alert/)
    await assert.rejects(cleanReaderBook({ chapters: [{ html: "<p> </p>" }] }, "x"), /couldn’t find any text/)
    await assert.rejects(cleanReaderBook(null, "x"), /didn’t arrive/)
    await assert.rejects(cleanReaderBook({ chapters: [{ html: `<img src="zip:a.png">` }] }, "x"), /couldn’t find any text/, "a picture nobody kept is no page")
  })

  await test("a book's pictures are read for what they are: PNG, JPEG, WebP or GIF, never anything else", () => {
    assert.deepEqual(bookPictureKind(WIDE_PNG), { mime: "image/png", width: 640, height: 480 })
    assert.deepEqual(bookPictureKind(GIF), { mime: "image/gif", width: 32, height: 16 })
    assert.equal(bookPictureKind(JPEG)?.mime, "image/jpeg")
    assert.equal(bookPictureKind(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`)), null)
    assert.equal(bookPictureKind(Buffer.from("<html><script>alert(1)</script>")), null)
  })

  await test("books are kept for the one who added them, and nobody else can list, open or remove them", async () => {
    const db = createMemoryDb()
    const mine = { db, userId: "usr_a", hasBucket: true }
    const theirs = { db, userId: "usr_b" }
    const epub = await addOwnBook(mine, { file: new Blob([ZIP, Buffer.alloc(100)]), fileName: "lighthouse.epub", text: { title: "The Lighthouse", author: "Ada Wren", chapters: [{ title: "One", html: "<p>It was night.</p>" }] } })
    const pdf = await addOwnBook(mine, { file: new Blob([PDF]), fileName: "field-notes.pdf", title: "", author: "Sam" })
    assert.deepEqual([epub.format, epub.title, epub.author, epub.words], ["epub", "The Lighthouse", "Ada Wren", 3])
    assert.deepEqual([pdf.format, pdf.title, pdf.author, pdf.bytes], ["pdf", "field notes", "Sam", PDF.length])
    assert.deepEqual((await listOwnBooks(mine)).map((book) => book.id).sort(), [epub.id, pdf.id].sort())
    assert.deepEqual(await listOwnBooks(theirs), [])
    assert.equal(await ownBookFile(theirs, pdf.id, "file"), null)
    assert.equal(await ownBookFile(theirs, epub.id, "text"), null)
    assert.equal(await deleteOwnBook(theirs, epub.id), false)

    const text = await ownBookFile(mine, epub.id, "text")
    assert.equal(JSON.parse(await text!.blob.text()).chapters[1].html, "<p>It was night.</p>")
    assert.equal((await ownBookFile(mine, pdf.id, "file"))?.blob.type, "application/pdf")
    assert.equal(await ownBookFile(mine, pdf.id, "text"), null, "a PDF has no text of its own")
    const files = await db.find<{ id: string }>("media", { ownerId: "usr_a" })
    assert.equal(files.length, 3, "the EPUB, its text and the PDF")
    assert.ok(files.every((file) => file.id.startsWith("file_")), "not img_ ids, which /api/media/[id] gives anyone with the link")

    assert.equal(await deleteOwnBook(mine, epub.id), true)
    assert.equal((await db.find("media", { ownerId: "usr_a" })).length, 1, "its files go with it")
  })

  await test("a book is shared with the circle only when its owner says they may, and never with anyone blocked", async () => {
    const db = createMemoryDb()
    for (const [id, displayName] of [["usr_a", "Ada"], ["usr_b", "Bo"], ["usr_c", "Cy"]]) await db.put("users", { id, displayName })
    const mine = { db, userId: "usr_a", hasBucket: true }
    const theirs = { db, userId: "usr_b" }
    const book = await addOwnBook(mine, { file: new Blob([PDF]), fileName: "light-keepers.pdf", title: "Instructions to Light-Keepers", author: "" })
    assert.deepEqual([book.shared, book.mine, book.genres, book.coverId], [false, true, [], null])
    assert.deepEqual(await listSharedBooks(theirs), [])

    await assert.rejects(updateOwnBook(mine, book.id, { shared: true }), /say that you wrote it/)
    const shared = await updateOwnBook(mine, book.id, { shared: true, rights: true, title: "  Instructions  to Light-Keepers, 1881 ", genres: ["Research", "research", " Lighthouses "] })
    assert.deepEqual([shared?.shared, shared?.title, shared?.genres], [true, "Instructions to Light-Keepers, 1881", ["Research", "Lighthouses"]])
    assert.ok(shared?.sharedAt)
    const seen = await listSharedBooks(theirs)
    assert.deepEqual(seen.map((entry) => [entry.id, entry.mine, entry.ownerName]), [[book.id, false, "Ada"]])
    assert.deepEqual(await listSharedBooks(mine), [], "their own aren't listed twice")
    assert.equal((await ownBookFile(theirs, book.id, "file"))?.blob.type, "application/pdf")
    assert.equal(await updateOwnBook(theirs, book.id, { title: "Mine now" }), null, "only its owner changes it")
    assert.equal(await deleteOwnBook(theirs, book.id), false)

    await db.put("blocks", { id: "usr_a:usr_c", blockerId: "usr_a", blockedId: "usr_c", createdAt: "" })
    assert.deepEqual(await listSharedBooks({ db, userId: "usr_c" }), [])
    assert.equal(await ownBookFile({ db, userId: "usr_c" }, book.id, "file"), null)

    await assert.rejects(updateOwnBook(mine, book.id, { title: "  " }), /Give the book a title/)
    await assert.rejects(updateOwnBook(mine, book.id, { genres: ["a", "b", "c", "d", "e", "f", "g"] }), /up to 6 genres/)
    await assert.rejects(updateOwnBook(mine, book.id, { coverId: "img_nothere" }), /cover didn’t arrive/)
    await db.put("media", { id: "img_bos", ownerId: "usr_b", blob: new Blob([PNG], { type: "image/png" }), mime: "image/png", width: 1, height: 1, createdAt: "" })
    await assert.rejects(updateOwnBook(mine, book.id, { coverId: "img_bos" }), /cover didn’t arrive/, "not someone else's picture")
    await db.put("media", { id: "img_adas", ownerId: "usr_a", blob: new Blob([PNG], { type: "image/png" }), mime: "image/png", width: 1, height: 1, createdAt: "" })
    assert.equal((await updateOwnBook(mine, book.id, { coverId: "img_adas" }))?.coverId, "img_adas")
    const inSeries = await updateOwnBook(mine, book.id, { series: "  Light-Keeping ", seriesIndex: 2.5 })
    assert.deepEqual([inSeries?.series, inSeries?.seriesIndex], ["Light-Keeping", 2.5])
    assert.equal((await updateOwnBook(mine, book.id, { seriesIndex: -1 }))?.seriesIndex, null, "not a number in a series")
    await updateOwnBook(mine, book.id, { seriesIndex: 4 })
    const outOfSeries = await updateOwnBook(mine, book.id, { series: " " })
    assert.deepEqual([outOfSeries?.series, outOfSeries?.seriesIndex], [null, null], "out of a series, it has no number in one")

    // The circle's owner can stop sharing it, and do nothing else.
    assert.equal(await updateOwnBook({ ...theirs, canTakeDown: true }, book.id, { title: "x" }), null)
    assert.equal((await updateOwnBook({ ...theirs, canTakeDown: true }, book.id, { shared: false }))?.shared, false)
    assert.deepEqual(await listSharedBooks(theirs), [])
    assert.equal(await ownBookFile(theirs, book.id, "file"), null)
    assert.equal((await listOwnBooks(mine))[0].title, "Instructions to Light-Keepers, 1881", "its owner keeps it")

    // Gone for good: its cover and the shelves it was on go with it.
    await updateOwnBook(mine, book.id, { shared: true, rights: true })
    await setLibraryEntry(theirs, { book: `own:${book.id}`, status: "want" })
    assert.equal(await deleteOwnBook(mine, book.id), true)
    assert.equal(await db.get("media", "img_adas"), null)
    assert.deepEqual(await db.find("libraryEntries", {}), [])
  })

  await test("only an EPUB or a PDF, within the size the circle takes", async () => {
    const db = createMemoryDb()
    const deps = { db, userId: "usr_a", hasBucket: false }
    await assert.rejects(addOwnBook(deps, { file: new Blob(["<html>"]), fileName: "a.epub" }), /Choose an EPUB, a PDF or a comic/)
    await assert.rejects(addOwnBook(deps, { file: new Blob([]), fileName: "a.pdf" }), /empty/)
    await assert.rejects(addOwnBook(deps, { file: new Blob([PDF, Buffer.alloc(MAX_BOOK_BYTES.database)]), fileName: "a.pdf" }), /bigger than the 15 MB/)
    await assert.rejects(addOwnBook(deps, { file: new Blob([ZIP]), fileName: "a.epub" }), /text didn’t arrive/, "an EPUB comes with its text")
    assert.equal((await db.find("media", {})).length, 0, "nothing kept from any of those")
    // Without a bucket, the whole circle's books share the database's room.
    await db.put("ownBooks", { id: "book_other", ownerId: "usr_b", bytes: MAX_DATABASE_BOOK_BYTES - 1024 })
    await assert.rejects(addOwnBook(deps, { file: new Blob([PDF, Buffer.alloc(2048)]), fileName: "a.pdf" }), /fill the room the database has/)
    assert.ok(await addOwnBook({ ...deps, hasBucket: true }, { file: new Blob([PDF, Buffer.alloc(2048)]), fileName: "a.pdf" }), "a bucket has room")
  })

  /* ---------- reading an EPUB, as the browser does ---------- */

  const window = new Window()
  Object.assign(globalThis, { DOMParser: window.DOMParser })
  try {
    await test("an EPUB's chapters come in reading order, named from its contents, with links inside the book taken off", async () => {
      const book = await readEpub(await epubFile(), "fallback")
      assert.equal(book.title, "The Lighthouse")
      assert.equal(book.author, "Ada Wren, Sam Holt")
      assert.deepEqual(book.chapters.map((chapter) => chapter.title), ["Chapter One: Night", "", "Chapter Two"], "the contents page is left out; a page with only a picture is a page")
      assert.match(book.chapters[0].html, /It was <em>night<\/em>/)
      assert.doesNotMatch(book.chapters[0].html, /two%20words|href="two/, "a link to another chapter leads nowhere here")
      assert.match(book.chapters[0].html, /href="https:\/\/example.com\/"/)
      assert.match(book.chapters[0].html, /src="zip:OEBPS%2Fimages%2Fa.png"/, "a picture says where it is in the file")
      assert.match(book.chapters[1].html, /src="zip:OEBPS%2Fimages%2Fcover.png"/)
      assert.equal(book.layout, undefined)
      const cleaned = await cleanReaderBook(book, "fallback")
      assert.doesNotMatch(cleaned.chapters.map((chapter) => chapter.html).join(""), /script|onclick|<img|zip:/)
      assert.equal(cleaned.chapters.length, 3, "pictures nobody kept leave the page that was only one out")
    })

    await test("an EPUB's cover comes with it, whether EPUB 3 marks it or EPUB 2's metadata names it", async () => {
      for (const kind of ["epub3", "epub2"] as const) {
        const { cover } = await readEpub(await epubFile({ cover: kind }), "x")
        assert.equal(cover?.type, "image/png", kind)
        assert.equal(cover?.size, PNG.length, kind)
      }
      assert.equal((await readEpub(await epubFile(), "x")).cover, null)
    })

    await test("an EPUB's series and its number come with it, as EPUB 3 or calibre says them, and the server keeps them", async () => {
      const epub3 = await readEpub(await epubFile({ series: "epub3" }), "x")
      assert.deepEqual([epub3.series, epub3.seriesIndex], ["The Keepers", 2], "the series, not another set it's in")
      const calibre = await readEpub(await epubFile({ series: "calibre" }), "x")
      assert.deepEqual([calibre.series, calibre.seriesIndex], ["The Keepers", 3])
      const none = await readEpub(await epubFile(), "x")
      assert.deepEqual([none.series, none.seriesIndex], [undefined, undefined])

      const deps = { db: createMemoryDb(), userId: "usr_a", hasBucket: true }
      const kept = await addOwnBook(deps, { file: await epubFile(), fileName: "a.epub", text: { ...calibre, series: "  The   Keepers ", seriesIndex: 99999 } })
      assert.deepEqual([kept.series, kept.seriesIndex], ["The Keepers", null], "a number past 9999 isn't one")
      const plain = await addOwnBook(deps, { file: await epubFile(), fileName: "b.epub", text: none })
      assert.deepEqual([plain.series, plain.seriesIndex], [null, null])
    })

    await test("an EPUB 2 book's names come from its NCX, and a chapter's own heading names one the contents don't", async () => {
      const book = await readEpub(await epubFile({ nav: false, ncx: true }), "fallback")
      assert.deepEqual(book.chapters.map((chapter) => chapter.title), ["From the NCX", "", "Second heading"])
    })

    await test("a book locked with DRM says so; fonts tied to their book don't count", async () => {
      await assert.rejects(readEpub(await epubFile({ lockChapters: true }), "x"), /DRM/)
      assert.equal((await readEpub(await epubFile({ fontsOnly: true }), "x")).chapters.length, 3)
      await assert.rejects(readEpub(new Blob([PDF]), "x"), /couldn’t be opened/)
      const empty = new JSZip()
      empty.file("hello.txt", "hi")
      await assert.rejects(readEpub(new Blob([await empty.generateAsync({ type: "arraybuffer" })]), "x"), /doesn’t look like an EPUB/)
    })

    await test("an EPUB's pictures are kept with it, each once, read for what they are, and shown where the text has them", async () => {
      const file = await picturedEpub()
      const text = await readEpub(file, "x")
      assert.deepEqual(text.chapters.map((chapter) => /zip:/.test(chapter.html)), [true, true, false], "an SVG's picture is a picture")
      const db = createMemoryDb()
      const deps = { db, userId: "usr_a", hasBucket: true }
      const added = await addOwnBook(deps, { file, fileName: "atlas.epub", text })
      const record = await db.get<OwnBookRecord>("ownBooks", added.id)
      assert.equal(record?.pictureIds?.length, 2, "the map once, however often it's shown, and the plate; not what only claims to be a PNG")
      const kept = await Promise.all((record?.pictureIds ?? []).map((id) => db.get<{ id: string; mime: string; width: number }>("media", id)))
      assert.deepEqual(kept.map((media) => [media?.id.slice(0, 5), media?.mime, media?.width]), [["file_", "image/png", 640], ["file_", "image/jpeg", 0]], "never img_ ids, which /api/media gives anyone with the link")
      assert.equal(record?.pictureBytes, WIDE_PNG.length + JPEG.length)
      const found = await ownBookFile(deps, added.id, "text")
      assert.equal(found?.pictures, 2)
      const book = JSON.parse(await found!.blob.text()) as { chapters: { html: string; wordCount: number; title: string }[] }
      assert.match(book.chapters[1].html, /<img src="pic:0" alt="The coast" width="640" height="480" \/>/)
      assert.equal(book.chapters[1].html.split("pic:0").length - 1, 2)
      assert.deepEqual([book.chapters[2].wordCount, book.chapters[2].title, /pic:1/.test(book.chapters[2].html)], [0, "", true], "the plate is a page of its own")
      assert.doesNotMatch(JSON.stringify(book), /zip:|evil|svg|onload/)

      // Shown from a link signed for the reader and the book, while they may read it, for a day.
      const secret = deriveSecret("book-pictures-test", "a".repeat(40))
      const now = Date.parse("2026-12-08T10:30:00Z")
      const url = await bookPicturesUrl(secret, added.id, "usr_a", now)
      assert.equal(url, await bookPicturesUrl(secret, added.id, "usr_a", now + 20 * 60_000), "the same within the hour, so the browser keeps what it showed")
      assert.ok(url.startsWith(`/api/books/${added.id}/pictures/{n}?t=`))
      const token = new URL(url.replace("{n}", "0"), "http://circle.test").searchParams.get("t")
      const picture = await ownBookPicture(db, secret, added.id, 0, token, now)
      assert.equal(picture?.mime, "image/png")
      assert.deepEqual(Buffer.from(await picture!.blob.arrayBuffer()), WIDE_PNG)
      assert.ok(picture!.until * 1000 >= now + 24 * 60 * 60_000)
      assert.equal(await ownBookPicture(db, secret, added.id, 2, token, now), null, "only the pictures it has")
      assert.equal(await ownBookPicture(db, secret, "book_other", 0, token, now), null, "only for that book")
      assert.equal(await ownBookPicture(db, secret, added.id, 0, token, now + 26 * 60 * 60_000), null, "not once it runs out")
      assert.equal(await ownBookPicture(db, "another secret", added.id, 0, token, now), null)
      assert.equal(await ownBookPicture(db, secret, added.id, 0, `${token}x`, now), null)
      const theirs = new URL((await bookPicturesUrl(secret, added.id, "usr_b", now)).replace("{n}", "0"), "http://circle.test").searchParams.get("t")
      assert.equal(await ownBookPicture(db, secret, added.id, 0, theirs, now), null, "not for someone who can't read the book")
      await updateOwnBook(deps, added.id, { shared: true, rights: true })
      assert.ok(await ownBookPicture(db, secret, added.id, 0, theirs, now), "once it's shared with the circle, they can")

      assert.ok(await deleteOwnBook(deps, added.id))
      for (const id of record?.pictureIds ?? []) assert.equal(await db.get("media", id), null, "its pictures go with it")
      assert.equal(await ownBookPicture(db, secret, added.id, 0, token, now), null)
    })

    await test("without a bucket, a book's pictures count against the database's room, and nothing of a book that didn't fit stays", async () => {
      const file = await picturedEpub()
      const text = await readEpub(file, "x")
      const db = createMemoryDb()
      await db.put("ownBooks", { id: "book_big", ownerId: "usr_z", bytes: MAX_DATABASE_BOOK_BYTES - file.size - 30, pictureBytes: 0, createdAt: "2026-12-01T00:00:00.000Z" })
      await assert.rejects(addOwnBook({ db, userId: "usr_a", hasBucket: false }, { file, fileName: "atlas.epub", text }), /pictures come to more/)
      assert.deepEqual(await db.find("media", {}), [])
      assert.equal(await db.count("ownBooks", { ownerId: "usr_a" }), 0)
    })

    await test("a book added before pictures were kept is read again from its file once, keeping its pictures and where its chapters were", async () => {
      const file = await picturedEpub()
      const text = await readEpub(file, "x")
      const db = createMemoryDb()
      const deps = { db, userId: "usr_a", hasBucket: true }
      // As 0.1.5 and before kept it: no pictures, so the page that was only a picture left out, and no textVersion.
      const added = await addOwnBook(deps, { file, fileName: "atlas.epub", text: { ...text, chapters: text.chapters.map((chapter) => ({ ...chapter, html: chapter.html.replace(/<img\b[^>]*>/g, "") })) } })
      const { textVersion: _version, ...old } = (await db.get<OwnBookRecord>("ownBooks", added.id))!
      await db.put("ownBooks", old)
      const oldIds = (JSON.parse(await (await ownBookFile(deps, added.id, "text"))!.blob.text()) as { chapters: { id: string }[] }).chapters.map((chapter) => chapter.id)
      assert.deepEqual(oldIds, [READER_COVER_ID, "c1", "c2"])
      assert.equal((await ownBookFile(deps, added.id, "text"))?.stale, true, "its owner hears it's old")
      await updateOwnBook(deps, added.id, { shared: true, rights: true })
      assert.equal((await ownBookFile({ db, userId: "usr_b" }, added.id, "text"))?.stale, false, "someone it's shared with can't read it again")
      assert.equal(await rereadOwnBook({ db, userId: "usr_b", hasBucket: true }, added.id, text), false)

      assert.ok(await rereadOwnBook(deps, added.id, text))
      const record = await db.get<OwnBookRecord>("ownBooks", added.id)
      assert.deepEqual([record?.pictureIds?.length, record?.textVersion, record?.shared, record?.title], [2, READER_TEXT_VERSION, true, "Atlas"], "its pictures, and what the reader set stays")
      assert.equal(await db.get("media", old.textId!), null, "the old text goes")
      const found = await ownBookFile(deps, added.id, "text")
      assert.deepEqual([found?.pictures, found?.stale], [2, false])
      const book = JSON.parse(await found!.blob.text()) as { chapters: { id: string; html: string }[] }
      assert.deepEqual(book.chapters.map((chapter) => chapter.id), [READER_COVER_ID, "c1", "n2", "c2"], "a place in the old text is still the same chapter; the plate's page is new")
      assert.match(book.chapters[1].html, /pic:0/)

      assert.ok(await rereadOwnBook(deps, added.id, text), "once is enough")
      assert.equal((await db.get<OwnBookRecord>("ownBooks", added.id))?.textId, record?.textId)
      assert.equal((await db.find("media", {})).length, 4, "the file, the text and two pictures: nothing left behind")
    })

    await test("a comic's pages come in the order of their names, with its title, writer and direction from ComicInfo.xml", async () => {
      const file = await comicFile()
      const text = await readCbz(file, "fallback")
      assert.deepEqual([text.title, text.author, text.layout, text.direction, text.series, text.seriesIndex], ["Night Harbour", "Ada Wren", "pictures", "rtl", "Harbour Lights", 2])
      const order = Array.from(text.chapters[0].html.matchAll(/zip:([^"]+)"/g), (match) => decodeURIComponent(match[1]))
      assert.deepEqual(order, ["Vol 1/1.png", "Vol 1/2.jpg", "Vol 1/10.jpg"], "2 before 10; not what a Mac or a dotfile leaves, nor anything but pictures")
      assert.equal(text.cover?.type, "image/png")
      assert.equal(text.cover?.size, WIDE_PNG.length)
      const plain = await readCbz(await comicFile(false), "night harbour v1")
      assert.deepEqual([plain.title, plain.author, plain.direction], ["night harbour v1", "", undefined])
      const empty = new JSZip()
      empty.file("notes.txt", "no pages")
      await assert.rejects(readCbz(new Blob([await empty.generateAsync({ type: "arraybuffer" })]), "x"), /couldn’t find any pages/)

      const db = createMemoryDb()
      const deps = { db, userId: "usr_a", hasBucket: true }
      const added = await addOwnBook(deps, { file, fileName: "night.cbz", format: "cbz", text })
      assert.deepEqual([added.format, added.title, added.words, added.series, added.seriesIndex], ["cbz", "Night Harbour", 0, "Harbour Lights", 2])
      const book = JSON.parse(await (await ownBookFile(deps, added.id, "text"))!.blob.text()) as { layout?: string; direction?: string; chapters: { html: string }[] }
      assert.deepEqual([book.layout, book.direction], ["pictures", "rtl"])
      assert.deepEqual(Array.from(book.chapters[1].html.matchAll(/pic:(\d+)/g), (match) => match[1]), ["0", "1", "2"])
      const record = await db.get<OwnBookRecord>("ownBooks", added.id)
      assert.equal((await db.get<{ id: string; mime: string }>("media", record!.fileId))?.mime, "application/vnd.comicbook+zip")
      const asEpub = await addOwnBook(deps, { file, fileName: "night.zip", text: { ...text, layout: "pictures" } })
      assert.equal(asEpub.format, "epub", "only the browser's word makes a zip a comic")
    })
  } finally {
    await window.happyDOM.close()
  }

  speak()
  await test("a picture nothing uses is swept away after a week, and nothing anyone uses ever is", async () => {
    const db = createMemoryDb()
    const now = new Date("2026-12-20T12:00:00.000Z")
    const old = new Date(now.getTime() - UNUSED_FOR_MS - 60_000).toISOString()
    const picture = (id: string, createdAt = old) =>
      db.put("media", { id, ownerId: "usr_ada", blob: new Blob(["x"], { type: "image/png" }), mime: "image/png", width: 1, height: 1, createdAt })
    const used = ["img_avatar", "img_banner", "img_mood2", "img_project", "img_published", "img_upload", "img_chapter", "img_snapshot", "img_unpublished", "img_group", "img_entry"]
    for (const id of [...used, "img_cancelled", "img_longer"]) await picture(id)
    await picture("img_fresh", new Date(now.getTime() - 60_000).toISOString())
    await db.put("media", { id: "file_book", ownerId: "usr_ada", blob: new Blob(["%PDF"]), mime: "application/pdf", width: 0, height: 0, createdAt: old })
    await db.put("users", { id: "usr_ada", profile: { avatarMediaId: "img_avatar", bannerMediaId: "img_banner", moodboard: ["img_mood1", "img_mood2"] } })
    await db.put("projects", { id: "pr_1", ownerId: "usr_ada", coverMediaId: "img_project" })
    await db.put("published", { id: "wrk_1", ownerId: "usr_ada", coverMediaId: "img_published" })
    await db.put("ownBooks", { id: "book_1", ownerId: "usr_ada", coverId: "img_upload" })
    await db.put("projectDocs", { id: "pr_1:d1", projectId: "pr_1", content: '<p><img src="/api/media/img_chapter" alt=""></p>' })
    await db.put("snapshots", { id: "snap_1", projectId: "pr_1", content: '<img src="/api/media/img_snapshot">' })
    await db.put("unpublished", { id: "wrk_2", work: { coverMediaId: "img_unpublished" } })
    await db.put("groups", { id: "grp_1", pictureMediaId: "img_group" })
    // A mention running on past the id keeps it too.
    await db.put("activity", { id: "act_1", text: "img_entry2 img_longerstill" })

    const first = await sweepUnusedPictures(db, now)
    assert.deepEqual(first.deleted, ["img_cancelled"], "only the picture nothing mentions")
    assert.equal(first.checked, used.length + 2, "the week-old pictures, not the fresh one or the book")
    for (const id of [...used, "img_longer", "img_fresh", "file_book"]) assert.ok(await db.get("media", id), `${id} stays`)
    assert.equal(await db.get("media", "img_cancelled"), null)

    // Each picture is looked at once: let go of later, it stays; the fresh one is looked at when it's a week old.
    await db.delete("projects", "pr_1")
    assert.deepEqual(await sweepUnusedPictures(db, now), { checked: 0, deleted: [] })
    const later = await sweepUnusedPictures(db, new Date(now.getTime() + UNUSED_FOR_MS))
    assert.deepEqual([later.checked, later.deleted], [1, ["img_fresh"]])
    assert.ok(await db.get("media", "img_project"))
    assert.ok((await picturesMentioned(db)).has("img_mood1"), "every record is read, field names or not")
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
