# The backup file format

This is what the Backups app writes to your storage, written out so that anyone can open a backup
without Ascrivia: with `scripts/backup-tool.mjs` (one file, nothing to install but Node.js), or with
a few lines in any language that has scrypt and AES-GCM. [Backups and restoring](deploying.md#backups-and-restoring)
says how to use it.

A backup is a PostgreSQL dump (`pg_dump --format=custom` of the `public`, `auth` and
`ascrivia_private` schemas) locked with a passphrase. The file in your bucket is named
`ascrivia/<circle>/<time>.dump.enc`, where `<circle>` is ten letters and digits made from the circle's
secret (so two circles can share a bucket) and `<time>` is when it was made in UTC, like
`20261030T033000Z`.

## Layout

A 48-byte header, then the dump in sealed chunks until the end of the file. Numbers are big-endian.

| Offset | Size | What |
| ---: | ---: | --- |
| 0 | 8 | The letters `ASCRBKUP` |
| 8 | 1 | Format version: `1` |
| 9 | 1 | How the key is made: `1` is scrypt |
| 10 | 1 | scrypt's N as a power of two (`17` is N = 131072) |
| 11 | 1 | scrypt's r (`8`) |
| 12 | 1 | scrypt's p (`1`) |
| 13 | 1 | Size of a chunk as a power of two (`20` is 1 MiB) |
| 14 | 2 | Zero |
| 16 | 16 | Salt, random for each file |
| 32 | 16 | Key check (below) |

Then chunks. Every chunk but the last holds exactly one chunk-size of the dump; the last holds what
is left, anywhere from nothing to a whole chunk. A chunk is its encrypted bytes followed by a 16-byte
AES-GCM tag, so on disk it is 16 bytes longer than what it holds. The file ends where the last chunk
ends.

## The key

1. Take the passphrase, remove spaces and line breaks from both ends, normalize it to Unicode NFC and
   encode it as UTF-8.
2. Run scrypt on it with the salt and the N, r and p in the header, asking for 64 bytes.
3. The first 32 bytes are the AES-256 key. The last 32 are only used for the key check.

The key check is the first 16 bytes of HMAC-SHA-256, keyed with those last 32 bytes, over the first 32
bytes of the header. A reader compares it before opening anything, so a wrong passphrase is told
apart from a damaged file. It gives nothing away that the first chunk's tag doesn't.

## The chunks

Chunk number `i` (counting from 0) is sealed with AES-256-GCM, a 16-byte tag, and:

- **Nonce** (12 bytes): `i` as 8 bytes, then 4 bytes that are `00 00 00 01` for the last chunk and
  `00 00 00 00` for every other.
- **Associated data**: all 48 bytes of the header.

Because every file has its own salt, every file has its own key, so a nonce is never used twice with
one key.

## What that guarantees

A reader opens a chunk only after its tag has been checked, and must not write anything out before.
Then:

- A chunk can't be changed, moved, repeated or dropped: its number is in its nonce.
- The header can't be changed: it is in every chunk's associated data (and the key check).
- A file that was cut short can't pass, not even if it was cut exactly between two chunks: the chunk
  that is left was sealed as "not the last" and fails when opened as the last.
- Nothing can be added to the end: the last chunk would be misread and fail.

To find the last chunk, a reader keeps one full chunk back until it knows whether more bytes follow.
A reader that reaches the end with fewer than 16 bytes left, or whose last chunk fails, must treat
the whole file as bad, and not keep what it wrote.

## Reading one in pseudo-code

```
header = read(48)                          # check the letters, version 1, scrypt
key, checkKey = scrypt(passphrase, header.salt, N, r, p)[0:32], [32:64]
if hmac_sha256(checkKey, header[0:32])[0:16] != header[32:48]: wrong passphrase
size = 2 ** header.chunkLog2
for i = 0, 1, 2 ...:
    if more than size + 16 bytes are left: chunk = next(size + 16); last = false
    else:                                  chunk = everything left;   last = true   # at least 16 bytes
    plain = aes_256_gcm_open(key, nonce(i, last), aad = header, chunk[:-16], tag = chunk[-16:])
    write(plain)
    if last: stop
```

The result is a `pg_restore`-ready dump, and starts with the letters `PGDMP`.
