#!/usr/bin/env node
// Opens an Ascrivia backup on your own computer, with nothing but Node.js 22 or newer: no Ascrivia, no
// download from the storage, no extra packages. It is one file you can copy anywhere.
//
//   node backup-tool.mjs decrypt ascrivia-backup.dump.enc            opens it, writes ascrivia-backup.dump
//   node backup-tool.mjs decrypt backup.dump.enc --out circle.dump   ... to a name of your choice
//   node backup-tool.mjs verify  ascrivia-backup.dump.enc            checks it without writing anything
//   node backup-tool.mjs info    ascrivia-backup.dump.enc            what the file says about itself
//
// It asks for the backup passphrase (typed without showing). For a script, ASCRIVIA_BACKUP_PASSPHRASE
// or a passphrase piped in on a line of its own works too.
//
// The .dump it writes is a PostgreSQL custom-format dump: restore it with pg_restore (docs/deploying.md,
// "Backups and restoring"). The file's layout is written out in docs/backup-format.md. This is the
// reference reader for it; lib/server/backups/format.ts is the writer, and scripts/backups-check.ts makes
// sure the two agree.
//
// What it promises: it writes nothing until each part has been checked, and it writes the .dump under a
// temporary name and only gives it its real name once the whole file has checked out. A backup that was
// cut short, changed or damaged therefore never leaves a dump behind that looks good.

import { createDecipheriv, createHmac, scrypt, timingSafeEqual } from "node:crypto"
import { createReadStream, createWriteStream, existsSync, realpathSync, renameSync, rmSync, statSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"

const MAGIC = Buffer.from("ASCRBKUP", "ascii")
const HEADER_BYTES = 48
const TAG_BYTES = 16
const KEY_BYTES = 32

export class BackupFormatError extends Error {
  constructor(problem, message) {
    super(message)
    this.name = "BackupFormatError"
    // "not-a-backup", "unsupported", "wrong-passphrase" or "damaged".
    this.problem = problem
  }
}

/** The passphrase as bytes: normalized (NFC), and without spaces at either end, which the settings form never kept. */
export const passphraseBytes = (passphrase) => Buffer.from(String(passphrase).trim().normalize("NFC"), "utf8")

/** Reads and checks the 48 bytes at the start of a backup. */
export function parseHeader(raw) {
  if (raw.length < HEADER_BYTES || !raw.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupFormatError("not-a-backup", "This isn’t an Ascrivia backup file.")
  }
  if (raw[8] !== 1 || raw[9] !== 1) {
    throw new BackupFormatError("unsupported", "This backup was made by a newer version of Ascrivia. Use that version’s backup tool to open it.")
  }
  const [logN, r, p, chunkLog2] = [raw[10], raw[11], raw[12], raw[13]]
  // Limits that keep a damaged or hostile header from asking for gigabytes before anything is checked.
  if (logN < 10 || logN > 20 || r < 1 || r > 16 || p < 1 || p > 4 || 128 * 2 ** logN * r > 512 * 1024 * 1024 || chunkLog2 < 12 || chunkLog2 > 26) {
    throw new BackupFormatError("damaged", "This backup file’s header isn’t valid, so the file is damaged.")
  }
  return { version: raw[8], logN, r, p, chunkLog2, salt: Buffer.from(raw.subarray(16, 32)), check: Buffer.from(raw.subarray(32, 48)), raw: Buffer.from(raw.subarray(0, HEADER_BYTES)) }
}

const derive = (passphrase, header) =>
  new Promise((resolveKey, reject) => {
    scrypt(passphraseBytes(passphrase), header.salt, KEY_BYTES * 2, { N: 2 ** header.logN, r: header.r, p: header.p, maxmem: 1024 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolveKey(key)))
  })

const nonceFor = (index, last) => {
  const nonce = Buffer.alloc(12)
  nonce.writeBigUInt64BE(BigInt(index), 0)
  nonce.writeUInt32BE(last ? 1 : 0, 8)
  return nonce
}

/**
 * Opens a backup as a stream: `source` is the file's bytes in any pieces, and what comes out is the dump, a
 * chunk at a time, each only after it has been checked. Throws a BackupFormatError for a file that isn't a
 * backup, a wrong passphrase, or a file that is damaged, changed, or cut short anywhere (even exactly between
 * two chunks): the last chunk is the only one sealed as the last, so a file that ends early ends in a
 * chunk that fails its check.
 */
export async function* decryptBackup(source, passphrase) {
  let pending = []
  let held = 0
  let header = null
  let key = null
  let size = 0
  let index = 0

  const open = (sealed, last) => {
    const decipher = createDecipheriv("aes-256-gcm", key, nonceFor(index, last), { authTagLength: TAG_BYTES })
    decipher.setAAD(header.raw)
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES))
    try {
      return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()])
    } catch {
      throw new BackupFormatError(
        "damaged",
        `This backup is damaged, has been changed, or is cut short: part ${index + 1} failed its check, about ${Math.round((index * size) / (1024 * 1024))} MB in. Nothing from there on can be trusted.`,
      )
    }
  }

  for await (const piece of source) {
    pending.push(piece)
    held += piece.length
    if (!header) {
      if (held < HEADER_BYTES) continue
      const all = Buffer.concat(pending)
      header = parseHeader(all.subarray(0, HEADER_BYTES))
      const okm = await derive(passphrase, header)
      const expected = createHmac("sha256", okm.subarray(KEY_BYTES)).update(header.raw.subarray(0, 32)).digest().subarray(0, 16)
      if (!timingSafeEqual(expected, header.check)) {
        throw new BackupFormatError("wrong-passphrase", "That isn’t the passphrase this backup was made with. (If you’re sure it is, the start of the file is damaged.)")
      }
      key = okm.subarray(0, KEY_BYTES)
      size = 2 ** header.chunkLog2
      const rest = all.subarray(HEADER_BYTES)
      pending = [rest]
      held = rest.length
    }
    if (held <= size + TAG_BYTES) continue
    // A full chunk is only opened once more bytes have come, because it might be the last one.
    let all = Buffer.concat(pending)
    while (all.length > size + TAG_BYTES) {
      yield open(all.subarray(0, size + TAG_BYTES), false)
      index += 1
      all = all.subarray(size + TAG_BYTES)
    }
    pending = [all]
    held = all.length
  }

  if (!header) {
    // The file ended before the header did: cut short if it started like a backup, something else if not.
    const start = Buffer.concat(pending)
    const startsLikeOne = start.length > 0 && MAGIC.subarray(0, Math.min(start.length, MAGIC.length)).equals(start.subarray(0, MAGIC.length))
    throw new BackupFormatError("not-a-backup", startsLikeOne ? "This backup is cut short: it ends inside its header." : "This isn’t an Ascrivia backup file.")
  }
  const last = Buffer.concat(pending)
  if (last.length < TAG_BYTES) throw new BackupFormatError("damaged", "This backup is cut short: it ends in the middle of a part.")
  yield open(last, true)
}

