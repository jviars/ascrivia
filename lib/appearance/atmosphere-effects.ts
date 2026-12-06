// The atmosphere effects the app can draw. Packs pick an effect and tune density, speed, opacity, and
// color; all drawing code lives here. Every effect has depth (far things are smaller, slower and fainter)
// and, where the effect has one, a light of its own: a fire glowing from below, shafts of sun, lamps
// washing past a window. That's what makes it read as a place rather than dots. Counts scale with the
// area drawn and stay low enough to run beside typing.
//
// A scale below 1 draws the same scene smaller, for previews: sizes, speeds and counts all follow it.

import { BLACK, WHITE, mix, parseHex, rgba, type Rgb } from "./color"
import type { AtmosphereEffect, AtmosphereLayer, ThemeTone } from "./package-format"

export interface EffectSystem {
  resize(width: number, height: number): void
  step(seconds: number, time: number): void
  draw(ctx: CanvasRenderingContext2D): void
}

const DEFAULT_COLORS: Record<AtmosphereEffect, Record<ThemeTone, string>> = {
  rain: { light: "#5b7392", dark: "#a9bfdc" },
  snow: { light: "#8fa2bb", dark: "#ffffff" },
  embers: { light: "#e0701f", dark: "#ff9a3c" },
  fireflies: { light: "#8f8a12", dark: "#e9f78a" },
  dust: { light: "#b08850", dark: "#ffe9c4" },
  droplets: { light: "#5d7a63", dark: "#cfe0d2" },
  lights: { light: "#c98a1c", dark: "#f2c14e" },
  leaves: { light: "#c4581f", dark: "#e07a35" },
}

const TAU = Math.PI * 2

interface Env {
  layer: AtmosphereLayer
  color: Rgb
  dark: boolean
  random: () => number
}

const between = (random: () => number, min: number, max: number) => min + random() * (max - min)
const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const smoothstep = (value: number) => {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

// How many of something to draw: so many per million square pixels at full density, within limits.
const countFor = (layer: AtmosphereLayer, width: number, height: number, perMegapixel: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Math.round(perMegapixel * ((width * height) / 1_000_000) * layer.density * 1.5)))

// Where something appears across the width. The page usually covers the middle of the desk, so things
// that drift (rather than fall in sheets) favor the sides, where they'll be seen.
const marginX = (random: () => number, width: number) => {
  const roll = random()
  if (roll < 0.3) return random() * width * 0.26
  if (roll < 0.6) return width - random() * width * 0.26
  return random() * width
}

// Smooth one-dimensional noise, for gusts and flicker that wander instead of repeating.
function smoothNoise(random: () => number, size = 64) {
  const table = Array.from({ length: size }, () => random())
  return (x: number) => {
    const floor = Math.floor(x)
    const t = x - floor
    const a = table[((floor % size) + size) % size]
    const b = table[(((floor + 1) % size) + size) % size]
    return a + (b - a) * t * t * (3 - 2 * t)
  }
}

/* ---------- sprites ------------------------------------------------------------------ */

// Soft shapes are drawn once into small canvases and stamped, which is far cheaper than a gradient per
// particle. Where there is no document (the checks run in Node), effects fall back to plain circles.

type Sprite = HTMLCanvasElement

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.ceil(width))
  canvas.height = Math.max(1, Math.ceil(height))
  const ctx = canvas.getContext("2d")
  return ctx ? { canvas, ctx } : null
}

// A round light. "core" is a dot with a soft edge; "halo" is all glow, fading like light does.
function dotSprite(color: Rgb, kind: "core" | "halo"): Sprite | null {
  const size = kind === "core" ? 32 : 64
  const made = makeCanvas(size, size)
  if (!made) return null
  const { canvas, ctx } = made
  const half = size / 2
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half)
  const stops: [number, number][] =
    kind === "core"
      ? [
          [0, 1],
          [0.45, 0.95],
          [0.75, 0.4],
          [1, 0],
        ]
      : [
          [0, 1],
          [0.2, 0.62],
          [0.45, 0.24],
          [0.7, 0.07],
          [1, 0],
        ]
  for (const [offset, alpha] of stops) gradient.addColorStop(offset, rgba(color, alpha))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  return canvas
}

// Stamps a sprite centered on a point, or draws a plain circle where sprites can't be made.
function stamp(ctx: CanvasRenderingContext2D, sprite: Sprite | null, color: Rgb, x: number, y: number, radius: number, alpha: number) {
  if (alpha <= 0.004 || radius <= 0) return
  if (sprite) {
    ctx.globalAlpha = Math.min(1, alpha)
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2)
    return
  }
  ctx.globalAlpha = 1
  ctx.fillStyle = rgba(color, Math.min(1, alpha) * 0.7)
  ctx.beginPath()
  ctx.arc(x, y, radius * 0.5, 0, TAU)
  ctx.fill()
}

interface Inner {
  resize(width: number, height: number): void
  step(seconds: number, time: number): void
  draw(ctx: CanvasRenderingContext2D, time: number): void
}

/* ---------- rain ----------------------------------------------------------------------- */

