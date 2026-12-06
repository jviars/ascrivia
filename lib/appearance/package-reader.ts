// Opens an .ascrivia-pack file and returns its checked manifest and the files it references.
//
// Defenses, in order: a cap on the file size and entry count; the manifest is read with its own
// small cap and validated before anything else is unpacked; only files the manifest names are read,
// each one streamed with a size cap so a zip bomb stops early whatever its header claims; every file
// is identified by its bytes and must be the kind the manifest expects; images must be within the
// dimension limit and, in a browser, must actually decode.

import JSZip from "jszip"
import { readImageSize, sniffAsset } from "./asset-sniff"
import {
  MANIFEST_FILE_NAME,
  PACK_LIMITS,
  PackValidationError,
  listAssetReferences,
  parsePackManifest,
  type AssetKind,
  type PackManifest,
} from "./package-format"

export interface PackAsset {
  path: string
  kind: AssetKind
  mime: string
  bytes: Uint8Array
  width?: number
  height?: number
}

export interface ReadPack {
  manifest: PackManifest
  assets: Map<string, PackAsset>
}

interface ReadPackOptions {
  allowReservedId?: boolean
}

// JSZip's stream helper is public at runtime but missing from its type definitions.
interface ZipStream {
  on(event: "data", listener: (chunk: Uint8Array) => void): ZipStream
  on(event: "error", listener: (error: unknown) => void): ZipStream
  on(event: "end", listener: () => void): ZipStream
  resume(): ZipStream
  pause(): ZipStream
}

type StreamableEntry = JSZip.JSZipObject & {
  internalStream(type: "uint8array"): ZipStream
  _data?: { uncompressedSize?: number }
}