/* ---------- the command line ---------------------------------------------------------------------- */

const megabytes = (bytes) => `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1)} MB`

const USAGE = `Opens an Ascrivia backup on this computer.

  node backup-tool.mjs decrypt <backup file> [--out <dump file>] [--force]
  node backup-tool.mjs verify  <backup file>
  node backup-tool.mjs info    <backup file>

decrypt  asks for the passphrase and writes the database dump, ready for pg_restore.
verify   asks for the passphrase and checks every part, writing nothing.
info     shows what the file says about itself (needs no passphrase).`

async function readPassphrase() {
  if (process.env.ASCRIVIA_BACKUP_PASSPHRASE) return process.env.ASCRIVIA_BACKUP_PASSPHRASE
  if (!process.stdin.isTTY) {
    let text = ""
    for await (const piece of process.stdin) {
      text += piece.toString("utf8")
      if (text.includes("\n")) break
    }
    return text.split(/\r?\n/)[0]
  }
  // Typed without showing it.
  process.stderr.write("Backup passphrase: ")
  return new Promise((resolvePassphrase, reject) => {
    let typed = ""
    const stdin = process.stdin
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding("utf8")
    const finish = (action) => {
      stdin.setRawMode(false)
      stdin.pause()
      stdin.off("data", onData)
      process.stderr.write("\n")
      action()
    }
    const onData = (characters) => {
      for (const character of characters) {
        if (character === "\r" || character === "\n" || character === "\u0004") return finish(() => resolvePassphrase(typed))
        if (character === "\u0003") return finish(() => reject(new Error("Stopped.")))
        if (character === "\u007f" || character === "\b") typed = typed.slice(0, -1)
        else typed += character
      }
    }
    stdin.on("data", onData)
  })
}

