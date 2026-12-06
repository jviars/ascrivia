// The file a backup is stored as: the database dump, locked with the owner's passphrase before it leaves the
// circle. The format is written out in docs/backup-format.md so anyone can open a backup without Ascrivia;
// scripts/backup-tool.mjs is the reference reader, and the checks in scripts/backups-check.ts make the
// two agree.
//
//   header (48 bytes)  "ASCRBKUP" · version 1 · scrypt · log2 N · r · p · log2 chunk size · 2 zero bytes ·
//                      16 bytes of salt · 16 bytes that tell a wrong passphrase from a damaged file
//   chunks             the dump cut into 1 MiB pieces, each sealed with AES-256-GCM (a 16-byte tag after it)
//
// The key comes from the passphrase and the file's own random salt with scrypt, so every file has a key of its
// own. A chunk's nonce is its number and a "last chunk" flag, and the whole header is authenticated with
// every chunk. That is what makes the file one thing instead of many: a chunk can't be moved, dropped,
// repeated or changed, the header can't be changed, and a file cut off at any point, even exactly between two
// chunks, no longer ends in a chunk marked last, so reading it fails. Nothing is released to the reader
// before it has been checked.
//
// Encrypting is a stream: the dump goes in as it is made and the sealed file comes out, never held whole in
// memory. No "server-only" here, so the tests can reach it.

import { createCipheriv, createHmac, randomBytes, scrypt } from "node:crypto"

export const MAGIC = Buffer.from("ASCRBKUP", "ascii")
export const FORMAT_VERSION = 1
export const KDF_SCRYPT = 1
export const HEADER_BYTES = 48
export const TAG_BYTES = 16

// scrypt at N = 2^17, r = 8, p = 1 (128 MiB for about half a second), what OWASP recommends for storing a
// password. The file says which it used, so these can grow without breaking old files.
export const DEFAULT_LOG_N = 17
export const SCRYPT_R = 8
export const SCRYPT_P = 1
// 1 MiB of dump in each sealed chunk.
export const DEFAULT_CHUNK_LOG2 = 20

const KEY_BYTES = 32
const CHECK_BYTES = 16

const scryptAsync = (passphrase: Buffer, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    // Node refuses more than 32 MiB unless it's told otherwise.
    scrypt(passphrase, salt, KEY_BYTES * 2, { N: 2 ** logN, r, p, maxmem: 256 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key)))
  })

/** The passphrase as bytes: normalized (NFC) so the same words typed on another computer make the same key, and without spaces at either end, which the settings form never keeps. */
export const passphraseBytes = (passphrase: string): Buffer => Buffer.from(passphrase.trim().normalize("NFC"), "utf8")

/** The first 32 bytes of the header: what the key check is made over. */
function fixedPart(parameters: { logN: number; r: number; p: number; chunkLog2: number; salt: Buffer }): Buffer {
  const head = Buffer.alloc(32)
  MAGIC.copy(head, 0)
  head[8] = FORMAT_VERSION
  head[9] = KDF_SCRYPT
  head[10] = parameters.logN
  head[11] = parameters.r
  head[12] = parameters.p
  head[13] = parameters.chunkLog2
  parameters.salt.copy(head, 16)
  return head
}

/** The 12-byte nonce of chunk `index`: its number, then 1 for the last chunk and 0 for every other. */
export function nonceFor(index: number, last: boolean): Buffer {
  const nonce = Buffer.alloc(12)
  nonce.writeBigUInt64BE(BigInt(index), 0)
  nonce.writeUInt32BE(last ? 1 : 0, 8)
  return nonce
}

export interface EncryptOptions {
  logN?: number
  chunkLog2?: number
  // Tests only: a fixed salt.
  salt?: Buffer
}

/**
 * Seals a stream of bytes (the database dump) into a backup file, as a stream: the header first, then each
 * chunk as soon as there is a whole one. A stream with nothing in it still gives a header and one empty
 * last chunk, which is a valid file.
 */
export async function* encryptBackup(source: AsyncIterable<Uint8Array>, passphrase: string, options: EncryptOptions = {}): AsyncGenerator<Buffer> {
  const logN = options.logN ?? DEFAULT_LOG_N
  const chunkLog2 = options.chunkLog2 ?? DEFAULT_CHUNK_LOG2
  const salt = options.salt ?? randomBytes(16)
  const okm = await scryptAsync(passphraseBytes(passphrase), salt, logN, SCRYPT_R, SCRYPT_P)
  const key = okm.subarray(0, KEY_BYTES)
  const head = fixedPart({ logN, r: SCRYPT_R, p: SCRYPT_P, chunkLog2, salt })
  const check = createHmac("sha256", okm.subarray(KEY_BYTES)).update(head).digest().subarray(0, CHECK_BYTES)
  const header = Buffer.concat([head, check])
  yield header

  const size = 2 ** chunkLog2
  const seal = (plain: Buffer, index: number, last: boolean): Buffer => {
    const cipher = createCipheriv("aes-256-gcm", key, nonceFor(index, last), { authTagLength: TAG_BYTES })
    cipher.setAAD(header)
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  }

  // A full chunk is only sealed once more bytes have come, because it might turn out to be the last one.
  let pending: Buffer[] = []
  let held = 0
  let index = 0
  for await (const piece of source) {
    const buffer = Buffer.from(piece.buffer, piece.byteOffset, piece.byteLength)
    pending.push(buffer)
    held += buffer.length
    if (held <= size) continue
    const all = Buffer.concat(pending)
    let offset = 0
    while (all.length - offset > size) {
      yield seal(all.subarray(offset, offset + size), index, false)
      index += 1
      offset += size
    }
    const rest = all.subarray(offset)
    pending = [rest]
    held = rest.length
  }
  yield seal(Buffer.concat(pending), index, true)
}
