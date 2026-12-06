// Identifies pack files by their first bytes, never by name or by what the zip claims.
// Only raster images, fonts, and audio are recognized; SVG, HTML, CSS, and scripts never are.

import type { AssetKind } from "./package-format"

export interface SniffedAsset {
  kind: AssetKind
  mime: string
}

const ascii = (bytes: Uint8Array, offset: number, text: string) => {
  if (bytes.length < offset + text.length) return false
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false
  }
  return true
}

const startsWith = (bytes: Uint8Array, signature: number[]) =>
  bytes.length >= signature.length && signature.every((value, index) => bytes[index] === value)

export function sniffAsset(bytes: Uint8Array): SniffedAsset | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: "image", mime: "image/png" }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: "image", mime: "image/jpeg" }
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) return { kind: "image", mime: "image/webp" }

  if (ascii(bytes, 0, "wOF2")) return { kind: "font", mime: "font/woff2" }
  if (ascii(bytes, 0, "wOFF")) return { kind: "font", mime: "font/woff" }
  if (ascii(bytes, 0, "OTTO")) return { kind: "font", mime: "font/otf" }
  if (startsWith(bytes, [0x00, 0x01, 0x00, 0x00]) || ascii(bytes, 0, "true")) return { kind: "font", mime: "font/ttf" }

  if (ascii(bytes, 0, "OggS")) return { kind: "audio", mime: "audio/ogg" }
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) return { kind: "audio", mime: "audio/wav" }
  if (ascii(bytes, 0, "fLaC")) return { kind: "audio", mime: "audio/flac" }
  if (ascii(bytes, 4, "ftypM4A")) return { kind: "audio", mime: "audio/mp4" }
  if (ascii(bytes, 0, "ID3") || (bytes.length > 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return { kind: "audio", mime: "audio/mpeg" }
  }
  return null
}

const u16be = (bytes: Uint8Array, offset: number) => (bytes[offset] << 8) | bytes[offset + 1]
const u16le = (bytes: Uint8Array, offset: number) => bytes[offset] | (bytes[offset + 1] << 8)
const u24le = (bytes: Uint8Array, offset: number) => bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
const u32be = (bytes: Uint8Array, offset: number) =>
  ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]

// Reads width and height from the image header, without decoding it.
export function readImageSize(bytes: Uint8Array, mime: string): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (bytes.length < 24 || !ascii(bytes, 12, "IHDR")) return null
    return { width: u32be(bytes, 16), height: u32be(bytes, 20) }
  }

  if (mime === "image/jpeg") {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null
      const marker = bytes[offset + 1]
      if (marker === 0xff) {
        offset += 1
        continue
      }
      const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isFrameHeader) return { height: u16be(bytes, offset + 5), width: u16be(bytes, offset + 7) }
      const length = u16be(bytes, offset + 2)
      if (length < 2) return null
      offset += 2 + length
    }
    return null
  }

  if (mime === "image/webp") {
    if (bytes.length < 30) return null
    if (ascii(bytes, 12, "VP8 ")) {
      return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff }
    }
    if (ascii(bytes, 12, "VP8L")) {
      const b0 = bytes[21]
      const b1 = bytes[22]
      const b2 = bytes[23]
      const b3 = bytes[24]
      return {
        width: 1 + (((b1 & 0x3f) << 8) | b0),
        height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
      }
    }
    if (ascii(bytes, 12, "VP8X")) {
      return { width: 1 + u24le(bytes, 24), height: 1 + u24le(bytes, 27) }
    }
  }
  return null
}