// Rain in three depths, slanted by a wind that gusts, with mist low down and splashes where the nearest
// drops land.
function rain({ layer, color, dark, random }: Env): Inner {
  interface Drop {
    x: number
    y: number
    length: number
    speed: number
    depth: number
    ground: number
  }
  interface Splash {
    x: number
    y: number
    vx: number
    vy: number
    life: number
  }
  let width = 1
  let height = 1
  let drops: Drop[] = []
  let splashes: Splash[] = []
  let rings: { x: number; y: number; life: number }[] = []
  let slant = 0.12
  const gust = smoothNoise(random)

  const spawn = (initial: boolean): Drop => {
    const depth = random() ** 1.6
    const speed = (560 + depth * 640) * layer.speed * between(random, 0.9, 1.1)
    const length = (7 + depth * 22) * between(random, 0.8, 1.2)
    return {
      depth,
      speed,
      length,
      x: between(random, -width * 0.25, width * 1.02),
      y: initial ? between(random, -height * 0.1, height) : between(random, -height * 0.3, -length),
      ground: depth > 0.72 ? height * between(random, 0.84, 1.02) : Number.POSITIVE_INFINITY,
    }
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      const count = countFor(layer, width, height, 380, 70, 720)
      drops = drops.slice(0, count)
      while (drops.length < count) drops.push(spawn(true))
      for (const drop of drops) if (drop.depth > 0.72) drop.ground = height * between(random, 0.84, 1.02)
    },
    step(seconds, time) {
      slant = 0.1 + (gust(time * 0.12) - 0.5) * 0.24
      for (let index = 0; index < drops.length; index += 1) {
        const drop = drops[index]
        drop.y += drop.speed * seconds
        drop.x += drop.speed * slant * seconds
        if (drop.y >= drop.ground) {
          if (splashes.length < 60) {
            const pieces = 2 + Math.floor(random() * 2)
            for (let piece = 0; piece < pieces; piece += 1) {
              splashes.push({ x: drop.x, y: drop.ground, vx: between(random, -70, 70), vy: -between(random, 60, 150), life: between(random, 0.25, 0.4) })
            }
          }
          if (rings.length < 24) rings.push({ x: drop.x, y: drop.ground, life: 0.3 })
          drops[index] = spawn(false)
        } else if (drop.y - drop.length > height || drop.x - drop.length > width * 1.2) {
          drops[index] = spawn(false)
        }
      }
      for (const splash of splashes) {
        splash.vy += 1100 * seconds
        splash.x += splash.vx * seconds
        splash.y += splash.vy * seconds
        splash.life -= seconds
      }
      splashes = splashes.filter((splash) => splash.life > 0)
      for (const ring of rings) ring.life -= seconds
      rings = rings.filter((ring) => ring.life > 0)
    },
    draw(ctx) {
      const opacity = layer.opacity
      // Mist gathers low, where the rain lands.
      const mist = ctx.createLinearGradient(0, height * 0.5, 0, height)
      mist.addColorStop(0, rgba(color, 0))
      mist.addColorStop(1, rgba(color, (dark ? 0.16 : 0.12) * opacity))
      ctx.fillStyle = mist
      ctx.fillRect(0, height * 0.5, width, height * 0.5)

      ctx.lineCap = "round"
      const bands: [number, number, number, number][] = [
        [0, 0.4, 0.8, 0.3],
        [0.4, 0.72, 1.1, 0.5],
        [0.72, 1.01, 1.5, 0.78],
      ]
      for (const [low, high, lineWidth, alpha] of bands) {
        // Each streak twice: the whole of it faint, then its leading third brighter.
        for (const head of [false, true]) {
          ctx.lineWidth = lineWidth
          ctx.strokeStyle = rgba(color, alpha * opacity * (head ? 1 : 0.45))
          ctx.beginPath()
          for (const drop of drops) {
            if (drop.depth < low || drop.depth >= high) continue
            const length = head ? drop.length * 0.35 : drop.length
            ctx.moveTo(drop.x, drop.y)
            ctx.lineTo(drop.x - length * slant, drop.y - length)
          }
          ctx.stroke()
        }
      }

      if (splashes.length > 0) {
        ctx.fillStyle = rgba(color, 0.55 * opacity)
        ctx.beginPath()
        for (const splash of splashes) {
          ctx.moveTo(splash.x + 1, splash.y)
          ctx.arc(splash.x, splash.y, 1, 0, TAU)
        }
        ctx.fill()
      }
      for (const ring of rings) {
        const grown = 1 - ring.life / 0.3
        ctx.strokeStyle = rgba(color, 0.4 * (1 - grown) * opacity)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.ellipse(ring.x, ring.y, 2 + grown * 7, 0.8 + grown * 1.8, 0, 0, TAU)
        ctx.stroke()
      }
    },
  }
}

/* ---------- snow ----------------------------------------------------------------------- */

// Snow in depth: specks far off, soft flakes near, and a few close enough to blur. A slow wind moves
// them all, the nearest most.
function snow({ layer, color, random }: Env): Inner {
  interface Flake {
    x: number
    y: number
    depth: number
    radius: number
    fall: number
    sway: number
    swayRate: number
    phase: number
  }
  let width = 1
  let height = 1
  let flakes: Flake[] = []
  let drift = 0
  const wind = smoothNoise(random)
  const soft = dotSprite(color, "core")
  const blur = dotSprite(color, "halo")

  const spawn = (initial: boolean): Flake => {
    const depth = random() ** 1.4
    const close = depth > 0.94
    const radius = (0.8 + depth * 2.8) * between(random, 0.8, 1.2) * (close ? 2.2 : 1)
    return {
      depth,
      radius,
      fall: (10 + depth * 46) * layer.speed * between(random, 0.85, 1.15),
      sway: 5 + depth * 18,
      swayRate: between(random, 0.4, 1.1),
      phase: random() * TAU,
      x: between(random, 0, width),
      y: initial ? between(random, -10, height) : -radius * 4,
    }
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      const count = countFor(layer, width, height, 200, 40, 460)
      flakes = flakes.slice(0, count)
      while (flakes.length < count) flakes.push(spawn(true))
    },
    step(seconds, time) {
      drift = (wind(time * 0.05) - 0.45) * 70 * layer.speed
      for (let index = 0; index < flakes.length; index += 1) {
        const flake = flakes[index]
        flake.y += flake.fall * seconds
        flake.x += (drift * (0.25 + flake.depth) + Math.cos(time * flake.swayRate + flake.phase) * flake.sway) * seconds
        if (flake.x < -20) flake.x += width + 40
        else if (flake.x > width + 20) flake.x -= width + 40
        if (flake.y - flake.radius * 4 > height) flakes[index] = spawn(false)
      }
    },
    draw(ctx) {
      const opacity = layer.opacity
      for (const flake of flakes) {
        const alpha = (0.4 + flake.depth * 0.6) * opacity
        if (flake.depth > 0.94) stamp(ctx, blur, color, flake.x, flake.y, flake.radius * 2.6, alpha * 0.5)
        else stamp(ctx, soft, color, flake.x, flake.y, flake.radius * 1.6, alpha)
      }
      ctx.globalAlpha = 1
    },
  }
}

/* ---------- embers ----------------------------------------------------------------------- */

