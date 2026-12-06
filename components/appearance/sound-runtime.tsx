"use client"

// Plays the typing sounds the writer has equipped, on every keystroke the editor reports. Renders nothing.

import { useCallback, useEffect, useRef } from "react"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { decodeSound, playOneShot, unlockAudio } from "@/lib/appearance/audio-engine"
import { subscribeKeystrokes, type KeystrokeKind } from "@/lib/appearance/keystrokes"
import type { PackAsset } from "@/lib/appearance/package-reader"
import type { PackManifest, TypingSoundsSpec } from "@/lib/appearance/package-format"

export interface TypingBuffers {
  key: AudioBuffer[]
  space?: AudioBuffer
  enter?: AudioBuffer
  backspace?: AudioBuffer
}

const pickRandom = <T,>(items: T[]): T | undefined => items[Math.floor(Math.random() * items.length)]

export async function decodeTypingSounds(packId: string, spec: TypingSoundsSpec, assets: Map<string, PackAsset>): Promise<TypingBuffers> {
  const decode = async (path: string | undefined) => {
    const asset = path ? assets.get(path) : undefined
    return asset ? (await decodeSound(`${packId}/${path}`, asset.bytes)) ?? undefined : undefined
  }
  const keys = await Promise.all(spec.keys.map((path) => decode(path)))
  return {
    key: keys.filter((buffer): buffer is AudioBuffer => Boolean(buffer)),
    space: await decode(spec.space),
    enter: await decode(spec.enter),
    backspace: await decode(spec.backspace),
  }
}

export function playKeystroke(buffers: TypingBuffers, kind: KeystrokeKind, volume: number) {
  const buffer = kind === "key" ? pickRandom(buffers.key) : buffers[kind] ?? pickRandom(buffers.key)
  if (buffer) playOneShot(buffer, volume)
}

// A few keystrokes, for trying a set from Settings.
export async function previewTypingSounds(manifest: PackManifest, assets: Map<string, PackAsset>, volume: number) {
  if (!manifest.typing) return
  await unlockAudio()
  const buffers = await decodeTypingSounds(manifest.id, manifest.typing, assets)
  const rhythm: [KeystrokeKind, number][] = [
    ["key", 0],
    ["key", 140],
    ["key", 260],
    ["space", 420],
    ["key", 560],
    ["key", 650],
    ["key", 790],
    ["enter", 1050],
  ]
  for (const [kind, delay] of rhythm) {
    window.setTimeout(() => playKeystroke(buffers, kind, manifest.typing!.volume * volume), delay)
  }
}

export function SoundRuntime() {
  const { packs, typingSoundsId, typingVolume, loadPackAssets } = useAppearance()
  // Stored packs read from IndexedDB; keep each one's files while the pack list is unchanged,
  // so dragging the volume slider doesn't reread them.
  const assetCacheRef = useRef(new Map<string, Promise<Map<string, PackAsset>>>())
  useEffect(() => {
    assetCacheRef.current = new Map()
  }, [packs])
  const packAssets = useCallback(
    (id: string) => {
      const cached = assetCacheRef.current.get(id)
      if (cached) return cached
      const pending = loadPackAssets(id)
      assetCacheRef.current.set(id, pending)
      return pending
    },
    [loadPackAssets],
  )

  // Typing sounds: decoded once, then played on every keystroke the editor reports.
  useEffect(() => {
    const entry = typingSoundsId ? packs.find((pack) => pack.manifest.id === typingSoundsId && pack.manifest.typing) : undefined
    const spec = entry?.manifest.typing
    if (!entry || !spec || typingVolume <= 0) return
    let cancelled = false
    let buffers: TypingBuffers | null = null
    void packAssets(entry.manifest.id)
      .then((assets) => decodeTypingSounds(entry.manifest.id, spec, assets))
      .then((decoded) => {
        if (!cancelled) buffers = decoded
      })
    const unsubscribe = subscribeKeystrokes((kind) => {
      if (buffers) playKeystroke(buffers, kind, spec.volume * typingVolume)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [typingSoundsId, typingVolume, packs, packAssets])

  return null
}