/** Where the dump goes when --out isn't given: the backup's name without .enc, or with .dump added. */
function defaultOutput(file) {
  const name = basename(file)
  return join(dirname(resolve(file)), name.endsWith(".enc") ? name.slice(0, -4) : `${name}.dump`)
}

async function readHeader(file) {
  const stream = createReadStream(file, { start: 0, end: HEADER_BYTES - 1 })
  const parts = []
  for await (const piece of stream) parts.push(piece)
  return parseHeader(Buffer.concat(parts))
}

async function run(argv) {
  const [command, file, ...rest] = argv
  if (!command || command === "help" || command === "--help" || command === "-h") {
    console.log(USAGE)
    return 0
  }
  if (!["decrypt", "verify", "info"].includes(command) || !file) {
    console.error(USAGE)
    return 1
  }
  if (!existsSync(file) || !statSync(file).isFile()) {
    console.error(`There’s no file called ${file}.`)
    return 1
  }

  if (command === "info") {
    const header = await readHeader(file)
    const size = statSync(file).size
    console.log(`An Ascrivia backup, format version ${header.version}.`)
    console.log(`File size: ${megabytes(size)}.`)
    console.log(`Locked with AES-256-GCM in ${megabytes(2 ** header.chunkLog2)} parts; the key comes from the passphrase with scrypt (N=${2 ** header.logN}, r=${header.r}, p=${header.p}).`)
    console.log("Opening it needs the passphrase it was made with: node backup-tool.mjs decrypt " + file)
    return 0
  }

  const forced = rest.includes("--force")
  const outIndex = rest.indexOf("--out")
  const output = command === "decrypt" ? resolve(outIndex >= 0 && rest[outIndex + 1] ? rest[outIndex + 1] : defaultOutput(file)) : null
  if (output && existsSync(output) && !forced) {
    console.error(`${output} is already there. Choose another name with --out, or add --force to replace it.`)
    return 1
  }

  const passphrase = await readPassphrase()
  if (!passphrase.trim()) {
    console.error("That’s empty. Type the passphrase you chose for backups.")
    return 1
  }

  let total = 0
  let firstBytes = Buffer.alloc(0)
  const counted = async function* (source) {
    for await (const piece of source) {
      if (firstBytes.length < 5) firstBytes = Buffer.concat([firstBytes, piece]).subarray(0, 5)
      total += piece.length
      yield piece
    }
  }
  const opened = decryptBackup(createReadStream(file), passphrase)
  const partial = output ? `${output}.partial` : null
  try {
    if (partial) {
      await pipeline(counted(opened), createWriteStream(partial, { mode: 0o600 }))
    } else {
      for await (const piece of counted(opened)) void piece
    }
  } catch (error) {
    if (partial) rmSync(partial, { force: true })
    console.error(error instanceof BackupFormatError ? error.message : `Couldn’t open the backup: ${error instanceof Error ? error.message : error}`)
    return 1
  }
  const isDump = firstBytes.toString("latin1") === "PGDMP"
  if (partial) renameSync(partial, output)
  if (command === "verify") {
    console.log(`This backup is intact: every part checked out and the end of the file is where it should be. Opened, it is ${megabytes(total)}.`)
  } else {
    console.log(`Opened. Wrote ${megabytes(total)} to ${output}.`)
  }
  if (!isDump) console.log("Note: this doesn’t start like a PostgreSQL dump (PGDMP). The backup is intact, but check that it came from Ascrivia’s Backups app.")
  else if (command === "decrypt") console.log("It’s a PostgreSQL dump. Restore it with pg_restore: docs/deploying.md has the exact steps (Backups and restoring).")
  return 0
}

// Run it only when it's started from the command line, so the checks can import it.
const here = fileURLToPath(import.meta.url)
const started = process.argv[1] ? (() => { try { return realpathSync(process.argv[1]) === realpathSync(here) } catch { return false } })() : false
if (started) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exit(1)
    },
  )
}
