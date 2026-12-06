"use client"

import { getCommunity } from "@/lib/cloud/client"
import type { ImageKind } from "@/lib/community/api"

const LIMITS: Record<ImageKind, { width: number; height: number }> = {
  avatar: { width: 256, height: 256 },
  banner: { width: 1500, height: 500 },
  moodboard: { width: 800, height: 800 },
  cover: { width: 600, height: 900 },
}

// Shrinks an image to the size its spot needs and re-encodes it, which also drops photo metadata
// such as location. Avatars are cropped square from the center.
export async function prepareImage(file: File, kind: ImageKind): Promise<{ blob: Blob; width: number; height: number }> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.")
  const bitmap = await createImageBitmap(file)
  const limit = LIMITS[kind]
  let sourceX = 0
  let sourceY = 0
  let sourceWidth = bitmap.width
  let sourceHeight = bitmap.height
  if (kind === "avatar") {
    const side = Math.min(bitmap.width, bitmap.height)
    sourceX = (bitmap.width - side) / 2
    sourceY = (bitmap.height - side) / 2
    sourceWidth = side
    sourceHeight = side
  }
  const scale = Math.min(1, limit.width / sourceWidth, limit.height / sourceHeight)
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) throw new Error("This browser can't resize images.")
  context.drawImage(bitmap, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86))
  if (!blob) throw new Error("Couldn't prepare that image. Try a different one.")
  return { blob, width, height }
}

export async function uploadImage(file: File, kind: ImageKind): Promise<string> {
  const { blob, width, height } = await prepareImage(file, kind)
  return getCommunity().saveImage(blob, { width, height }, kind)
}