// A fire somewhere below: its light breathes up from the bottom edge, embers rise and cool from
// yellow-white to orange to red, and now and then a spark shoots up.
function embers({ layer, color, dark, random }: Env): Inner {
  interface Ember {
    x: number
    y: number
    vy: number
    life: number
    maxLife: number
    depth: number
    size: number
    phase: number
    wobble: number
  }
  interface Spark {
    x: number
    y: number
    vx: number
    vy: number
    life: number
    maxLife: number
  }
  let width = 1
  let height = 1
  let embersNow: Ember[] = []
  let sparks: Spark[] = []
  let glow = 0.5
  const flicker = smoothNoise(random)
  const flutter = smoothNoise(random)
  // Hot to cool.
  const ramp: Rgb[] = [
    { r: 255, g: 244, b: 207 },
    { r: 255, g: 210, b: 122 },
    color,
    mix(color, { r: 176, g: 42, b: 16 }, 0.6),
    { r: 110, g: 30, b: 14 },
  ]
  const cores = ramp.map((shade) => dotSprite(shade, "core"))
  const halos = ramp.map((shade) => dotSprite(shade, "halo"))
  const firelight = mix(color, { r: 255, g: 120, b: 40 }, 0.3)

  const spawn = (initial: boolean): Ember => {
    const depth = random() ** 1.3
    const maxLife = between(random, 4, 10)
    return {
      depth,
      maxLife,
      size: 1 + depth * 2.3,
      vy: -(22 + depth * 70) * layer.speed * between(random, 0.8, 1.25),
      life: initial ? random() * maxLife : 0,
      x: marginX(random, width),
      y: initial ? between(random, height * 0.15, height * 1.02) : height + between(random, 0, 30),
      phase: random() * TAU,
      wobble: between(random, 10, 26),
    }
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      const count = countFor(layer, width, height, 120, 30, 260)
      embersNow = embersNow.slice(0, count)
      while (embersNow.length < count) embersNow.push(spawn(true))
    },
    step(seconds, time) {
      glow = flicker(time * 1.7) * 0.6 + flutter(time * 4.3) * 0.4
      for (let index = 0; index < embersNow.length; index += 1) {
        const ember = embersNow[index]
        ember.life += seconds
        ember.y += ember.vy * seconds
        // Slows a little as it rises and cools.
        ember.vy *= 1 - 0.05 * seconds
        ember.x += (Math.sin(time * 1.1 + ember.phase) * ember.wobble + Math.sin(time * 2.9 + ember.phase * 1.7) * ember.wobble * 0.4) * seconds
        if (ember.life > ember.maxLife || ember.y < -20) embersNow[index] = spawn(false)
      }
      if (sparks.length < 10 && random() < 1.4 * layer.density * seconds) {
        const maxLife = between(random, 0.5, 1.1)
        sparks.push({ x: marginX(random, width), y: height + 4, vx: between(random, -40, 40), vy: -between(random, 220, 380) * layer.speed, life: 0, maxLife })
      }
      for (const spark of sparks) {
        spark.vy += 160 * seconds
        spark.x += spark.vx * seconds
        spark.y += spark.vy * seconds
        spark.life += seconds
      }
      sparks = sparks.filter((spark) => spark.life < spark.maxLife)
    },
    draw(ctx, time) {
      const opacity = layer.opacity
      // Firelight from below, breathing like flames.
      const strength = ((dark ? 0.2 : 0.11) + glow * (dark ? 0.16 : 0.08)) * opacity
      const radius = Math.max(width, height) * 0.85
      const light = ctx.createRadialGradient(width / 2, height * 1.12, 0, width / 2, height * 1.12, radius)
      light.addColorStop(0, rgba(firelight, strength))
      light.addColorStop(0.45, rgba(firelight, strength * 0.42))
      light.addColorStop(1, rgba(firelight, 0))
      ctx.fillStyle = light
      ctx.fillRect(0, 0, width, height)

      if (dark) ctx.globalCompositeOperation = "lighter"
      for (const ember of embersNow) {
        const age = ember.life / ember.maxLife
        const shade = Math.min(ramp.length - 1, Math.floor(age * ramp.length))
        const fade = Math.min(1, ember.life / 0.5) * (1 - age) ** 0.8
        const alpha = fade * (0.7 + 0.3 * Math.sin(time * 10 + ember.phase)) * (0.45 + ember.depth * 0.55) * opacity
        stamp(ctx, halos[shade], ramp[shade], ember.x, ember.y, ember.size * 6.5, alpha * 0.45)
        stamp(ctx, cores[shade], ramp[shade], ember.x, ember.y, ember.size * 1.3, alpha)
      }
      ctx.globalAlpha = 1
      ctx.lineCap = "round"
      ctx.lineWidth = 1.2
      for (const spark of sparks) {
        ctx.strokeStyle = rgba(ramp[0], (1 - spark.life / spark.maxLife) * opacity)
        ctx.beginPath()
        ctx.moveTo(spark.x, spark.y)
        ctx.lineTo(spark.x - spark.vx * 0.03, spark.y - spark.vy * 0.03)
        ctx.stroke()
      }
      ctx.globalCompositeOperation = "source-over"
    },
  }
}

/* ---------- fireflies ---------------------------------------------------------------------- */

// Fireflies wander slowly and flash: a quick rise, a moment lit, a slow fade, then dark for a while.
function fireflies({ layer, color, dark, random }: Env): Inner {
  interface Fly {
    x: number
    y: number
    depth: number
    heading: number
    speed: number
    period: number
    offset: number
    size: number
    seed: number
  }
  let width = 1
  let height = 1
  let flies: Fly[] = []
  const turn = smoothNoise(random, 128)
  const core = dotSprite(mix(color, WHITE, 0.35), "core")
  const halo = dotSprite(color, "halo")

  const spawn = (): Fly => {
    const depth = random() ** 1.2
    const period = between(random, 2.6, 6)
    return {
      depth,
      period,
      offset: random() * period,
      size: 1 + depth * 1.8,
      speed: (5 + depth * 16) * layer.speed,
      heading: random() * TAU,
      x: marginX(random, width),
      y: height * (0.15 + 0.85 * random() ** 0.7),
      seed: random() * 100,
    }
  }

  const brightness = (fly: Fly, time: number) => {
    const cycle = ((time + fly.offset) % fly.period) / fly.period
    if (cycle < 0.08) return (cycle / 0.08) ** 2
    if (cycle < 0.24) return 1
    if (cycle < 0.48) return (1 - (cycle - 0.24) / 0.24) ** 1.6
    return 0
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      const count = countFor(layer, width, height, 90, 18, 180)
      flies = flies.slice(0, count)
      while (flies.length < count) flies.push(spawn())
    },
    step(seconds, time) {
      for (const fly of flies) {
        fly.heading += (turn(time * 0.35 + fly.seed) - 0.5) * 3 * seconds
        fly.x += Math.cos(fly.heading) * fly.speed * seconds
        fly.y += Math.sin(fly.heading) * fly.speed * 0.7 * seconds
        if (fly.x < -20) fly.x = width + 20
        else if (fly.x > width + 20) fly.x = -20
        if (fly.y < -20) fly.y = height + 20
        else if (fly.y > height + 20) fly.y = -20
      }
    },
    draw(ctx, time) {
      const opacity = layer.opacity
      if (dark) ctx.globalCompositeOperation = "lighter"
      for (const fly of flies) {
        const lit = brightness(fly, time)
        const near = fly.depth > 0.9
        if (lit <= 0.01) {
          // Between flashes, a faint glow still shows where it is.
          stamp(ctx, core, color, fly.x, fly.y, fly.size * 1.2, 0.16 * opacity)
          continue
        }
        stamp(ctx, halo, color, fly.x, fly.y, fly.size * (near ? 18 : 9 + fly.depth * 6), lit * (near ? 0.38 : 0.6) * opacity)
        if (!near) stamp(ctx, core, color, fly.x, fly.y, fly.size * 1.5, lit * (0.6 + 0.4 * fly.depth) * opacity)
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = "source-over"
    },
  }
}

