"use client"

// Draws atmospheres. While writing, the equipped one fills the desk around the page (DeskAtmosphere); the
// page stays opaque, so writing stays crisp. Elsewhere in the writing room it sits behind everything
// (Atmosphere), and the Stationer draws the same scenes smaller for previews (AtmosphereCanvas).
// Each holds a single still frame when the system asks for reduced motion, and stops drawing while the
// window is hidden or the canvas is scrolled out of view.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { usePageVisible, usePrefersReducedMotion } from "@/components/appearance/use-environment"
import { createEffect } from "@/lib/appearance/atmosphere-effects"
import type { AtmosphereLayer, ThemeTone } from "@/lib/appearance/package-format"

const FRAME_MS = 1000 / 30
const MAX_PIXEL_RATIO = 1.5
// A still frame shows the scene a few seconds in, once it has settled.
const SETTLE_STEPS = 90

// The same small generator the pack builder uses, so a preview with a seed looks the same every visit.
const seededRandom = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function AtmosphereCanvas({
  layers,
  tone,
  scale = 1,
  seed,
  still = false,
  className,
  style,
}: {
  layers: AtmosphereLayer[]
  tone: ThemeTone
  // Below 1 for previews: the scene drawn smaller, with everything in proportion.
  scale?: number
  seed?: number
  // One frame only, for small pictures in lists.
  still?: boolean
  className?: string
  style?: CSSProperties
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reducedMotion = usePrefersReducedMotion()
  const pageVisible = usePageVisible()
  const [onScreen, setOnScreen] = useState(true)
  // Layers usually arrive as a fresh array each render; only a real change restarts the scene.
  const layersKey = JSON.stringify(layers)
  const stableLayers = useMemo<AtmosphereLayer[]>(() => JSON.parse(layersKey), [layersKey])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting))
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext("2d")
    if (!canvas || !ctx || stableLayers.length === 0) return
    const random = seed === undefined ? Math.random : seededRandom(seed)
    const systems = stableLayers.map((layer) => createEffect(layer, tone, random, { scale }))
    let width = 0
    let height = 0
    const animate = !still && !reducedMotion && pageVisible && onScreen

    const paint = () => {
      ctx.clearRect(0, 0, width, height)
      for (const system of systems) system.draw(ctx)
    }
    const resize = () => {
      const box = canvas.getBoundingClientRect()
      if (box.width === width && box.height === height) return
      width = box.width
      height = box.height
      const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(width * ratio))
      canvas.height = Math.max(1, Math.round(height * ratio))
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      for (const system of systems) system.resize(width, height)
      if (!animate) paint()
    }

    resize()
    for (let index = 0; index < SETTLE_STEPS; index += 1) for (const system of systems) system.step(1 / 30, index / 30)
    paint()
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    if (!animate) return () => observer.disconnect()

    let frame = 0
    let last = performance.now()
    let drawnAt = 0
    const started = last
    const tick = (now: number) => {
      frame = window.requestAnimationFrame(tick)
      if (now - drawnAt < FRAME_MS) return
      const seconds = Math.min(0.1, (now - last) / 1000)
      last = now
      drawnAt = now
      const time = SETTLE_STEPS / 30 + (now - started) / 1000
      for (const system of systems) system.step(seconds, time)
      paint()
    }
    frame = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [stableLayers, tone, scale, seed, still, reducedMotion, pageVisible, onScreen])

  return <canvas ref={canvasRef} aria-hidden="true" className={className} style={style} />
}

// Behind the whole writing room, for views without a desk of their own (Flow mode, the corkboard).
export function Atmosphere() {
  const { activeAtmosphere, tone } = useAppearance()
  if (!activeAtmosphere) return null
  return <AtmosphereCanvas layers={activeAtmosphere.layers} tone={tone} className="atmosphere" />
}

// On the desk around the page while writing. It goes first inside the editor's scrolling area and stays
// put as the page scrolls over it; the page is drawn on top.
export function DeskAtmosphere() {
  const { activeAtmosphere, tone } = useAppearance()
  const holderRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    const desk = holderRef.current?.parentElement
    if (!desk) return
    const measure = () => setSize((previous) => (previous?.width === desk.clientWidth && previous.height === desk.clientHeight ? previous : { width: desk.clientWidth, height: desk.clientHeight }))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(desk)
    return () => observer.disconnect()
  }, [activeAtmosphere])

  if (!activeAtmosphere) return null
  return (
    <div ref={holderRef} aria-hidden="true" className="desk-atmosphere" data-atmosphere={activeAtmosphere.name}>
      {size ? (
        <AtmosphereCanvas
          layers={activeAtmosphere.layers}
          tone={tone}
          className="absolute left-0 top-0"
          style={{ width: size.width, height: size.height }}
        />
      ) : null}
    </div>
  )
}