const formatMegabytes = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`

function readEntry(entry: JSZip.JSZipObject, limit: number, label: string): Promise<Uint8Array> {
  const streamable = entry as StreamableEntry
  const declared = streamable._data?.uncompressedSize
  if (typeof declared === "number" && declared > limit) {
    return Promise.reject(new PackValidationError([`${label}: is larger than ${formatMegabytes(limit)}`]))
  }

  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = []
    let total = 0
    let settled = false
    const stream = streamable.internalStream("uint8array")
    stream
      .on("data", (chunk) => {
        if (settled) return
        total += chunk.length
        if (total > limit) {
          settled = true
          stream.pause()
          chunks.length = 0
          reject(new PackValidationError([`${label}: is larger than ${formatMegabytes(limit)}`]))
          return
        }
        chunks.push(chunk)
      })
      .on("error", () => {
        if (settled) return
        settled = true
        reject(new PackValidationError([`${label}: could not be unpacked`]))
      })
      .on("end", () => {
        if (settled) return
        settled = true
        const bytes = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
          bytes.set(chunk, offset)
          offset += chunk.length
        }
        resolve(bytes)
      })
      .resume()
  })
}

const toUint8Array = async (input: Blob | ArrayBuffer | Uint8Array): Promise<Uint8Array> => {
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  return new Uint8Array(await input.arrayBuffer())
}

// Confirms the browser can decode the image; a header that parses is not enough.
async function confirmImageDecodes(asset: PackAsset): Promise<boolean> {
  if (typeof createImageBitmap !== "function" || typeof Blob === "undefined") return true
  try {
    const bitmap = await createImageBitmap(new Blob([asset.bytes as BlobPart], { type: asset.mime }))
    const matches = bitmap.width === asset.width && bitmap.height === asset.height
    bitmap.close()
    return matches
  } catch {
    return false
  }
}

export async function readPackFile(input: Blob | ArrayBuffer | Uint8Array, options: ReadPackOptions = {}): Promise<ReadPack> {
  const size = input instanceof Blob ? input.size : input.byteLength
  if (size > PACK_LIMITS.fileBytes) {
    throw new PackValidationError([`The pack is larger than ${formatMegabytes(PACK_LIMITS.fileBytes)}.`])
  }

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(await toUint8Array(input))
  } catch {
    throw new PackValidationError(["This file is not an .ascrivia-pack (it could not be opened as a zip)."])
  }

  const entries = Object.values(zip.files).filter((entry) => !entry.dir)
  if (entries.length > PACK_LIMITS.zipEntries) {
    throw new PackValidationError([`The pack holds more than ${PACK_LIMITS.zipEntries} files.`])
  }
  const entryByPath = new Map(entries.map((entry) => [entry.name, entry]))

  const manifestEntry = entryByPath.get(MANIFEST_FILE_NAME)
  if (!manifestEntry) {
    throw new PackValidationError([`The pack has no ${MANIFEST_FILE_NAME} at its top level.`])
  }
  const manifestBytes = await readEntry(manifestEntry, PACK_LIMITS.manifestBytes, MANIFEST_FILE_NAME)
  let manifestJson: unknown
  try {
    manifestJson = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes))
  } catch {
    throw new PackValidationError([`${MANIFEST_FILE_NAME}: is not valid UTF-8 JSON`])
  }
  const manifest = parsePackManifest(manifestJson, { allowReservedId: options.allowReservedId })

  const assets = new Map<string, PackAsset>()
  const issues: string[] = []
  let totalBytes = 0

  for (const reference of listAssetReferences(manifest)) {
    const entry = entryByPath.get(reference.path)
    if (!entry) {
      issues.push(`${reference.path}: is named in the manifest but missing from the pack`)
      continue
    }

    let bytes: Uint8Array
    try {
      bytes = await readEntry(entry, PACK_LIMITS.assetBytes[reference.kind], reference.path)
    } catch (error) {
      issues.push(error instanceof PackValidationError ? error.issues[0] : `${reference.path}: could not be unpacked`)
      continue
    }

    totalBytes += bytes.length
    if (totalBytes > PACK_LIMITS.totalAssetBytes) {
      throw new PackValidationError([`The pack's files add up to more than ${formatMegabytes(PACK_LIMITS.totalAssetBytes)}.`])
    }

    const sniffed = sniffAsset(bytes)
    if (!sniffed) {
      issues.push(`${reference.path}: is not a supported ${reference.kind} (${describeKind(reference.kind)})`)
      continue
    }
    if (sniffed.kind !== reference.kind) {
      issues.push(`${reference.path}: should be ${describeKind(reference.kind)}, but it is ${sniffed.mime}`)
      continue
    }

    const asset: PackAsset = { path: reference.path, kind: sniffed.kind, mime: sniffed.mime, bytes }
    if (asset.kind === "image") {
      const dimensions = readImageSize(bytes, sniffed.mime)
      if (!dimensions || dimensions.width < 1 || dimensions.height < 1) {
        issues.push(`${reference.path}: the image header could not be read`)
        continue
      }
      if (dimensions.width > PACK_LIMITS.imageDimension || dimensions.height > PACK_LIMITS.imageDimension) {
        issues.push(`${reference.path}: images can be at most ${PACK_LIMITS.imageDimension}×${PACK_LIMITS.imageDimension} pixels`)
        continue
      }
      asset.width = dimensions.width
      asset.height = dimensions.height
      if (!(await confirmImageDecodes(asset))) {
        issues.push(`${reference.path}: the image could not be decoded`)
        continue
      }
    }
    assets.set(reference.path, asset)
  }

  const companion = manifest.companion
  const sprite = companion ? assets.get(companion.sprite.image) : undefined
  if (companion && sprite?.width && sprite.height) {
    for (const [name, animation] of Object.entries(companion.animations)) {
      const fitsAcross = animation.frames * companion.sprite.frameWidth <= sprite.width
      const fitsDown = (animation.row + 1) * companion.sprite.frameHeight <= sprite.height
      if (!fitsAcross || !fitsDown) {
        issues.push(`companion.animations.${name}: runs past the edge of ${companion.sprite.image}`)
      }
    }
  }

  if (issues.length > 0) throw new PackValidationError(issues)
  return { manifest, assets }
}

function describeKind(kind: AssetKind): string {
  if (kind === "image") return "a PNG, JPEG, or WebP image"
  if (kind === "font") return "a WOFF2, WOFF, TTF, or OTF font"
  return "an OGG, MP3, WAV, FLAC, or M4A sound"
}