/* ---------- sunbeam ------------------------------------------------------------------------ */

// Shafts of afternoon sun from the upper right, brightening and dimming as clouds pass, with dust that
// only shows where the light catches it.
function dust({ layer, color, dark, random }: Env): Inner {
  interface Mote {
    x: number
    y: number
    depth: number
    size: number
    phase: number
    vx: number
    vy: number
  }
  // Each shaft: where it meets the top edge and how wide it is, as fractions of the width, and how bright.
  // They fall across the whole room, so some always land beside the page.
  const SHAFTS = [
    { x: 0.94, width: 0.16, strength: 1 },
    { x: 0.78, width: 0.07, strength: 0.55 },
    { x: 0.3, width: 0.12, strength: 0.8 },
    { x: 0.14, width: 0.06, strength: 0.5 },
  ]
  const SLOPE = 0.22
  let width = 1
  let height = 1
  let motes: Mote[] = []
  let shafts: HTMLCanvasElement | null = null
  let breath = 1
  const clouds = smoothNoise(random)
  const core = dotSprite(color, "core")
  const blur = dotSprite(color, "halo")

  const spawn = (): Mote => {
    const depth = random() ** 1.3
    return {
      depth,
      size: 0.6 + depth * 1.6,
      phase: random() * TAU,
      vx: between(random, -6, 6) * layer.speed,
      vy: between(random, -4, 5) * layer.speed,
      x: random() * width,
      y: random() * height,
    }
  }

  // How brightly the sun falls on a point, from 0 to 1.
  const lightAt = (x: number, y: number) => {
    let best = 0
    for (const shaft of SHAFTS) {
      const center = shaft.x * width - y * SLOPE
      const half = (shaft.width * width) / 2
      const across = 1 - Math.abs(x - center) / half
      if (across <= 0) continue
      best = Math.max(best, smoothstep(across) * shaft.strength)
    }
    return best * (1 - 0.45 * (y / height))
  }

  const paintShafts = (ctx: CanvasRenderingContext2D) => {
    for (const shaft of SHAFTS) {
      const top = shaft.x * width
      const half = (shaft.width * width) / 2
      const drop = height * SLOPE
      const middle = height / 2
      const across = ctx.createLinearGradient(top - half - middle * SLOPE, middle, top + half - middle * SLOPE, middle)
      across.addColorStop(0, rgba(color, 0))
      across.addColorStop(0.5, rgba(color, (dark ? 0.24 : 0.32) * shaft.strength))
      across.addColorStop(1, rgba(color, 0))
      ctx.fillStyle = across
      ctx.beginPath()
      ctx.moveTo(top - half, 0)
      ctx.lineTo(top + half, 0)
      ctx.lineTo(top + half - drop, height)
      ctx.lineTo(top - half - drop, height)
      ctx.closePath()
      ctx.fill()
    }
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      const count = countFor(layer, width, height, 150, 30, 320)
      motes = motes.slice(0, count)
      while (motes.length < count) motes.push(spawn())
      // The shafts don't move, so they're painted once, fading toward the floor.
      const made = makeCanvas(width, height)
      shafts = null
      if (made) {
        paintShafts(made.ctx)
        made.ctx.globalCompositeOperation = "destination-in"
        const fall = made.ctx.createLinearGradient(0, 0, 0, height)
        fall.addColorStop(0, "rgba(0, 0, 0, 1)")
        fall.addColorStop(1, "rgba(0, 0, 0, 0.4)")
        made.ctx.fillStyle = fall
        made.ctx.fillRect(0, 0, width, height)
        shafts = made.canvas
      }
    },
    step(seconds, time) {
      breath = 0.72 + 0.28 * clouds(time * 0.12)
      for (const mote of motes) {
        mote.x += (mote.vx + Math.sin(time * 0.25 + mote.phase) * 5) * seconds
        mote.y += (mote.vy + Math.cos(time * 0.19 + mote.phase) * 3) * seconds
        if (mote.x < -5) mote.x = width + 5
        else if (mote.x > width + 5) mote.x = -5
        if (mote.y < -5) mote.y = height + 5
        else if (mote.y > height + 5) mote.y = -5
      }
    },
    draw(ctx, time) {
      const opacity = layer.opacity
      if (shafts) {
        ctx.globalAlpha = opacity * breath
        ctx.drawImage(shafts, 0, 0, width, height)
      } else {
        paintShafts(ctx)
      }
      if (dark) ctx.globalCompositeOperation = "lighter"
      for (const mote of motes) {
        const lit = lightAt(mote.x, mote.y) * breath
        const alpha = (0.08 + 0.92 * lit) * (0.72 + 0.28 * Math.sin(time * 2.4 + mote.phase)) * (0.4 + 0.6 * mote.depth) * opacity
        if (mote.depth > 0.88) stamp(ctx, blur, color, mote.x, mote.y, mote.size * 4, alpha * 0.45)
        else stamp(ctx, core, color, mote.x, mote.y, mote.size * 1.6, alpha)
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = "source-over"
    },
  }
}

/* ---------- rain on glass ------------------------------------------------------------------ */

