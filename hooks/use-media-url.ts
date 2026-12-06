"use client"

import { useEffect, useState } from "react"
import { getCommunity } from "@/lib/cloud/client"

// Object URLs for stored images, shared across the page so avatars don't reload in every list.
const cache = new Map<string, Promise<string | null>>()

const loadUrl = (mediaId: string) => {
  let pending = cache.get(mediaId)
  if (!pending) {
    pending = getCommunity()
      .getImage(mediaId)
      .then((blob) => (blob ? URL.createObjectURL(blob) : null))
      .catch(() => null)
    cache.set(mediaId, pending)
  }
  return pending
}

export function useMediaUrl(mediaId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!mediaId) {
      setUrl(null)
      return
    }
    let alive = true
    void loadUrl(mediaId).then((next) => {
      if (alive) setUrl(next)
    })
    return () => {
      alive = false
    }
  }, [mediaId])

  return url
}