// Looking through wet glass: drops land and bead, beads that touch join, and heavy ones run down in fits
// and starts, gathering others and leaving a wet trail of tiny beads behind.
function droplets({ layer, color, dark, random }: Env): Inner {
  interface Bead {
    x: number
    y: number
    r: number
    shown: number
  }
  interface Runner {
    x: number
    y: number
    r: number
    vy: number
    pause: number
    lastTrail: number
    seed: number
  }
  interface Streak {
    x1: number
    y1: number
    x2: number
    y2: number
    width: number
    life: number
  }
  let width = 1
  let height = 1
  let beads: Bead[] = []
  let runners: Runner[] = []
  let streaks: Streak[] = []
  let maxBeads = 0
  let hits = 0
  const wander = smoothNoise(random, 128)
  const shadow = mix(color, BLACK, dark ? 0.55 : 0.4)
  const shine = mix(color, WHITE, 0.8)

  // A bead of water: a dark rim, a clear body, light gathered at the bottom and a bright glint at the top.
  const beadSprite = (() => {
    const made = makeCanvas(64, 64)
    if (!made) return null
    const { canvas, ctx } = made
    const body = ctx.createRadialGradient(32, 27, 0, 32, 32, 32)
    body.addColorStop(0, rgba(shine, dark ? 0.1 : 0.16))
    body.addColorStop(0.68, rgba(color, dark ? 0.14 : 0.1))
    body.addColorStop(0.9, rgba(shadow, dark ? 0.7 : 0.55))
    body.addColorStop(1, rgba(shadow, 0))
    ctx.fillStyle = body
    ctx.fillRect(0, 0, 64, 64)
    const caustic = ctx.createRadialGradient(32, 46, 0, 32, 46, 17)
    caustic.addColorStop(0, rgba(shine, 0.45))
    caustic.addColorStop(1, rgba(shine, 0))
    ctx.fillStyle = caustic
    ctx.fillRect(0, 0, 64, 64)
    const glint = ctx.createRadialGradient(23, 19, 0, 23, 19, 10)
    glint.addColorStop(0, "rgba(255, 255, 255, 0.95)")
    glint.addColorStop(1, "rgba(255, 255, 255, 0)")
    ctx.fillStyle = glint
    ctx.fillRect(0, 0, 64, 64)
    return canvas
  })()

  const newBead = (r: number): Bead => ({ x: marginX(random, width), y: random() * height, r, shown: 0 })

  const drawBead = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number, stretch = 1) => {
    if (beadSprite) {
      ctx.globalAlpha = Math.min(1, alpha)
      ctx.drawImage(beadSprite, x - r * 1.15, y - r * 1.15 * stretch, r * 2.3, r * 2.3 * stretch)
      return
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = rgba(shadow, alpha * 0.35)
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TAU)
    ctx.fill()
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      maxBeads = countFor(layer, width, height, 190, 40, 300)
      beads = beads.filter((bead) => bead.x <= width && bead.y <= height).slice(0, maxBeads)
      while (beads.length < maxBeads * 0.75) {
        const bead = newBead(1.4 + random() ** 2.2 * 6)
        bead.shown = 1
        beads.push(bead)
      }
    },
    step(seconds, time) {
      // Rain landing on the glass.
      hits += maxBeads * 0.06 * layer.speed * seconds
      while (hits >= 1) {
        hits -= 1
        const bead = newBead(1.2 + random() ** 2.5 * 4.4)
        const touching = beads.find((other) => Math.hypot(other.x - bead.x, other.y - bead.y) < other.r + bead.r)
        if (touching) touching.r = Math.min(8.5, Math.hypot(touching.r, bead.r))
        else beads.push(bead)
        if (beads.length > maxBeads) beads.shift()
      }
      for (const bead of beads) bead.shown = Math.min(1, bead.shown + seconds * 3)

      // A heavy bead lets go.
      if (runners.length < 3 + Math.round(5 * layer.density) && random() < 0.7 * layer.speed * seconds) {
        let pick = -1
        for (let tries = 0; tries < 8; tries += 1) {
          const index = Math.floor(random() * beads.length)
          if (beads[index] && beads[index].r > 4.2 && (pick < 0 || beads[index].r > beads[pick].r)) pick = index
        }
        if (pick >= 0) {
          const [bead] = beads.splice(pick, 1)
          runners.push({ x: bead.x, y: bead.y, r: bead.r + 1, vy: 0, pause: between(random, 0.1, 0.5), lastTrail: bead.y, seed: random() * 100 })
        }
      }

      for (const runner of runners) {
        const fromX = runner.x
        const fromY = runner.y
        if (runner.pause > 0) {
          runner.pause -= seconds
        } else {
          const target = (40 + runner.r * 18) * layer.speed
          runner.vy += (target - runner.vy) * Math.min(1, seconds * 6)
          if (random() < 1.1 * seconds) {
            runner.pause = between(random, 0.15, 0.9)
            runner.vy = 0
          }
        }
        runner.y += runner.vy * seconds
        runner.x += (wander(time * 1.3 + runner.seed) - 0.5) * 30 * seconds * (runner.vy > 1 ? 1 : 0)
        if (runner.y - runner.lastTrail > between(random, 9, 18)) {
          runner.lastTrail = runner.y
          beads.push({ x: runner.x + between(random, -0.8, 0.8), y: runner.y - runner.r * 0.8, r: runner.r * between(random, 0.22, 0.4), shown: 1 })
          runner.r = Math.max(1.5, runner.r - 0.06)
        }
        if (runner.vy > 1 && streaks.length < 160) {
          streaks.push({ x1: fromX, y1: fromY, x2: runner.x, y2: runner.y, width: runner.r * 0.9, life: 1 })
        }
        for (let index = beads.length - 1; index >= 0; index -= 1) {
          const bead = beads[index]
          if (bead.y < runner.y - runner.r * 2) continue
          if (Math.hypot(bead.x - runner.x, bead.y - runner.y) < (runner.r + bead.r) * 0.9) {
            runner.r = Math.min(10, Math.hypot(runner.r, bead.r * 0.75))
            beads.splice(index, 1)
          }
        }
      }
      runners = runners.filter((runner) => runner.y - runner.r <= height)
      for (const streak of streaks) streak.life -= seconds / 7
      streaks = streaks.filter((streak) => streak.life > 0)
    },
    draw(ctx) {
      const opacity = layer.opacity
      // The glass itself, barely there.
      ctx.fillStyle = rgba(color, (dark ? 0.05 : 0.06) * opacity)
      ctx.fillRect(0, 0, width, height)
      const fog = ctx.createLinearGradient(0, 0, 0, height * 0.4)
      fog.addColorStop(0, rgba(dark ? shine : color, (dark ? 0.08 : 0.09) * opacity))
      fog.addColorStop(1, rgba(dark ? shine : color, 0))
      ctx.fillStyle = fog
      ctx.fillRect(0, 0, width, height * 0.4)

      ctx.lineCap = "round"
      for (const [low, high] of [
        [0, 0.34],
        [0.34, 0.67],
        [0.67, 1.01],
      ]) {
        ctx.strokeStyle = rgba(dark ? shine : shadow, 0.16 * ((low + high) / 2) * opacity)
        ctx.lineWidth = 3
        ctx.beginPath()
        for (const streak of streaks) {
          if (streak.life < low || streak.life >= high) continue
          ctx.moveTo(streak.x1, streak.y1)
          ctx.lineTo(streak.x2, streak.y2)
        }
        ctx.stroke()
      }
      for (const bead of beads) drawBead(ctx, bead.x, bead.y, bead.r, bead.shown * opacity)
      for (const runner of runners) drawBead(ctx, runner.x, runner.y, runner.r, opacity, 1.25)
      ctx.globalAlpha = 1
    },
  }
}

/* ---------- passing lights ----------------------------------------------------------------- */

// The view from a train at night: far-off villages drifting by, lamps at crossings sliding past, the
// near lamps on their poles streaking through and washing the room with light, and now and then a whole
// station going by.
function lights({ layer, color, dark, random }: Env): Inner {
  type Kind = "far" | "mid" | "near"
  interface Light {
    kind: Kind
    x: number
    y: number
    speed: number
    length: number
    size: number
    tint: number
    phase: number
  }
  interface Star {
    x: number
    y: number
    size: number
    phase: number
  }
  let width = 1
  let height = 1
  let stars: Star[] = []
  let passing: Light[] = []
  const timers = { far: 0, mid: 0, near: 0, station: between(random, 6, 14), stationLamps: 0, stationGap: 0, stationY: 0 }
  // Mostly the lamps' own warm color, some whiter, and the odd red or green signal.
  const tints: Rgb[] = [color, mix(color, WHITE, 0.55), { r: 255, g: 96, b: 80 }, { r: 110, g: 228, b: 160 }]
  const cores = tints.map((tint) => dotSprite(tint, "core"))
  const halos = tints.map((tint) => dotSprite(tint, "halo"))
  const starColor = mix(color, WHITE, 0.8)
  const starSprite = dotSprite(starColor, "core")

  // A horizontal streak: bright at its leading (left) end, trailing off to the right.
  const streaks = tints.map((tint) => {
    const made = makeCanvas(128, 16)
    if (!made) return null
    const { canvas, ctx } = made
    const along = ctx.createLinearGradient(0, 0, 128, 0)
    along.addColorStop(0, rgba(tint, 0))
    along.addColorStop(0.06, rgba(tint, 1))
    along.addColorStop(0.3, rgba(tint, 0.55))
    along.addColorStop(1, rgba(tint, 0))
    ctx.fillStyle = along
    ctx.fillRect(0, 0, 128, 16)
    ctx.globalCompositeOperation = "destination-in"
    const across = ctx.createLinearGradient(0, 0, 0, 16)
    across.addColorStop(0, "rgba(0, 0, 0, 0)")
    across.addColorStop(0.5, "rgba(0, 0, 0, 1)")
    across.addColorStop(1, "rgba(0, 0, 0, 0)")
    ctx.fillStyle = across
    ctx.fillRect(0, 0, 128, 16)
    return canvas
  })

  const pickTint = (signals: boolean) => {
    const roll = random()
    if (signals && roll < 0.08) return roll < 0.04 ? 2 : 3
    return roll < 0.35 ? 1 : 0
  }

  const add = (kind: Kind, x: number, y?: number) => {
    const speedScale = layer.speed
    if (kind === "far") {
      // A village: a few lights close together.
      const baseY = y ?? height * between(random, 0.58, 0.8)
      const speed = between(random, 10, 26) * speedScale
      const count = 2 + Math.floor(random() * 6)
      for (let index = 0; index < count && passing.length < 110; index += 1) {
        passing.push({ kind, x: x + random() * 70, y: baseY + between(random, -7, 7), speed, length: 0, size: between(random, 0.7, 1.5), tint: pickTint(false), phase: random() * TAU })
      }
      return
    }
    if (kind === "mid") {
      const speed = between(random, 110, 240) * speedScale
      passing.push({ kind, x, y: y ?? height * between(random, 0.34, 0.84), speed, length: speed * 0.28, size: between(random, 1, 2), tint: pickTint(true), phase: random() * TAU })
      return
    }
    const speed = between(random, 650, 1000) * speedScale
    passing.push({ kind, x, y: y ?? height * between(random, 0.08, 0.4), speed, length: speed * 0.2, size: between(random, 2.2, 3.4), tint: pickTint(false), phase: random() * TAU })
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      const starCount = countFor(layer, width, height, 40, 10, 80)
      stars = Array.from({ length: starCount }, () => ({ x: random() * width, y: random() ** 1.6 * height * 0.45, size: between(random, 0.5, 1.2), phase: random() * TAU }))
      // Start with the view already moving.
      passing = []
      for (let x = 0; x < width; x += between(random, 90, 200)) add("far", x)
      for (let x = 0; x < width; x += between(random, 50, 140)) add("mid", x)
    },
    step(seconds) {
      const rate = layer.density * layer.speed
      timers.far -= seconds
      timers.mid -= seconds
      timers.near -= seconds
      timers.station -= seconds
      if (timers.far <= 0) {
        add("far", width + 20)
        timers.far = between(random, 1.2, 3) / rate
      }
      if (timers.mid <= 0) {
        add("mid", width + 20)
        timers.mid = between(random, 0.15, 0.5) / rate
      }
      if (timers.near <= 0 && timers.stationLamps === 0) {
        add("near", width + 80)
        timers.near = between(random, 1, 2.4) / layer.speed
      }
      if (timers.station <= 0 && timers.stationLamps === 0) {
        timers.stationLamps = 8 + Math.floor(random() * 7)
        timers.stationGap = 0
        timers.stationY = height * between(random, 0.12, 0.3)
        timers.station = between(random, 22, 38) / layer.speed
      }
      if (timers.stationLamps > 0) {
        timers.stationGap -= seconds
        if (timers.stationGap <= 0) {
          add("near", width + 80, timers.stationY)
          timers.stationLamps -= 1
          timers.stationGap = between(random, 0.16, 0.22) / layer.speed
        }
      }
      for (const light of passing) light.x -= light.speed * seconds
      passing = passing.filter((light) => light.x + light.length > -260).slice(-110)
    },
    draw(ctx, time) {
      const opacity = layer.opacity
      for (const star of stars) stamp(ctx, starSprite, starColor, star.x, star.y, star.size * 1.6, (0.22 + 0.2 * Math.sin(time * 1.3 + star.phase)) * opacity)
      // Towns light the sky a little along the horizon.
      const horizon = ctx.createLinearGradient(0, height * 0.5, 0, height)
      horizon.addColorStop(0, rgba(color, 0))
      horizon.addColorStop(0.45, rgba(color, (dark ? 0.06 : 0.05) * opacity))
      horizon.addColorStop(1, rgba(color, 0.01 * opacity))
      ctx.globalAlpha = 1
      ctx.fillStyle = horizon
      ctx.fillRect(0, height * 0.5, width, height * 0.5)

      // Near lamps wash the room as they pass.
      for (const light of passing) {
        if (light.kind !== "near" || light.x < -240 || light.x > width + 240) continue
        const wash = ctx.createLinearGradient(light.x - 240, 0, light.x + 240, 0)
        wash.addColorStop(0, rgba(tints[light.tint], 0))
        wash.addColorStop(0.5, rgba(tints[light.tint], (dark ? 0.1 : 0.07) * opacity))
        wash.addColorStop(1, rgba(tints[light.tint], 0))
        ctx.globalAlpha = 1
        ctx.fillStyle = wash
        ctx.fillRect(light.x - 240, 0, 480, height)
      }

      if (dark) ctx.globalCompositeOperation = "lighter"
      for (const light of passing) {
        const tint = tints[light.tint]
        if (light.kind === "far") {
          const twinkle = 0.75 + 0.25 * Math.sin(time * 2 + light.phase)
          stamp(ctx, halos[light.tint], tint, light.x, light.y, light.size * 4, 0.18 * twinkle * opacity)
          stamp(ctx, cores[light.tint], tint, light.x, light.y, light.size * 1.4, 0.75 * twinkle * opacity)
          continue
        }
        const near = light.kind === "near"
        const thickness = light.size * (near ? 3.2 : 2.6)
        const streak = streaks[light.tint]
        if (streak) {
          ctx.globalAlpha = (near ? 0.85 : 0.7) * opacity
          ctx.drawImage(streak, light.x - thickness, light.y - thickness / 2, light.length + thickness, thickness)
        } else {
          ctx.globalAlpha = 1
          ctx.strokeStyle = rgba(tint, 0.6 * opacity)
          ctx.lineWidth = light.size
          ctx.beginPath()
          ctx.moveTo(light.x, light.y)
          ctx.lineTo(light.x + light.length, light.y)
          ctx.stroke()
        }
        stamp(ctx, halos[light.tint], tint, light.x, light.y, light.size * (near ? 12 : 6), (near ? 0.42 : 0.32) * opacity)
        stamp(ctx, cores[light.tint], tint, light.x, light.y, light.size * 1.5, opacity)
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = "source-over"
    },
  }
}

/* ---------- falling leaves ------------------------------------------------------------------ */

// Leaves coming down in a fall wind: maples and plain leaves in rust, red, gold and brown, each one
// swaying as it falls, turning and flipping over, dropping faster edge-on. Gusts push them all one way.
// A few of the nearest settle along the bottom and fade, and an October sun lights the room from a
// corner.
function leaves({ layer, color, dark, random }: Env): Inner {
  interface Leaf {
    x: number
    y: number
    depth: number
    size: number
    fall: number
    sway: number
    swayRate: number
    flipRate: number
    spin: number
    phase: number
    shape: number
    shade: number
    // Seconds since it came to rest at the bottom; 0 while falling.
    resting: number
    angle: number
    flip: number
  }
  const REST_SECONDS = 9
  let width = 1
  let height = 1
  let fallen: Leaf[] = []
  let wind = 0
  const gusts = smoothNoise(random)
  const shades: Rgb[] = [
    color,
    mix(color, { r: 196, g: 40, b: 22 }, 0.45),
    mix(color, { r: 236, g: 182, b: 60 }, 0.55),
    mix(color, { r: 112, g: 62, b: 26 }, 0.5),
  ]
  const sunlight = mix(color, { r: 255, g: 204, b: 96 }, 0.6)

  // A leaf drawn once per shape and shade: a five-lobed maple, or a plain leaf with a point, each with
  // its veins and a stem, lit a little from one side.
  const sprites = [0, 1].map((shape) =>
    shades.map((shade) => {
      const made = makeCanvas(64, 64)
      if (!made) return null
      const { canvas, ctx } = made
      const vein = rgba(mix(shade, BLACK, 0.4), 0.55)
      ctx.beginPath()
      if (shape === 0) {
        for (let index = 0; index <= 60; index += 1) {
          const theta = -Math.PI / 2 + (index / 60) * TAU
          // Five pointed lobes with a toothed edge, and a notch where the stem joins.
          const lobes = Math.abs(Math.cos(2.5 * (theta + Math.PI / 2))) ** 1.4
          const teeth = Math.abs(Math.sin(12.5 * theta)) * 2.2
          const radius = (26 * (0.36 + 0.64 * lobes) + teeth) * (theta > 1.15 && theta < 2 ? 0.55 : 1)
          const x = 32 + Math.cos(theta) * radius
          const y = 30 + Math.sin(theta) * radius
          if (index === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
      } else {
        ctx.moveTo(32, 4)
        ctx.quadraticCurveTo(56, 26, 32, 56)
        ctx.quadraticCurveTo(8, 26, 32, 4)
      }
      ctx.closePath()
      ctx.fillStyle = rgba(shade, 1)
      ctx.fill()
      const light = ctx.createLinearGradient(10, 6, 54, 56)
      light.addColorStop(0, "rgba(255, 255, 255, 0.22)")
      light.addColorStop(0.6, "rgba(255, 255, 255, 0)")
      light.addColorStop(1, "rgba(0, 0, 0, 0.16)")
      ctx.globalCompositeOperation = "source-atop"
      ctx.fillStyle = light
      ctx.fillRect(0, 0, 64, 64)
      ctx.globalCompositeOperation = "source-over"
      ctx.strokeStyle = vein
      ctx.lineWidth = 1.6
      ctx.lineCap = "round"
      ctx.beginPath()
      if (shape === 0) {
        for (const theta of [-Math.PI / 2, -Math.PI / 2 + 1.26, -Math.PI / 2 - 1.26, -Math.PI / 2 + 2.3, -Math.PI / 2 - 2.3]) {
          ctx.moveTo(32, 34)
          ctx.lineTo(32 + Math.cos(theta) * 20, 34 + Math.sin(theta) * 20)
        }
        ctx.moveTo(32, 34)
        ctx.lineTo(32, 62)
      } else {
        ctx.moveTo(32, 8)
        ctx.lineTo(32, 62)
        for (const y of [20, 30, 40]) {
          ctx.moveTo(32, y + 6)
          ctx.lineTo(22, y)
          ctx.moveTo(32, y + 6)
          ctx.lineTo(42, y)
        }
      }
      ctx.stroke()
      return canvas
    }),
  )

  const spawn = (initial: boolean): Leaf => {
    const depth = random() ** 1.3
    const size = (5.5 + depth * 12) * between(random, 0.8, 1.2)
    const fromSide = !initial && wind > 30 && random() < 0.35
    return {
      depth,
      size,
      fall: (20 + depth * 46) * layer.speed * between(random, 0.85, 1.15),
      sway: (18 + depth * 38) * between(random, 0.7, 1.2),
      swayRate: between(random, 0.7, 1.5),
      flipRate: between(random, 0.6, 1.8),
      spin: between(random, -0.6, 0.6),
      phase: random() * TAU,
      shape: random() < 0.6 ? 0 : 1,
      shade: Math.floor(random() * shades.length),
      resting: 0,
      angle: 0,
      flip: 1,
      x: fromSide ? -size * 2 : marginX(random, width),
      y: initial ? between(random, -height * 0.1, height) : fromSide ? between(random, 0, height * 0.6) : -size * 2,
    }
  }

  return {
    resize(nextWidth, nextHeight) {
      width = nextWidth
      height = nextHeight
      const count = countFor(layer, width, height, 75, 14, 170)
      fallen = fallen.slice(0, count)
      while (fallen.length < count) fallen.push(spawn(true))
    },
    step(seconds, time) {
      wind = (gusts(time * 0.08) - 0.38) * 90 * layer.speed
      let resting = 0
      for (const leaf of fallen) if (leaf.resting > 0) resting += 1
      for (let index = 0; index < fallen.length; index += 1) {
        const leaf = fallen[index]
        if (leaf.resting > 0) {
          leaf.resting += seconds
          if (leaf.resting > REST_SECONDS) fallen[index] = spawn(false)
          continue
        }
        const sway = Math.cos(time * leaf.swayRate + leaf.phase)
        leaf.flip = Math.cos(time * leaf.flipRate + leaf.phase * 1.3)
        leaf.angle = Math.sin(time * leaf.swayRate + leaf.phase) * 0.9 + leaf.spin * time
        // Edge-on, a leaf slips down faster.
        leaf.y += leaf.fall * (1 + 0.6 * (1 - Math.abs(leaf.flip))) * seconds
        leaf.x += (wind * (0.4 + leaf.depth) + sway * leaf.sway) * seconds
        if (leaf.depth > 0.6 && resting < 24 && leaf.y >= height - leaf.size * between(random, 0.4, 1.6)) {
          leaf.resting = 0.001
          leaf.flip = Math.sign(leaf.flip || 1) * Math.max(0.55, Math.abs(leaf.flip))
          resting += 1
        } else if (leaf.y - leaf.size * 2 > height || leaf.x - leaf.size * 2 > width + 40 || leaf.x + leaf.size * 2 < -60) {
          fallen[index] = spawn(false)
        }
      }
    },
    draw(ctx) {
      const opacity = layer.opacity
      // Low October sun from the upper left.
      const radius = Math.max(width, height) * 0.95
      const sun = ctx.createRadialGradient(width * 0.1, -height * 0.05, 0, width * 0.1, -height * 0.05, radius)
      sun.addColorStop(0, rgba(sunlight, (dark ? 0.08 : 0.12) * opacity))
      sun.addColorStop(0.5, rgba(sunlight, (dark ? 0.03 : 0.05) * opacity))
      sun.addColorStop(1, rgba(sunlight, 0))
      ctx.globalAlpha = 1
      ctx.fillStyle = sun
      ctx.fillRect(0, 0, width, height)

      for (const leaf of fallen) {
        let alpha = (0.55 + 0.45 * leaf.depth) * opacity
        if (leaf.resting > 0) alpha *= Math.min(1, (REST_SECONDS - leaf.resting) / 2.5)
        // The back of a leaf is a little duller.
        if (leaf.flip < 0) alpha *= 0.82
        if (alpha <= 0.01) continue
        const flip = Math.sign(leaf.flip || 1) * Math.max(0.14, Math.abs(leaf.flip))
        const sprite = sprites[leaf.shape][leaf.shade]
        ctx.save()
        ctx.translate(leaf.x, leaf.y)
        ctx.rotate(leaf.angle)
        ctx.scale(flip, 1)
        ctx.globalAlpha = Math.min(1, alpha)
        if (sprite) {
          ctx.drawImage(sprite, -leaf.size, -leaf.size, leaf.size * 2, leaf.size * 2)
        } else {
          ctx.fillStyle = rgba(shades[leaf.shade], 1)
          ctx.beginPath()
          ctx.ellipse(0, 0, leaf.size * 0.7, leaf.size, 0, 0, TAU)
          ctx.fill()
        }
        ctx.restore()
      }
      ctx.globalAlpha = 1
    },
  }
}

/* ---------- making one ---------------------------------------------------------------------- */

const EFFECTS: Record<AtmosphereEffect, (env: Env) => Inner> = { rain, snow, embers, fireflies, dust, droplets, lights, leaves }

export function createEffect(
  layer: AtmosphereLayer,
  tone: ThemeTone,
  random: () => number = Math.random,
  options: { scale?: number } = {},
): EffectSystem {
  const scale = options.scale ?? 1
  const color: Rgb = parseHex(layer.color) ?? parseHex(DEFAULT_COLORS[layer.effect][tone])!
  const inner = EFFECTS[layer.effect]({ layer, color, dark: tone === "dark", random })
  let time = 0
  return {
    resize(width, height) {
      inner.resize(Math.max(1, width / scale), Math.max(1, height / scale))
    },
    step(seconds, now) {
      time = now
      inner.step(Math.min(0.1, Math.max(0, seconds)), now)
    },
    draw(ctx) {
      ctx.save()
      if (scale !== 1) ctx.scale(scale, scale)
      inner.draw(ctx, time)
      ctx.restore()
    },
  }
}
