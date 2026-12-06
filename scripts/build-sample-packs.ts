// Builds the packs that ship with the app (public/packs). Run with `npm run packs:build`.
//
// Hearth, Greenhouse, Night Train and Maple Hollow are whole places: each has a two-sided (or always-dark) theme with
// paper texture, an atmosphere, its own typing sounds, and a companion that uses every state, reaction
// and growth stage, with a sound for reaching a goal. (Each also comes with a profile look, whose art is
// in public/packs/profiles.) Three small packs hold the Study's typing sounds. Everything is drawn and synthesized here, so the
// output is reproducible and there are no third-party assets to license.

import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { PACK_FORMAT, PACK_SCHEMA_VERSION, type PackManifest, type TypingSoundsSpec } from "../lib/appearance/package-format"
import { readPackFile } from "../lib/appearance/package-reader"
import { writePackFile } from "../lib/appearance/package-writer"
import { encodePng, encodeWav, seededRandom } from "./pack-media"

type Rgba = [number, number, number, number]

const hex = (value: string, alpha = 255): Rgba => [
  Number.parseInt(value.slice(1, 3), 16),
  Number.parseInt(value.slice(3, 5), 16),
  Number.parseInt(value.slice(5, 7), 16),
  alpha,
]

// ---------------------------------------------------------------------------------------------
// Campfire sprite sheet: 32×32 frames, one animation per row.

const FRAME = 32
const COLUMNS = 8
const BASE_Y = 24

const COLORS = {
  core: hex("#fff6c9"),
  yellow: hex("#ffd04a"),
  orange: hex("#ff8c1f"),
  red: hex("#e2461c"),
  deepRed: hex("#a8261a"),
  barkDark: hex("#3d2412"),
  bark: hex("#5c3519"),
  barkLight: hex("#8a5a2b"),
  endGrain: hex("#c99a62"),
  emberHot: hex("#ff7a1f"),
  emberDim: hex("#b8361a"),
  spark: hex("#ffe9a0"),
  shadow: [0, 0, 0, 56] as Rgba,
  sleepZ: hex("#efe3cf", 220),
}

class Sheet {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8Array

  constructor(columns: number, rows: number) {
    this.width = columns * FRAME
    this.height = rows * FRAME
    this.pixels = new Uint8Array(this.width * this.height * 4)
  }

  set(column: number, row: number, x: number, y: number, [r, g, b, a]: Rgba) {
    if (x < 0 || y < 0 || x >= FRAME || y >= FRAME) return
    const offset = ((row * FRAME + y) * this.width + column * FRAME + x) * 4
    const existing = this.pixels[offset + 3] / 255
    const alpha = a / 255
    const out = alpha + existing * (1 - alpha)
    if (out === 0) return
    const blend = (source: number, destination: number) => (source * alpha + destination * existing * (1 - alpha)) / out
    this.pixels[offset] = Math.round(blend(r, this.pixels[offset]))
    this.pixels[offset + 1] = Math.round(blend(g, this.pixels[offset + 1]))
    this.pixels[offset + 2] = Math.round(blend(b, this.pixels[offset + 2]))
    this.pixels[offset + 3] = Math.round(out * 255)
  }
}

const hash = (x: number, y: number) => {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return value - Math.floor(value)
}

const smoothNoise = (x: number, y: number) => {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  const top = hash(ix, iy) * (1 - ux) + hash(ix + 1, iy) * ux
  const bottom = hash(ix, iy + 1) * (1 - ux) + hash(ix + 1, iy + 1) * ux
  return top * (1 - uy) + bottom * uy
}

function drawLogs(sheet: Sheet, column: number, row: number, extraLog = false) {
  for (let y = 0; y < FRAME; y += 1) {
    for (let x = 0; x < FRAME; x += 1) {
      const dx = (x + 0.5 - 16) / 12.5
      const dy = (y + 0.5 - 30) / 1.8
      if (dx * dx + dy * dy <= 1) sheet.set(column, row, x, y, COLORS.shadow)
    }
  }
  const logs: [number, number, number, number][] = [
    [6, 24.5, 26, 29],
    [6, 29, 26, 24.5],
  ]
  // A bonfire gets one more log across the front.
  if (extraLog) logs.push([5, 28.2, 27, 28.2])
  const radius = 1.75
  for (const [x1, y1, x2, y2] of logs) {
    const lengthSquared = (x2 - x1) ** 2 + (y2 - y1) ** 2
    for (let y = 20; y < FRAME; y += 1) {
      for (let x = 0; x < FRAME; x += 1) {
        const px = x + 0.5
        const py = y + 0.5
        const t = Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / lengthSquared))
        const cx = x1 + t * (x2 - x1)
        const cy = y1 + t * (y2 - y1)
        const distance = Math.hypot(px - cx, py - cy)
        if (distance > radius) continue
        const offset = py - cy
        let color = COLORS.bark
        if (t <= 0.02 || t >= 0.98) color = distance < radius * 0.6 ? COLORS.endGrain : COLORS.barkLight
        else if (offset < -radius * 0.45) color = COLORS.barkLight
        else if (offset > radius * 0.45) color = COLORS.barkDark
        sheet.set(column, row, x, y, color)
      }
    }
  }
}

interface FlameShape {
  height: number
  width: number
  sway: number
  dim?: boolean
}

function drawFlame(sheet: Sheet, column: number, row: number, phase: number, shape: FlameShape) {
  const theta = phase * Math.PI * 2
  for (let y = 0; y <= BASE_Y + 1; y += 1) {
    for (let x = 0; x < FRAME; x += 1) {
      const t = Math.max(0, (BASE_Y + 0.5 - (y + 0.5)) / shape.height)
      if (t > 1.12) continue
      const roundedBase = t < 0.14 ? 0.72 + 2 * t : 1
      const halfWidth = shape.width * Math.max(0, 1 - t) ** 0.75 * roundedBase
      const center = 16 + shape.sway * t ** 1.4 * Math.sin(theta + t * 2.6)
      const noise =
        0.5 * smoothNoise(x * 0.45 + 1.9 * Math.cos(theta), y * 0.45 - 2.3 * Math.sin(theta)) +
        0.5 * smoothNoise(x * 0.7 - 1.3 * Math.sin(theta), y * 0.7 + 1.6 * Math.cos(theta))
      const edge = Math.abs(x + 0.5 - center) / Math.max(halfWidth, 0.01) + (noise - 0.5) * 0.75 * (0.35 + t)
      if (edge >= 1 || (t > 1 && noise < 0.62)) continue
      const heat = (1 - edge) * (1 - Math.min(1, t) * 0.85)
      let color: Rgba
      if (shape.dim) color = heat > 0.4 ? COLORS.orange : heat > 0.18 ? COLORS.red : COLORS.deepRed
      else if (heat > 0.52) color = COLORS.core
      else if (heat > 0.34) color = COLORS.yellow
      else if (heat > 0.17) color = COLORS.orange
      else color = t > 0.72 ? COLORS.deepRed : COLORS.red
      sheet.set(column, row, x, y, color)
    }
  }
}

function drawSparks(sheet: Sheet, column: number, row: number, frame: number, flameTop: number) {
  const random = seededRandom(91)
  for (let index = 0; index < 7; index += 1) {
    const x0 = 9 + random() * 14
    const offset = random() * 14
    const drift = (random() - 0.5) * 3
    const rise = (frame * 2.4 + offset) % 13
    const x = Math.round(x0 + drift * (rise / 13))
    const y = Math.round(flameTop - 1 - rise)
    if (y < 0) continue
    const color = rise < 6 ? COLORS.core : COLORS.spark
    sheet.set(column, row, x, y, color)
    if (index % 3 === 0 && rise < 8) {
      sheet.set(column, row, x - 1, y, [...COLORS.spark.slice(0, 3), 150] as Rgba)
      sheet.set(column, row, x + 1, y, [...COLORS.spark.slice(0, 3), 150] as Rgba)
    }
  }
}

const SLEEP_Z = [
  [1, 1, 1, 1],
  [0, 0, 1, 0],
  [0, 1, 0, 0],
  [1, 1, 1, 1],
]

function drawEmbers(sheet: Sheet, column: number, row: number, frame: number, sleeping = true) {
  const random = seededRandom(7)
  for (let index = 0; index < 9; index += 1) {
    const x = 8 + Math.floor(random() * 16)
    const y = 25 + Math.floor(random() * 4)
    const on = (index + frame) % 3 !== 0
    sheet.set(column, row, x, y, on ? COLORS.emberHot : COLORS.emberDim)
  }
  if (!sleeping) return
  // A small "z" drifting up and fading.
  const rise = frame * 2
  const alpha = Math.max(60, 230 - frame * 45)
  for (let zy = 0; zy < SLEEP_Z.length; zy += 1) {
    for (let zx = 0; zx < SLEEP_Z[zy].length; zx += 1) {
      if (SLEEP_Z[zy][zx]) sheet.set(column, row, 21 + zx + Math.floor(frame / 2), 12 - rise + zy, [...COLORS.sleepZ.slice(0, 3), alpha] as Rgba)
    }
  }
}

function buildCampfireSheet(): { png: Uint8Array; preview: Uint8Array; sheet: Sheet } {
  const sheet = new Sheet(COLUMNS, 9)
  const rows: { frames: number; bonfire?: boolean; draw: (column: number, row: number, frame: number) => void }[] = [
    { frames: 6, draw: (c, r, f) => drawFlame(sheet, c, r, f / 6, { height: 13, width: 5.2, sway: 1.6 }) },
    { frames: 6, draw: (c, r, f) => drawFlame(sheet, c, r, f / 6, { height: 17, width: 6.4, sway: 2.3 }) },
    {
      frames: 4,
      draw: (c, r, f) => {
        drawFlame(sheet, c, r, f / 4, { height: 4.5, width: 3, sway: 0.5, dim: true })
        drawEmbers(sheet, c, r, f)
      },
    },
    {
      frames: 8,
      draw: (c, r, f) => {
        const height = [16, 19, 22, 23, 22, 21, 19, 16][f]
        drawFlame(sheet, c, r, f / 8, { height, width: 7, sway: 2.4 })
        drawSparks(sheet, c, r, f, BASE_Y - height * 0.85)
      },
    },
    {
      frames: 4,
      draw: (c, r, f) => drawFlame(sheet, c, r, f / 4, { height: [15, 19, 18, 15][f], width: 6.2, sway: 2 }),
    },
    // Growth stages: embers while a streak starts, a bonfire once it reaches a week.
    {
      frames: 6,
      draw: (c, r, f) => {
        drawFlame(sheet, c, r, f / 6, { height: 7, width: 3.4, sway: 0.9 })
        drawEmbers(sheet, c, r, f, false)
      },
    },
    {
      frames: 6,
      draw: (c, r, f) => {
        drawFlame(sheet, c, r, f / 6, { height: 10, width: 4.2, sway: 1.3 })
        drawEmbers(sheet, c, r, f, false)
      },
    },
    {
      frames: 6,
      bonfire: true,
      draw: (c, r, f) => {
        drawFlame(sheet, c, r, f / 6, { height: 19, width: 7.6, sway: 2.2 })
        drawSparks(sheet, c, r, f, BASE_Y - 19 * 0.85)
      },
    },
    {
      frames: 6,
      bonfire: true,
      draw: (c, r, f) => {
        drawFlame(sheet, c, r, f / 6, { height: 22, width: 8.4, sway: 2.8 })
        drawSparks(sheet, c, r, f + 3, BASE_Y - 22 * 0.85)
      },
    },
  ]
  rows.forEach((animation, row) => {
    for (let frame = 0; frame < animation.frames; frame += 1) {
      drawLogs(sheet, frame, row, animation.bonfire)
      animation.draw(frame, row, frame)
    }
  })

  // An enlarged copy on a dark background, for checking the art by eye.
  const scale = 4
  const preview = new Uint8Array(sheet.width * scale * sheet.height * scale * 4)
  for (let y = 0; y < sheet.height * scale; y += 1) {
    for (let x = 0; x < sheet.width * scale; x += 1) {
      const source = (Math.floor(y / scale) * sheet.width + Math.floor(x / scale)) * 4
      const target = (y * sheet.width * scale + x) * 4
      const alpha = sheet.pixels[source + 3] / 255
      const background = [28, 22, 18]
      for (let channel = 0; channel < 3; channel += 1) {
        preview[target + channel] = Math.round(sheet.pixels[source + channel] * alpha + background[channel] * (1 - alpha))
      }
      preview[target + 3] = 255
    }
  }
  return {
    png: encodePng(sheet.width, sheet.height, sheet.pixels),
    preview: encodePng(sheet.width * scale, sheet.height * scale, preview),
    sheet,
  }
}

// One frame on its own, for the Stationer's pictures of a companion.
function frameImage(sheet: Sheet, column: number, row: number): Uint8Array {
  const pixels = new Uint8Array(FRAME * FRAME * 4)
  for (let y = 0; y < FRAME; y += 1) {
    const from = ((row * FRAME + y) * sheet.width + column * FRAME) * 4
    pixels.set(sheet.pixels.subarray(from, from + FRAME * 4), y * FRAME * 4)
  }
  return encodePng(FRAME, FRAME, pixels)
}

// ---------------------------------------------------------------------------------------------
// Paper grain: a faint speckle, darker on light paper and lighter on dark paper. Every pixel is
// independent, so the tile repeats without a visible pattern.

function buildPaperGrain(ink: [number, number, number], strength: number, seed: number): Uint8Array {
  const size = 128
  const random = seededRandom(seed)
  const pixels = new Uint8Array(size * size * 4)
  for (let index = 0; index < size * size; index += 1) {
    const speck = random() ** 4
    const alpha = Math.min(255, (speck * 34 + random() * 5) * strength)
    pixels[index * 4] = ink[0]
    pixels[index * 4 + 1] = ink[1]
    pixels[index * 4 + 2] = ink[2]
    pixels[index * 4 + 3] = Math.round(alpha)
  }
  return encodePng(size, size, pixels)
}

// ---------------------------------------------------------------------------------------------
// Sound helpers. Sounds are high-passed so no level is spent below hearing (and no DC offset makes one
// thump when it starts), then set by loudness with a ceiling so peaks never clip.

// Two cascaded one-pole high-passes, in place.
function highPass(samples: Float32Array, cutoff: number, sampleRate: number) {
  const a = 1 / (1 + (2 * Math.PI * cutoff) / sampleRate)
  for (let pass = 0; pass < 2; pass += 1) {
    let previousInput = samples[0]
    let previousOutput = 0
    for (let index = 0; index < samples.length; index += 1) {
      const input = samples[index]
      previousOutput = a * (previousOutput + input - previousInput)
      previousInput = input
      samples[index] = previousOutput
    }
  }
}

function normalize(samples: Float32Array, rmsTarget: number, peakCeiling: number): Float32Array {
  let sumSquares = 0
  let peak = 0
  for (const sample of samples) {
    sumSquares += sample * sample
    peak = Math.max(peak, Math.abs(sample))
  }
  const rms = Math.sqrt(sumSquares / samples.length) || 1
  const gain = Math.min(rmsTarget / rms, peakCeiling / (peak || 1))
  return samples.map((sample) => sample * gain)
}

// A resonant band-pass (RBJ cookbook), recomputed per sample so the center can move.
function bandPass() {
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  return (input: number, center: number, q: number, sampleRate: number) => {
    const w = (2 * Math.PI * center) / sampleRate
    const alpha = Math.sin(w) / (2 * q)
    const a0 = 1 + alpha
    const output = ((alpha * input) - (alpha * x2) - (-2 * Math.cos(w) * y1) - ((1 - alpha) * y2)) / a0
    x2 = x1
    x1 = input
    y2 = y1
    y1 = output
    return output
  }
}

const SAMPLE_RATE = 22050

function buildFlareSound(): Uint8Array {
  const length = Math.round(SAMPLE_RATE * 1.1)
  const random = seededRandom(5)
  const samples = new Float32Array(length)
  let low = 0
  for (let index = 0; index < length; index += 1) {
    const t = index / SAMPLE_RATE
    // A soft whoosh that swells and fades.
    low = low * 0.9 + (random() * 2 - 1) * 0.1
    const whoosh = low * Math.sin(Math.PI * Math.min(1, t / 0.6)) * 0.9
    // Three small chimes, one after another.
    let chimes = 0
    ;[
      [1318.5, 0.18],
      [1760, 0.32],
      [2093, 0.46],
    ].forEach(([frequency, start]) => {
      if (t >= start) chimes += Math.sin(2 * Math.PI * frequency * (t - start)) * Math.exp(-(t - start) * 6) * 0.22
    })
    samples[index] = whoosh + chimes
  }
  highPass(samples, 80, SAMPLE_RATE)
  return encodeWav(normalize(samples, 0.14, 0.7), SAMPLE_RATE)
}

// Greenhouse's goal: a soft chime climbing through a chord, with a breath of air under it.
function buildBloomSound(): Uint8Array {
  const length = Math.round(SAMPLE_RATE * 1.5)
  const random = seededRandom(15)
  const samples = new Float32Array(length)
  let air = 0
  for (let index = 0; index < length; index += 1) {
    const t = index / SAMPLE_RATE
    air = air * 0.97 + (random() * 2 - 1) * 0.03
    let chimes = air * Math.sin(Math.PI * Math.min(1, t / 1.2)) * 0.5
    ;[
      [1047, 0.05],
      [1319, 0.2],
      [1568, 0.35],
      [2093, 0.5],
    ].forEach(([frequency, start]) => {
      if (t < start) return
      const since = t - start
      // A slow attack and a slight second voice a few cents up, so it shimmers.
      const swell = Math.min(1, since / 0.03) * Math.exp(-since * 3.2)
      chimes += (Math.sin(2 * Math.PI * frequency * since) + 0.4 * Math.sin(2 * Math.PI * frequency * 1.003 * since)) * swell * 0.16
    })
    samples[index] = chimes
  }
  highPass(samples, 120, SAMPLE_RATE)
  return encodeWav(normalize(samples, 0.14, 0.7), SAMPLE_RATE)
}

// Night Train's goal: the carriage bell, rung twice at the station.
function buildCarriageBellSound(): Uint8Array {
  const length = Math.round(SAMPLE_RATE * 1.8)
  const samples = new Float32Array(length)
  for (const strike of [0, 0.3]) {
    for (const [ratio, level, decay] of [
      [1, 0.5, 2.6],
      [2.76, 0.2, 4.5],
      [5.4, 0.09, 7],
      [0.5, 0.14, 3],
    ]) {
      const frequency = 988 * ratio
      for (let index = Math.round(strike * SAMPLE_RATE); index < length; index += 1) {
        const since = index / SAMPLE_RATE - strike
        samples[index] += Math.sin(2 * Math.PI * frequency * since) * level * Math.exp(-since * decay) * Math.min(1, since / 0.002)
      }
    }
  }
  highPass(samples, 120, SAMPLE_RATE)
  return encodeWav(normalize(samples, 0.13, 0.7), SAMPLE_RATE)
}

// Typing sounds: short, dry one-shots built from filtered noise, the way real keys sound, with only a
// brief low thump. Pure tones are kept tiny and short, so keys click instead of beeping.
const TYPING_RATE = 32000

// Clips are matched by loudness (about -22 dB RMS), with a peak ceiling, so a long pencil stroke and a
// short key click play at a similar level and switching sets doesn't jump in volume.
const TYPING_RMS = 10 ** (-22 / 20)

function oneShot(seconds: number, render: (samples: Float32Array, random: () => number) => void, seed: number, peak = 0.85) {
  const samples = new Float32Array(Math.round(TYPING_RATE * seconds))
  render(samples, seededRandom(seed))
  highPass(samples, 60, TYPING_RATE)
  let max = 0
  let sumSquares = 0
  for (const sample of samples) {
    max = Math.max(max, Math.abs(sample))
    sumSquares += sample * sample
  }
  const rms = Math.sqrt(sumSquares / samples.length) || 1
  const gain = Math.min(peak / (max || 1), TYPING_RMS / rms)
  // A short fade-out so no clip ends with a click.
  const fade = Math.round(TYPING_RATE * 0.004)
  return encodeWav(
    samples.map((sample, index) => sample * gain * Math.min(1, (samples.length - index) / fade)),
    TYPING_RATE,
  )
}

function addTransient(samples: Float32Array, random: () => number, start: number, seconds: number, amplitude: number) {
  const length = Math.round(TYPING_RATE * seconds)
  let previous = 0
  for (let index = 0; index < length && start + index < samples.length; index += 1) {
    const white = random() * 2 - 1
    // First difference brightens the noise into a crisp tick.
    samples[start + index] += (white - previous) * amplitude * (1 - index / length)
    previous = white
  }
}

function addTone(samples: Float32Array, start: number, frequency: number, amplitude: number, decay: number) {
  for (let index = start; index < samples.length; index += 1) {
    const t = (index - start) / TYPING_RATE
    samples[index] += Math.sin(2 * Math.PI * frequency * t) * amplitude * Math.exp(-t * decay)
  }
}

// A burst of band-passed noise with an instant attack and an exponential decay: the core of a key sound.
function addClack(samples: Float32Array, random: () => number, start: number, center: number, q: number, amplitude: number, decay: number) {
  const filter = bandPass()
  // Q above 1 narrows the band, so give the filter a little more drive to keep the level.
  const drive = Math.sqrt(q) * 2
  for (let index = start; index < samples.length; index += 1) {
    const t = (index - start) / TYPING_RATE
    const envelope = Math.exp(-t * decay)
    if (envelope < 0.001) break
    samples[index] += filter(random() * 2 - 1, center, q, TYPING_RATE) * amplitude * drive * envelope
  }
}

function addNoiseBand(
  samples: Float32Array,
  random: () => number,
  start: number,
  seconds: number,
  center: (progress: number) => number,
  amplitude: (progress: number) => number,
) {
  const filter = bandPass()
  const length = Math.round(TYPING_RATE * seconds)
  for (let index = 0; index < length && start + index < samples.length; index += 1) {
    const progress = index / length
    samples[start + index] += filter(random() * 2 - 1, center(progress), 1.4, TYPING_RATE) * amplitude(progress)
  }
}

const at = (seconds: number) => Math.round(TYPING_RATE * seconds)

function typewriterSounds() {
  const key = (variant: number) =>
    oneShot(0.1, (samples, random) => {
      // The typebar strikes, the slug clacks on the platen, the frame thumps, and a tiny ring follows.
      addTransient(samples, random, 0, 0.0015, 1)
      addClack(samples, random, 0, 2600 + variant * 150, 1.2, 0.9, 140)
      addClack(samples, random, 0, 1100 + variant * 60, 1, 0.5, 120)
      addTone(samples, 0, 210 + variant * 8, 0.22, 90)
      addTone(samples, 0, 3300 + variant * 120, 0.05, 160)
      addClack(samples, random, at(0.007), 1800, 1.4, 0.3, 200)
    }, 700 + variant)
  return {
    keys: [0, 1, 2, 3, 4].map(key),
    space: oneShot(0.14, (samples, random) => {
      addTransient(samples, random, 0, 0.002, 0.8)
      addClack(samples, random, 0, 900, 0.9, 0.8, 70)
      addClack(samples, random, 0, 2200, 1.2, 0.3, 150)
      addTone(samples, 0, 130, 0.35, 55)
    }, 720),
    backspace: oneShot(0.09, (samples, random) => {
      addTransient(samples, random, 0, 0.0015, 0.8)
      addClack(samples, random, 0, 3000, 1.2, 0.9, 170)
      addClack(samples, random, 0, 1300, 1, 0.4, 140)
      addTone(samples, 0, 260, 0.15, 100)
    }, 730),
    // Carriage return: a ratchet of small clicks, the carriage stopping, then the bell.
    enter: oneShot(1.3, (samples, random) => {
      for (let click = 0; click < 7; click += 1) {
        const start = at(click * 0.028)
        addTransient(samples, random, start, 0.001, 0.4)
        addClack(samples, random, start, 3200, 2, 0.5, 300)
      }
      addClack(samples, random, at(0.2), 700, 0.9, 0.5, 60)
      const bell = at(0.22)
      addTone(samples, bell, 2093, 0.5, 3)
      addTone(samples, bell, 5230, 0.18, 5)
    }, 740),
  }
}

function mechanicalSounds() {
  const key = (variant: number) =>
    oneShot(0.07, (samples, random) => {
      // A clicky switch: the sharp click of the switch, then the keycap bottoming out.
      addTransient(samples, random, 0, 0.0008, 1)
      addClack(samples, random, 0, 5200 + variant * 200, 2.5, 0.9, 380)
      const bottom = at(0.007)
      addClack(samples, random, bottom, 1400 + variant * 80, 1.1, 0.7, 150)
      addTone(samples, bottom, 180 + variant * 6, 0.15, 110)
      addClack(samples, random, at(0.04), 4200, 2, 0.2, 400)
    }, 800 + variant)
  const thock = (center: number, frequency: number, seed: number) =>
    oneShot(0.12, (samples, random) => {
      addTransient(samples, random, 0, 0.001, 0.7)
      addClack(samples, random, 0, center, 0.9, 0.9, 70)
      addTone(samples, 0, frequency, 0.35, 60)
      // Stabilizer rattle.
      addClack(samples, random, at(0.012), 2600, 2, 0.2, 400)
      addClack(samples, random, at(0.02), 2600, 2, 0.12, 400)
    }, seed)
  return {
    keys: [0, 1, 2, 3].map(key),
    space: thock(750, 115, 820),
    enter: thock(950, 140, 830),
    backspace: key(5),
  }
}

function pencilSounds() {
  const stroke = (variant: number) =>
    oneShot(0.05 + variant * 0.012, (samples, random) => {
      const seconds = samples.length / TYPING_RATE
      addNoiseBand(
        samples,
        random,
        0,
        seconds,
        (progress) => 4200 - progress * 900 + variant * 150,
        (progress) => Math.min(1, progress * 12) * (1 - progress) * (0.6 + 0.4 * Math.abs(Math.sin(progress * 37 + variant))),
      )
    }, 900 + variant)
  return {
    keys: [0, 1, 2, 3, 4].map(stroke),
    space: oneShot(0.05, (samples, random) => {
      addNoiseBand(samples, random, 0, 0.012, () => 900, (progress) => 1 - progress)
    }, 920),
    enter: oneShot(0.24, (samples, random) => {
      addNoiseBand(samples, random, 0, 0.24, (progress) => 4600 - progress * 2600, (progress) => Math.min(1, progress * 10) * (1 - progress))
    }, 930),
    backspace: oneShot(0.16, (samples, random) => {
      addNoiseBand(
        samples,
        random,
        0,
        0.16,
        () => 1500,
        (progress) => Math.min(1, progress * 8) * (1 - progress) * (0.5 + 0.5 * Math.abs(Math.sin(progress * 24))),
      )
    }, 940),
  }
}

// Kindling (Hearth): keys snap like dry twigs, with a small wooden knock under each.
function kindlingSounds() {
  const key = (variant: number) =>
    oneShot(0.09, (samples, random) => {
      addTransient(samples, random, 0, 0.0012, 1)
      addClack(samples, random, 0, 2400 + variant * 260, 1.6, 0.8, 190)
      addTone(samples, 0, 420 + variant * 35, 0.28, 120)
      // A second tiny pop, like the twig catching.
      addClack(samples, random, at(0.012 + variant * 0.003), 3600, 2.2, 0.35, 320)
    }, 1000 + variant)
  return {
    keys: [0, 1, 2, 3, 4].map(key),
    // A log knocked against the hearth.
    space: oneShot(0.16, (samples, random) => {
      addTransient(samples, random, 0, 0.002, 0.7)
      addClack(samples, random, 0, 800, 0.9, 0.7, 60)
      addTone(samples, 0, 165, 0.42, 45)
      addTone(samples, 0, 330, 0.12, 70)
    }, 1020),
    // A brush through the ash.
    backspace: oneShot(0.1, (samples, random) => {
      addNoiseBand(samples, random, 0, 0.09, (progress) => 1800 - progress * 600, (progress) => Math.min(1, progress * 10) * (1 - progress) * 0.7)
      addClack(samples, random, 0, 3000, 1.6, 0.25, 260)
    }, 1030),
    // The fire settling: a run of crackles over a low thump and a breath of flame.
    enter: oneShot(0.6, (samples, random) => {
      addTone(samples, 0, 120, 0.35, 18)
      addClack(samples, random, 0, 700, 0.9, 0.5, 40)
      for (let pop = 0; pop < 5; pop += 1) {
        const start = at(0.04 + pop * 0.045 + random() * 0.02)
        addTransient(samples, random, start, 0.001, 0.6)
        addClack(samples, random, start, 2200 + random() * 2200, 2, 0.45, 280)
      }
      addNoiseBand(samples, random, at(0.05), 0.5, (progress) => 500 + progress * 500, (progress) => Math.sin(Math.PI * progress) * 0.35)
    }, 1040),
  }
}

// A drop of water falling into water: a short tone that rises as it rings out.
function addPlink(samples: Float32Array, start: number, base: number, amplitude: number, seconds: number, rise = 0.55) {
  const length = Math.round(TYPING_RATE * seconds)
  const attack = TYPING_RATE * 0.0015
  let phase = 0
  for (let index = 0; index < length && start + index < samples.length; index += 1) {
    const progress = index / length
    phase += (2 * Math.PI * base * (1 + rise * (1 - Math.exp(-progress * 6)))) / TYPING_RATE
    samples[start + index] += Math.sin(phase) * amplitude * Math.exp(-progress * 5) * Math.min(1, index / attack)
  }
}

// Droplets (Greenhouse): every key a drop of water. The notes come from one pentatonic scale, so a run of
// typing never sounds sour.
function dropletSounds() {
  const notes = [784, 880, 1047, 1175, 1319]
  const key = (variant: number) =>
    oneShot(0.12, (samples, random) => {
      addTransient(samples, random, 0, 0.0008, 0.25)
      addPlink(samples, at(0.002), notes[variant], 0.8, 0.08)
    }, 1100 + variant)
  return {
    keys: [0, 1, 2, 3, 4].map(key),
    // A rounder, lower drop.
    space: oneShot(0.16, (samples, random) => {
      addTransient(samples, random, 0, 0.001, 0.2)
      addPlink(samples, at(0.002), 523, 0.9, 0.12, 0.4)
    }, 1120),
    // A drop drawn back up: the pitch falls instead.
    backspace: oneShot(0.1, (samples, random) => {
      addTransient(samples, random, 0, 0.0008, 0.2)
      addPlink(samples, at(0.002), 1400, 0.7, 0.07, -0.35)
    }, 1130),
    // Three drops in a row and a little splash.
    enter: oneShot(0.5, (samples, random) => {
      addNoiseBand(samples, random, 0, 0.05, () => 3200, (progress) => (1 - progress) * 0.5)
      addPlink(samples, at(0.004), 784, 0.7, 0.12)
      addPlink(samples, at(0.09), 1047, 0.6, 0.12)
      addPlink(samples, at(0.18), 1319, 0.55, 0.16)
    }, 1140),
  }
}

// Ticket punch (Night Train): keys click like a conductor's punch going through card. The space bar is
// a wheel passing over a rail joint, and Return rings the carriage bell.
function ticketPunchSounds() {
  const key = (variant: number) =>
    oneShot(0.08, (samples, random) => {
      addTransient(samples, random, 0, 0.0007, 1)
      addClack(samples, random, 0, 4300 + variant * 180, 3, 0.8, 360)
      addTone(samples, 0, 2900 + variant * 110, 0.09, 55)
      addTone(samples, 0, 150 + variant * 5, 0.18, 120)
      // The die springing back.
      addClack(samples, random, at(0.018), 1600, 1.4, 0.3, 220)
    }, 1200 + variant)
  return {
    keys: [0, 1, 2, 3, 4].map(key),
    // Da-dum.
    space: oneShot(0.2, (samples, random) => {
      for (const [offset, level] of [
        [0, 1],
        [0.085, 0.75],
      ]) {
        const start = at(offset)
        addTransient(samples, random, start, 0.0015, 0.5 * level)
        addClack(samples, random, start, 750, 1.2, 0.7 * level, 70)
        addTone(samples, start, 70, 0.4 * level, 30)
      }
    }, 1220),
    backspace: oneShot(0.07, (samples, random) => {
      addTransient(samples, random, 0, 0.0007, 0.7)
      addClack(samples, random, 0, 3600, 2.4, 0.7, 380)
      addTone(samples, 0, 2400, 0.06, 70)
    }, 1230),
    // Two strikes of a small bell. A bell's overtones aren't quite in tune with each other, so neither are these.
    enter: oneShot(1.1, (samples, random) => {
      for (const strike of [0, 0.22]) {
        const start = at(strike)
        addTransient(samples, random, start, 0.001, 0.3)
        for (const [ratio, level, decay] of [
          [1, 0.5, 3.5],
          [2.76, 0.22, 6],
          [5.4, 0.1, 9],
          [0.5, 0.12, 4],
        ]) {
          addTone(samples, start, 1318 * ratio, level, decay)
        }
      }
    }, 1240),
  }
}

// Dry leaves (Maple Hollow): keys crunch like a step on dry leaves, the space bar is an acorn landing on
// the porch, and Return is a kick through a pile of leaves.
function dryLeafSounds() {
  const crunch = (samples: Float32Array, random: () => number, start: number, grains: number, spread: number, level: number) => {
    for (let grain = 0; grain < grains; grain += 1) {
      const begin = start + Math.round(random() * spread * TYPING_RATE)
      addTransient(samples, random, begin, 0.0006 + random() * 0.0008, level * (0.5 + random() * 0.5))
      addClack(samples, random, begin, 2600 + random() * 3200, 2.4, level * 0.45 * (0.5 + random() * 0.5), 420)
    }
  }
  const key = (variant: number) =>
    oneShot(0.07, (samples, random) => {
      crunch(samples, random, 0, 4 + (variant % 3), 0.022, 0.9)
      addTone(samples, 0, 170 + variant * 8, 0.08, 140)
    }, 1300 + variant)
  return {
    keys: [0, 1, 2, 3, 4].map(key),
    space: oneShot(0.12, (samples, random) => {
      addTransient(samples, random, 0, 0.001, 0.6)
      addTone(samples, 0, 980, 0.3, 70)
      addTone(samples, 0, 2650, 0.08, 120)
      addClack(samples, random, 0, 1400, 1.2, 0.4, 160)
    }, 1320),
    backspace: oneShot(0.09, (samples, random) => {
      addNoiseBand(samples, random, 0, 0.08, (progress) => 3800 - progress * 1200, (progress) => Math.min(1, progress * 10) * (1 - progress) * 0.6)
      crunch(samples, random, 0, 2, 0.015, 0.4)
    }, 1330),
    enter: oneShot(0.5, (samples, random) => {
      addNoiseBand(samples, random, 0, 0.42, (progress) => 2200 + progress * 2600, (progress) => Math.sin(Math.PI * progress) * 0.5)
      crunch(samples, random, at(0.02), 14, 0.32, 0.7)
    }, 1340),
  }
}

// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// Seedling sprite sheet (Greenhouse): a plant in a clay pot that sprouts, leafs out and flowers as a
// streak grows. 32×32 frames, one animation per row, like the campfire.

const GREEN = {
  potRim: hex("#c97a4a"),
  pot: hex("#b5653a"),
  potShade: hex("#8f4a28"),
  soil: hex("#4a3022"),
  stem: hex("#4f7a3a"),
  leaf: hex("#6f9a52"),
  leafLight: hex("#93bd6c"),
  leafDark: hex("#466b33"),
  petal: hex("#f2a6b8"),
  petalLight: hex("#fbd0da"),
  heart: hex("#f2c14e"),
  sparkle: hex("#fff6c9"),
}

const SOIL_Y = 20

function drawPot(sheet: Sheet, column: number, row: number) {
  for (let y = 0; y < FRAME; y += 1) {
    for (let x = 0; x < FRAME; x += 1) {
      const dx = (x + 0.5 - 16) / 10
      const dy = (y + 0.5 - 30.6) / 1.4
      if (dx * dx + dy * dy <= 1) sheet.set(column, row, x, y, COLORS.shadow)
    }
  }
  for (let y = SOIL_Y; y <= 29; y += 1) {
    const half = y === SOIL_Y ? 5.6 : y <= 22 ? 7 : 6.2 - 1.4 * ((y - 23) / 6)
    for (let x = 0; x < FRAME; x += 1) {
      const dx = x + 0.5 - 16
      if (Math.abs(dx) > half) continue
      let color = GREEN.pot
      if (y === SOIL_Y) color = GREEN.soil
      else if (y === 21) color = GREEN.potRim
      else if (y === 29 || dx > half - 1.6) color = GREEN.potShade
      sheet.set(column, row, x, y, color)
    }
  }
}

// A pointed leaf from (x0, y0) along (dx, dy), lighter on the side facing up.
function drawLeaf(sheet: Sheet, column: number, row: number, x0: number, y0: number, dx: number, dy: number, length: number, width: number) {
  const reach = Math.ceil(length + width + 1)
  for (let y = Math.floor(y0 - reach); y <= y0 + reach; y += 1) {
    for (let x = Math.floor(x0 - reach); x <= x0 + reach; x += 1) {
      const px = x + 0.5 - x0
      const py = y + 0.5 - y0
      const along = px * dx + py * dy
      const across = -px * dy + py * dx
      if (along < 0 || along > length) continue
      const half = width * Math.sin((Math.PI * along) / length) ** 0.8
      if (Math.abs(across) > half) continue
      const color = Math.abs(across) < 0.45 && along > 1 ? GREEN.leafDark : across * Math.sign(dx || 1) < 0 ? GREEN.leafLight : GREEN.leaf
      sheet.set(column, row, x, y, color)
    }
  }
}

function drawFlower(sheet: Sheet, column: number, row: number, cx: number, cy: number, radius: number, turn: number) {
  if (radius <= 0) return
  const fill = (fx: number, fy: number, size: number, color: Rgba) => {
    for (let y = Math.floor(fy - size - 1); y <= fy + size + 1; y += 1) {
      for (let x = Math.floor(fx - size - 1); x <= fx + size + 1; x += 1) {
        if (Math.hypot(x + 0.5 - fx, y + 0.5 - fy) <= size) sheet.set(column, row, x, y, color)
      }
    }
  }
  for (let petal = 0; petal < 5; petal += 1) {
    const angle = turn + (petal * 2 * Math.PI) / 5
    const px = cx + Math.cos(angle) * radius * 0.85
    const py = cy + Math.sin(angle) * radius * 0.85
    fill(px, py, radius * 0.62, GREEN.petal)
    fill(px - 0.3, py - 0.3, radius * 0.3, GREEN.petalLight)
  }
  fill(cx, cy, Math.max(0.9, radius * 0.42), GREEN.heart)
}

interface PlantShape {
  height: number
  leaves: { at: number; length: number; width: number; angle: number }[]
  sway: number
  flutter?: number
  droop?: number
  lift?: number
  flower?: number
}

function drawPlant(sheet: Sheet, column: number, row: number, phase: number, shape: PlantShape) {
  const theta = phase * Math.PI * 2
  const top = SOIL_Y - shape.height
  const xAt = (y: number) => {
    const t = Math.max(0, (SOIL_Y - y) / shape.height)
    return 16 + shape.sway * t ** 1.3 * Math.sin(theta + t * 1.5)
  }
  for (let y = SOIL_Y; y >= Math.round(top); y -= 1) {
    const x = Math.floor(xAt(y))
    sheet.set(column, row, x, y, GREEN.stem)
    if (shape.height >= 11 && y > top + 2) sheet.set(column, row, x - 1, y, GREEN.leafDark)
  }
  shape.leaves.forEach((leaf, index) => {
    for (const side of [-1, 1]) {
      const y0 = SOIL_Y - leaf.at
      const flutter = Math.sin(theta * 2 + side + index) * (shape.flutter ?? 0)
      const angle = ((leaf.angle - (shape.droop ?? 0) + (shape.lift ?? 0) + flutter) * Math.PI) / 180
      drawLeaf(sheet, column, row, xAt(y0) + (side > 0 ? 0.5 : -0.5), y0 + 0.5, side * Math.cos(angle), -Math.sin(angle), leaf.length, leaf.width)
    }
  })
  if (shape.flower) drawFlower(sheet, column, row, xAt(top) + 0.5, top - 0.5, shape.flower, theta * 0.25)
}

function drawSparkles(sheet: Sheet, column: number, row: number, frame: number) {
  const random = seededRandom(57)
  for (let index = 0; index < 6; index += 1) {
    const x = 5 + Math.round(random() * 22)
    const y = 3 + Math.round(random() * 14)
    const on = (frame + index) % 3 !== 0
    if (!on) continue
    sheet.set(column, row, x, y, GREEN.sparkle)
    if ((frame + index) % 2 === 0) {
      for (const [ox, oy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) sheet.set(column, row, x + ox, y + oy, [...GREEN.sparkle.slice(0, 3), 150] as Rgba)
    }
  }
}

function drawSleepZ(sheet: Sheet, column: number, row: number, frame: number, x0: number, y0: number) {
  const rise = frame * 2
  const alpha = Math.max(60, 230 - frame * 45)
  for (let zy = 0; zy < SLEEP_Z.length; zy += 1) {
    for (let zx = 0; zx < SLEEP_Z[zy].length; zx += 1) {
      if (SLEEP_Z[zy][zx]) sheet.set(column, row, x0 + zx + Math.floor(frame / 2), y0 - rise + zy, [...COLORS.sleepZ.slice(0, 3), alpha] as Rgba)
    }
  }
}

const SEEDLING: PlantShape = {
  height: 10,
  leaves: [
    { at: 5, length: 6.5, width: 2.2, angle: 20 },
    { at: 9, length: 4.2, width: 1.6, angle: 38 },
  ],
  sway: 0.8,
  flutter: 4,
}
const SPROUT: PlantShape = { height: 4, leaves: [{ at: 4, length: 3.4, width: 1.4, angle: 40 }], sway: 0.4, flutter: 4 }
const BLOOM: PlantShape = {
  height: 13,
  leaves: [
    { at: 4, length: 6.5, width: 2.3, angle: 15 },
    { at: 8, length: 5.5, width: 2, angle: 26 },
    { at: 11.5, length: 3.5, width: 1.4, angle: 42 },
  ],
  sway: 0.8,
  flutter: 4,
  flower: 2.6,
}

function buildSeedlingSheet(): { png: Uint8Array; sheet: Sheet } {
  const sheet = new Sheet(COLUMNS, 9)
  const rows: { frames: number; draw: (column: number, row: number, frame: number) => void }[] = [
    { frames: 6, draw: (c, r, f) => drawPlant(sheet, c, r, f / 6, SEEDLING) },
    { frames: 6, draw: (c, r, f) => drawPlant(sheet, c, r, f / 6, { ...SEEDLING, sway: 1.6, flutter: 10 }) },
    {
      frames: 4,
      draw: (c, r, f) => {
        drawPlant(sheet, c, r, f / 4, { ...SEEDLING, sway: 0.2, flutter: 1, droop: 42 })
        drawSleepZ(sheet, c, r, f, 21, 8)
      },
    },
    {
      frames: 8,
      draw: (c, r, f) => {
        const flower = [1.2, 2, 2.6, 2.9, 2.9, 2.7, 2.2, 1.4][f]
        drawPlant(sheet, c, r, f / 8, { ...SEEDLING, height: 11, lift: 10, sway: 1.2, flower })
        drawSparkles(sheet, c, r, f)
      },
    },
    { frames: 4, draw: (c, r, f) => drawPlant(sheet, c, r, f / 4, { ...SEEDLING, height: 10 + [0, 1, 1, 0][f], lift: [0, 12, 16, 6][f] }) },
    { frames: 6, draw: (c, r, f) => drawPlant(sheet, c, r, f / 6, SPROUT) },
    { frames: 6, draw: (c, r, f) => drawPlant(sheet, c, r, f / 6, { ...SPROUT, sway: 0.8, flutter: 9 }) },
    { frames: 6, draw: (c, r, f) => drawPlant(sheet, c, r, f / 6, BLOOM) },
    { frames: 6, draw: (c, r, f) => drawPlant(sheet, c, r, f / 6, { ...BLOOM, sway: 1.5, flutter: 9 }) },
  ]
  rows.forEach((animation, row) => {
    for (let frame = 0; frame < animation.frames; frame += 1) {
      drawPot(sheet, frame, row)
      animation.draw(frame, row, frame)
    }
  })
  return { png: encodePng(sheet.width, sheet.height, sheet.pixels), sheet }
}

// ---------------------------------------------------------------------------------------------
// Lantern sprite sheet (Night Train): a carriage lantern whose flame brightens while you write.

interface LanternMetal {
  metal: Rgba
  metalLight: Rgba
  metalDark: Rgba
}

const LANTERN = {
  metal: hex("#3b3a3f"),
  metalLight: hex("#6d6a75"),
  metalDark: hex("#232227"),
  glow: [255, 208, 74] as const,
  glass: [242, 193, 78] as const,
}

// The signal lamp a week's streak earns: polished brass instead of iron.
const BRASS: LanternMetal = { metal: hex("#94702c"), metalLight: hex("#dcb45a"), metalDark: hex("#5e4416") }

function drawSmallFlame(sheet: Sheet, column: number, row: number, phase: number, height: number, width: number, dim: boolean) {
  const theta = phase * Math.PI * 2
  const baseY = 21
  for (let y = Math.floor(baseY - height - 1); y <= baseY; y += 1) {
    for (let x = 11; x <= 21; x += 1) {
      const t = (baseY + 0.5 - (y + 0.5)) / height
      if (t < 0 || t > 1) continue
      const rounded = t < 0.2 ? 0.6 + 2 * t : 1
      const half = width * (1 - t) ** 0.7 * rounded
      const center = 16 + 0.7 * t * Math.sin(theta + t * 3)
      const edge = Math.abs(x + 0.5 - center) / Math.max(half, 0.01)
      if (edge >= 1) continue
      const heat = (1 - edge) * (1 - t * 0.8)
      let color: Rgba
      if (dim) color = heat > 0.35 ? COLORS.orange : COLORS.red
      else if (heat > 0.5) color = COLORS.core
      else if (heat > 0.3) color = COLORS.yellow
      else color = COLORS.orange
      sheet.set(column, row, x, y, color)
    }
  }
}

function drawLantern(
  sheet: Sheet,
  column: number,
  row: number,
  phase: number,
  brightness: number,
  flame: number,
  dim = false,
  metal: LanternMetal = LANTERN,
) {
  // A soft glow around the glass.
  const radius = 6 + 8 * brightness
  for (let y = 0; y < FRAME; y += 1) {
    for (let x = 0; x < FRAME; x += 1) {
      const distance = Math.hypot(x + 0.5 - 16, y + 0.5 - 16.5)
      if (distance >= radius) continue
      const alpha = Math.round((1 - distance / radius) ** 2 * 110 * brightness)
      if (alpha > 2) sheet.set(column, row, x, y, [...LANTERN.glow, alpha] as Rgba)
    }
  }
  // Shadow under the base.
  for (let x = 9; x <= 22; x += 1) sheet.set(column, row, x, 29, COLORS.shadow)
  // Handle: a ring above the cap.
  for (let y = 1; y <= 7; y += 1) {
    for (let x = 11; x <= 21; x += 1) {
      const distance = Math.hypot(x + 0.5 - 16, y + 0.5 - 6)
      if (y <= 6 && Math.abs(distance - 3.6) < 0.6) sheet.set(column, row, x, y, metal.metal)
    }
  }
  // Cap.
  for (let y = 7; y <= 9; y += 1) {
    const half = y === 7 ? 3 : y === 8 ? 5 : 6.5
    for (let x = 0; x < FRAME; x += 1) {
      const dx = x + 0.5 - 16
      if (Math.abs(dx) <= half) sheet.set(column, row, x, y, y === 7 ? metal.metalLight : dx > half - 1.5 ? metal.metalDark : metal.metal)
    }
  }
  // Glass, tinted by the flame.
  for (let y = 10; y <= 22; y += 1) {
    for (let x = 11; x <= 21; x += 1) {
      sheet.set(column, row, x, y, [...LANTERN.glass, Math.round(40 + 120 * brightness)] as Rgba)
    }
  }
  drawSmallFlame(sheet, column, row, phase, flame, flame > 5 ? 2.6 : 2, dim)
  // Frame posts and a crossbar.
  for (let y = 10; y <= 22; y += 1) {
    sheet.set(column, row, 10, y, metal.metal)
    sheet.set(column, row, 22, y, metal.metalDark)
  }
  for (let x = 10; x <= 22; x += 1) sheet.set(column, row, x, 10, metal.metal)
  // Base and feet.
  for (let y = 23; y <= 25; y += 1) {
    const half = y === 23 ? 7 : 6
    for (let x = 0; x < FRAME; x += 1) {
      const dx = x + 0.5 - 16
      if (Math.abs(dx) <= half) sheet.set(column, row, x, y, y === 23 ? metal.metalLight : dx > half - 1.5 ? metal.metalDark : metal.metal)
    }
  }
  for (const x of [11, 12, 19, 20]) {
    sheet.set(column, row, x, 26, metal.metalDark)
    sheet.set(column, row, x, 27, metal.metalDark)
  }
}

function buildLanternSheet(): { png: Uint8Array; sheet: Sheet } {
  const sheet = new Sheet(COLUMNS, 9)
  const wave = (frame: number, frames: number) => Math.sin((frame / frames) * Math.PI * 2)
  const rows: { frames: number; draw: (column: number, row: number, frame: number) => void }[] = [
    { frames: 6, draw: (c, r, f) => drawLantern(sheet, c, r, f / 6, 0.55 + 0.08 * wave(f, 6), 4.2 + 0.7 * wave(f, 6)) },
    { frames: 6, draw: (c, r, f) => drawLantern(sheet, c, r, f / 6, 0.9 + 0.08 * wave(f, 6), 6.2 + 0.9 * wave(f, 6)) },
    {
      frames: 4,
      draw: (c, r, f) => {
        drawLantern(sheet, c, r, f / 4, 0.12, 1.8, true)
        drawSleepZ(sheet, c, r, f, 23, 6)
      },
    },
    {
      frames: 8,
      draw: (c, r, f) => {
        drawLantern(sheet, c, r, f / 8, [0.9, 1, 1, 1, 1, 0.95, 0.9, 0.8][f], [6, 8, 9, 9, 8.5, 7.5, 6.5, 5.5][f])
        drawSparks(sheet, c, r, f, 7)
      },
    },
    { frames: 4, draw: (c, r, f) => drawLantern(sheet, c, r, f / 4, [0.7, 0.95, 1, 0.8][f], [5, 7, 7.5, 6][f]) },
    // Growth stages: a bare wick while a streak starts, a brass signal lamp once it reaches a week.
    { frames: 6, draw: (c, r, f) => drawLantern(sheet, c, r, f / 6, 0.28 + 0.05 * wave(f, 6), 2.4 + 0.4 * wave(f, 6)) },
    { frames: 6, draw: (c, r, f) => drawLantern(sheet, c, r, f / 6, 0.5 + 0.06 * wave(f, 6), 3.4 + 0.6 * wave(f, 6)) },
    { frames: 6, draw: (c, r, f) => drawLantern(sheet, c, r, f / 6, 0.82 + 0.08 * wave(f, 6), 5.6 + 0.8 * wave(f, 6), false, BRASS) },
    {
      frames: 6,
      draw: (c, r, f) => {
        drawLantern(sheet, c, r, f / 6, 1, 7.4 + 0.9 * wave(f, 6), false, BRASS)
        drawSparks(sheet, c, r, f, 7)
      },
    },
  ]
  rows.forEach((animation, row) => {
    for (let frame = 0; frame < animation.frames; frame += 1) animation.draw(frame, row, frame)
  })
  return { png: encodePng(sheet.width, sheet.height, sheet.pixels), sheet }
}

// ---------------------------------------------------------------------------------------------
// Black cat sprite sheet (Maple Hollow). Each frame is drawn into a mask first, so the cat can have a
// soft outline and light along its top edges: a black cat has to show on dark desks as well as light ones.

const CAT = {
  body: hex("#1e1b25"),
  rim: hex("#4a4360"),
  outline: hex("#7a6e8c", 150),
  eye: hex("#f2b53a"),
  glint: hex("#fff1c2"),
  pupil: hex("#20160a"),
  nose: hex("#b0607a"),
  pumpkin: hex("#d9772b"),
  pumpkinDark: hex("#a9521b"),
  pumpkinLight: hex("#f3a85e"),
  stem: hex("#5e4a22"),
  leaves: [hex("#c4401f"), hex("#e8a93a"), hex("#e07a2e")],
}

type Point = [number, number]

const insideTriangle = (point: Point, a: Point, b: Point, c: Point) => {
  const side = (p1: Point, p2: Point, p3: Point) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
  const d1 = side(point, a, b)
  const d2 = side(point, b, c)
  const d3 = side(point, c, a)
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}

const quadratic = (a: Point, control: Point, b: Point, steps = 16): Point[] =>
  Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps
    return [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * control[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * control[1] + t * t * b[1]]
  })

// The pixels that are cat, in one frame.
class CatMask {
  readonly cells = new Uint8Array(FRAME * FRAME)

  fill(test: (x: number, y: number) => boolean) {
    for (let y = 0; y < FRAME; y += 1) {
      for (let x = 0; x < FRAME; x += 1) if (test(x + 0.5, y + 0.5)) this.cells[y * FRAME + x] = 1
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number) {
    this.fill((x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1)
  }

  triangle(a: Point, b: Point, c: Point) {
    this.fill((x, y) => insideTriangle([x, y], a, b, c))
  }

  // A thick line through the given points.
  stroke(points: Point[], radius: number) {
    this.fill((x, y) => points.some(([px, py]) => (x - px) ** 2 + (y - py) ** 2 <= radius * radius))
  }

  has(x: number, y: number) {
    return x >= 0 && y >= 0 && x < FRAME && y < FRAME && this.cells[y * FRAME + x] === 1
  }

  // Black fur, lit along its top and left edges, inside a soft outline.
  paint(sheet: Sheet, column: number, row: number) {
    for (let y = 0; y < FRAME; y += 1) {
      for (let x = 0; x < FRAME; x += 1) {
        if (this.has(x, y)) sheet.set(column, row, x, y, !this.has(x - 1, y) || !this.has(x, y - 1) ? CAT.rim : CAT.body)
        else if (this.has(x - 1, y) || this.has(x + 1, y) || this.has(x, y - 1) || this.has(x, y + 1)) sheet.set(column, row, x, y, CAT.outline)
      }
    }
  }
}

function drawGroundShadow(sheet: Sheet, column: number, row: number, cx: number, y: number, rx: number) {
  for (let py = 0; py < FRAME; py += 1) {
    for (let px = 0; px < FRAME; px += 1) {
      if (((px + 0.5 - cx) / rx) ** 2 + ((py + 0.5 - y) / 1.4) ** 2 <= 1) sheet.set(column, row, px, py, COLORS.shadow)
    }
  }
}

interface CatPose {
  // The middle of the cat, where its paws rest, and its size (1 is grown).
  x: number
  feet: number
  scale: number
  lift?: number
  // How far the tail's tip has swung, from -1 to 1.
  tail: number
  tailUp?: boolean
  // 0 relaxed, 1 pricked up.
  ears?: number
  eyes: "open" | "wide" | "closed"
  // A front paw raised, batting at something.
  paw?: -1 | 1
}

function drawSittingCat(sheet: Sheet, column: number, row: number, pose: CatPose) {
  const s = pose.scale
  const lift = pose.lift ?? 0
  const feet = pose.feet - lift
  const cx = pose.x
  drawGroundShadow(sheet, column, row, cx + s, pose.feet + 0.6, 7.5 * s - lift * 0.5)
  const mask = new CatMask()
  // A pear of a body, narrower at the shoulders.
  const bodyCy = feet - 6 * s
  mask.fill((x, y) => y <= feet + 0.2 && ((x - cx) / (6 * s * (y < bodyCy ? 0.82 : 1))) ** 2 + ((y - bodyCy) / (6.4 * s)) ** 2 <= 1)
  const hx = cx + 0.4 * s
  const hy = feet - 13.6 * s
  mask.ellipse(hx, hy, 5.3 * s, 4.8 * s)
  const prick = (pose.ears ?? 0) * 1.1 * s
  for (const side of [-1, 1]) {
    mask.triangle([hx + side * 1.3 * s, hy - 3.2 * s], [hx + side * 5.1 * s, hy - 1.4 * s], [hx + side * 3.9 * s, hy - 7.2 * s - prick])
  }
  for (const side of [-1, 1]) {
    if (pose.paw === side) mask.ellipse(cx + side * 5.2 * s, feet - 5.2 * s, 1.6 * s, 1.3 * s)
    else mask.ellipse(cx + side * 2.3 * s, feet - 0.9 * s, 1.7 * s, 1.2 * s)
  }
  const sway = pose.tail * 2.4 * s
  if (pose.tailUp) {
    const top: Point = [cx + 8 * s + sway * 0.4, feet - 13 * s]
    mask.stroke(
      [...quadratic([cx + 4.5 * s, feet - 2.5 * s], [cx + 9.5 * s, feet - 6 * s], top), ...quadratic(top, [top[0] + 0.6 * s, feet - 16.5 * s], [top[0] - 1.6 * s, feet - 15.4 * s])],
      1.25 * s,
    )
  } else {
    mask.stroke(quadratic([cx + 4.5 * s, feet - 1.2 * s], [cx + 11.5 * s, feet - 0.5 * s], [cx + 10 * s + sway, feet - 8.5 * s]), 1.25 * s)
  }
  mask.paint(sheet, column, row)

  // Eyes that catch the light, and a small nose.
  for (const side of [-1, 1]) {
    const ex = Math.round(hx + side * 2.3 * s - 1)
    const ey = Math.round(hy - 0.4 * s)
    if (pose.eyes === "closed") {
      sheet.set(column, row, ex, ey + 1, CAT.rim)
      sheet.set(column, row, ex + 1, ey + 1, CAT.rim)
      continue
    }
    for (let dy = 0; dy < 2; dy += 1) for (let dx = 0; dx < 2; dx += 1) sheet.set(column, row, ex + dx, ey + dy, CAT.eye)
    sheet.set(column, row, side < 0 ? ex : ex + 1, ey, CAT.glint)
    if (pose.eyes === "open") sheet.set(column, row, side < 0 ? ex + 1 : ex, ey + 1, CAT.pupil)
  }
  sheet.set(column, row, Math.round(hx - 0.5), Math.round(hy + 1.8 * s), CAT.nose)
}

// Curled up asleep, nose to tail.
function drawSleepingCat(sheet: Sheet, column: number, row: number, frame: number) {
  drawGroundShadow(sheet, column, row, 16.5, 29.4, 10)
  const mask = new CatMask()
  const breath = frame === 1 || frame === 2 ? 0.4 : 0
  mask.fill((x, y) => y <= 28.4 && ((x - 17.4) / 8.6) ** 2 + ((y - 24.8) / (4.2 + breath)) ** 2 <= 1)
  mask.ellipse(9.8, 24.6, 3.9, 3.4)
  mask.triangle([7.1, 22.6], [9.5, 21.6], [7.4, 19.2])
  mask.triangle([10.2, 21.5], [12.7, 22.4], [12.2, 19.5])
  mask.stroke(quadratic([25, 26.6], [24.2, 29.6], [13, 28.7]), 1.1)
  mask.paint(sheet, column, row)
  for (const x of [7, 8, 11, 12]) sheet.set(column, row, x, 25, CAT.rim)
  sheet.set(column, row, 10, 26, CAT.nose)
  drawSleepZ(sheet, column, row, frame, 19, 9)
}

// The pumpkin the Familiar sits on.
function drawPumpkin(sheet: Sheet, column: number, row: number) {
  drawGroundShadow(sheet, column, row, 16.5, 30.2, 10)
  const cx = 16
  const cy = 25.4
  for (let y = 0; y < FRAME; y += 1) {
    for (let x = 0; x < FRAME; x += 1) {
      const px = x + 0.5
      const py = y + 0.5
      // Round, a little squat, and dented at the top where the stem is.
      const dent = Math.max(0, 1 - Math.abs(px - cx) / 3) * 0.9
      const d = ((px - cx) / 8.8) ** 2 + ((py - cy - dent * 0.4) / 5.2) ** 2
      if (d > 1 || py < cy - 5.2 + dent) continue
      const ridge = [-5.4, -2.2, 2.2, 5.4].some((offset) => Math.abs(px - (cx + offset * Math.sqrt(1 - Math.min(1, ((py - cy) / 5.2) ** 2)))) < 0.55)
      let color = CAT.pumpkin
      if (d > 0.74 || ridge) color = CAT.pumpkinDark
      else if (px < cx - 2.6 && px > cx - 5.2 && py < cy + 1) color = CAT.pumpkinLight
      sheet.set(column, row, x, y, color)
    }
  }
}

// Leaves swirling round the cat when it celebrates.
function drawSwirl(sheet: Sheet, column: number, row: number, frame: number, cx: number, cy: number) {
  for (let index = 0; index < 5; index += 1) {
    const angle = (frame / 8) * Math.PI * 2 + (index / 5) * Math.PI * 2
    const x = Math.round(cx + Math.cos(angle) * 12)
    const y = Math.round(cy + Math.sin(angle) * 7)
    const color = CAT.leaves[index % CAT.leaves.length]
    sheet.set(column, row, x, y, color)
    sheet.set(column, row, x + 1, y, color)
    sheet.set(column, row, x, y + 1, CAT.leaves[(index + 1) % CAT.leaves.length])
  }
}

function buildCatSheet(): { png: Uint8Array; sheet: Sheet } {
  const sheet = new Sheet(COLUMNS, 9)
  const wave = (frame: number, frames: number, speed = 1) => Math.sin((frame / frames) * Math.PI * 2 * speed)
  const batting = [undefined, -1, -1, undefined, 1, 1] as const
  const grown = { x: 15, feet: 28, scale: 1 }
  const kitten = { x: 15.5, feet: 28.5, scale: 0.72 }
  const familiar = { x: 15.5, feet: 21.6, scale: 0.84 }
  const rows: { frames: number; draw: (column: number, row: number, frame: number) => void }[] = [
    { frames: 6, draw: (c, r, f) => drawSittingCat(sheet, c, r, { ...grown, tail: wave(f, 6), eyes: f === 4 ? "closed" : "open" }) },
    { frames: 6, draw: (c, r, f) => drawSittingCat(sheet, c, r, { ...grown, tail: wave(f, 6, 2), ears: 1, eyes: "wide", paw: batting[f] }) },
    { frames: 4, draw: (c, r, f) => drawSleepingCat(sheet, c, r, f) },
    {
      frames: 8,
      draw: (c, r, f) => {
        const lift = [0, 2, 4, 5, 4, 2, 0, 0][f]
        drawSittingCat(sheet, c, r, { ...grown, lift, tail: wave(f, 8), tailUp: true, ears: 1, eyes: "wide" })
        drawSwirl(sheet, c, r, f, 16, 18 - lift)
      },
    },
    { frames: 4, draw: (c, r, f) => drawSittingCat(sheet, c, r, { ...grown, lift: [0, 1, 1, 0][f], tail: 0, tailUp: true, ears: 1, eyes: "wide" }) },
    // Growth stages: a wide-eyed kitten while a streak starts, a familiar on its pumpkin once it reaches a week.
    { frames: 6, draw: (c, r, f) => drawSittingCat(sheet, c, r, { ...kitten, tail: wave(f, 6), eyes: f === 3 ? "closed" : "wide" }) },
    { frames: 6, draw: (c, r, f) => drawSittingCat(sheet, c, r, { ...kitten, lift: [0, 1, 0, 0, 1, 0][f], tail: wave(f, 6, 2), ears: 1, eyes: "wide", paw: batting[f] }) },
    {
      frames: 6,
      draw: (c, r, f) => {
        drawPumpkin(sheet, c, r)
        drawSittingCat(sheet, c, r, { ...familiar, tail: wave(f, 6), eyes: f === 4 ? "closed" : "open" })
      },
    },
    {
      frames: 6,
      draw: (c, r, f) => {
        drawPumpkin(sheet, c, r)
        drawSittingCat(sheet, c, r, { ...familiar, tail: wave(f, 6, 2), ears: 1, eyes: "wide", paw: batting[f] })
      },
    },
  ]
  rows.forEach((animation, row) => {
    for (let frame = 0; frame < animation.frames; frame += 1) animation.draw(frame, row, frame)
  })
  return { png: encodePng(sheet.width, sheet.height, sheet.pixels), sheet }
}

// ---------------------------------------------------------------------------------------------
// Maple Hollow's goal: a contented purr, with a little chime on top.
function buildPurrSound(): Uint8Array {
  const length = Math.round(SAMPLE_RATE * 1.8)
  const random = seededRandom(1020)
  const samples = new Float32Array(length)
  const body = bandPass()
  for (let index = 0; index < length; index += 1) {
    const t = index / SAMPLE_RATE
    // About 25 rumbles a second, louder on the out-breath, the whole thing swelling and settling.
    const rumble = (0.5 + 0.5 * Math.sin(2 * Math.PI * 25 * t)) ** 2
    const breath = 0.65 + 0.35 * Math.sin(2 * Math.PI * 0.9 * t)
    const swell = Math.sin(Math.PI * Math.min(1, t / 1.8))
    let value = body(random() * 2 - 1, 170, 0.8, SAMPLE_RATE) * rumble * breath * swell * 1.4
    for (const [frequency, start] of [
      [1568, 0.2],
      [2093, 0.42],
    ]) {
      if (t >= start) value += Math.sin(2 * Math.PI * frequency * (t - start)) * Math.exp(-(t - start) * 5) * 0.12
    }
    samples[index] = value
  }
  highPass(samples, 70, SAMPLE_RATE)
  return encodeWav(normalize(samples, 0.13, 0.7), SAMPLE_RATE)
}

const AUTHOR = { name: "Ascrivia" }

const hearthManifest: PackManifest = {
  format: PACK_FORMAT,
  schemaVersion: PACK_SCHEMA_VERSION,
  id: "ascrivia.hearth",
  name: "Hearth",
  version: "1.3.0",
  author: AUTHOR,
  description: "Firelight and warm paper, with a campfire that grows as your streak does.",
  theme: {
    light: {
      colors: {
        background: "#efe4d2",
        surface: "#f8f1e6",
        text: "#2b1d14",
        mutedText: "#76604f",
        border: "#dccab2",
        accent: "#9c4616",
        accentText: "#fff8f0",
        paper: "#fbf5ea",
        paperText: "#2b1d14",
        highlight: "#e9a23b",
        mention: "#9c4616",
      },
      paperTexture: "art/paper-grain-light.png",
    },
    dark: {
      colors: {
        background: "#17110d",
        surface: "#221913",
        text: "#f3e6d3",
        mutedText: "#bba58d",
        border: "#3a2c22",
        accent: "#e8893a",
        accentText: "#1a120c",
        paper: "#201813",
        paperText: "#f1e4cf",
        highlight: "#f2b544",
        mention: "#e8893a",
      },
      paperTexture: "art/paper-grain-dark.png",
    },
  },
  atmosphere: { name: "Hearth glow", layers: [{ effect: "embers", density: 0.6, speed: 0.7, opacity: 0.9 }] },
  companion: {
    name: "Hearth",
    sprite: { image: "art/campfire.png", frameWidth: 32, frameHeight: 32, pixelated: true, scale: 3 },
    animations: {
      idle: { row: 0, frames: 6, fps: 7, loop: true },
      typing: { row: 1, frames: 6, fps: 11, loop: true },
      sleeping: { row: 2, frames: 4, fps: 3, loop: true },
      celebrate: { row: 3, frames: 8, fps: 12, loop: false },
      flare: { row: 4, frames: 4, fps: 10, loop: false },
      "embers-idle": { row: 5, frames: 6, fps: 6, loop: true },
      "embers-typing": { row: 6, frames: 6, fps: 10, loop: true },
      "bonfire-idle": { row: 7, frames: 6, fps: 8, loop: true },
      "bonfire-typing": { row: 8, frames: 6, fps: 12, loop: true },
    },
    states: { idle: "idle", typing: "typing", sleeping: "sleeping" },
    growth: [
      { streak: 0, name: "Embers", states: { idle: "embers-idle", typing: "embers-typing" } },
      { streak: 3, name: "Campfire" },
      { streak: 7, name: "Bonfire", states: { idle: "bonfire-idle", typing: "bonfire-typing" } },
    ],
    reactions: {
      projectOpened: { animation: "flare", lines: ["Kindling's ready.", "Pull up a chair."] },
      saved: { animation: "flare", lines: ["Safe and sound.", "Saved. Still burning."] },
      wordMilestone: { animation: "flare", lines: ["Another hundred. Crackle!", "Keep the words coming."] },
      goalReached: { animation: "celebrate", sound: "sound/flare.wav", lines: ["Goal reached! I'm roaring.", "That's the goal. Warm work."] },
      firstWordsToday: { animation: "flare", lines: ["Welcome back.", "First words of the day. Good."] },
      streakKept: { animation: "celebrate", lines: ["{streak} days in a row. I'm growing.", "{streak}-day streak. Look at me go."] },
      lateNight: { animation: "flare", lines: ["Burning the midnight oil?", "Late one. I'll keep you warm."] },
    },
  },
}

// Greenhouse, Night Train and Maple Hollow are places in the Stationer (lib/appearance/stationer.ts).
const greenhouseManifest: PackManifest = {
  format: PACK_FORMAT,
  schemaVersion: PACK_SCHEMA_VERSION,
  id: "ascrivia.greenhouse",
  name: "Greenhouse",
  version: "1.2.0",
  author: AUTHOR,
  description: "Glass, ferns and rain on the roof, with a seedling that grows as your streak does.",
  theme: {
    light: {
      colors: {
        background: "#dfe6d6",
        surface: "#eef2e8",
        text: "#1f2a1c",
        mutedText: "#4b5a45",
        border: "#c5d1ba",
        accent: "#4f7a3a",
        accentText: "#f7f9f2",
        paper: "#f7f9f2",
        paperText: "#1f2a1c",
        highlight: "#d9e59a",
        mention: "#3f6a2c",
        chrome: "#2c3d27",
      },
      paperTexture: "art/paper-grain-light.png",
    },
    dark: {
      colors: {
        background: "#121a12",
        surface: "#1a241a",
        text: "#e3ecdc",
        mutedText: "#a7b89e",
        border: "#2c3a2b",
        accent: "#8cc06a",
        accentText: "#10180f",
        paper: "#172017",
        paperText: "#e6eedf",
        highlight: "#5d7a2e",
        mention: "#9fcd7f",
        chrome: "#0c120c",
      },
      paperTexture: "art/paper-grain-dark.png",
    },
  },
  atmosphere: { name: "Rain on the glass", layers: [{ effect: "droplets", density: 0.6, speed: 0.8, opacity: 0.9, color: "#cfe0d2" }] },
  companion: {
    name: "Seedling",
    sprite: { image: "art/seedling.png", frameWidth: 32, frameHeight: 32, pixelated: true, scale: 3 },
    animations: {
      idle: { row: 0, frames: 6, fps: 6, loop: true },
      typing: { row: 1, frames: 6, fps: 10, loop: true },
      sleeping: { row: 2, frames: 4, fps: 3, loop: true },
      celebrate: { row: 3, frames: 8, fps: 10, loop: false },
      perk: { row: 4, frames: 4, fps: 8, loop: false },
      "sprout-idle": { row: 5, frames: 6, fps: 6, loop: true },
      "sprout-typing": { row: 6, frames: 6, fps: 10, loop: true },
      "bloom-idle": { row: 7, frames: 6, fps: 6, loop: true },
      "bloom-typing": { row: 8, frames: 6, fps: 10, loop: true },
    },
    states: { idle: "idle", typing: "typing", sleeping: "sleeping" },
    growth: [
      { streak: 0, name: "Sprout", states: { idle: "sprout-idle", typing: "sprout-typing" } },
      { streak: 3, name: "Seedling" },
      { streak: 7, name: "Bloom", states: { idle: "bloom-idle", typing: "bloom-typing" } },
    ],
    reactions: {
      projectOpened: { animation: "perk", lines: ["Watered and ready.", "Let's grow something."] },
      saved: { animation: "perk", lines: ["Tucked in safe.", "Saved. Roots holding."] },
      wordMilestone: { animation: "perk", lines: ["A new leaf.", "Growing nicely."] },
      goalReached: { animation: "celebrate", sound: "sound/bloom.wav", lines: ["Goal reached. I'm in full bloom.", "That's the goal. Look at us grow."] },
      firstWordsToday: { animation: "perk", lines: ["Good to see you.", "First words of the day. Sunlight."] },
      streakKept: { animation: "celebrate", lines: ["{streak} days of sun. I'm growing.", "{streak}-day streak. New leaves."] },
      lateNight: { animation: "perk", lines: ["The glasshouse is dark. Still at it?", "Night watering. I'll stay up."] },
    },
  },
}

const nightTrainManifest: PackManifest = {
  format: PACK_FORMAT,
  schemaVersion: PACK_SCHEMA_VERSION,
  id: "ascrivia.night-train",
  name: "Night Train",
  version: "1.2.0",
  author: AUTHOR,
  description: "A sleeper carriage after dark: lights going by, the rails underneath and a lantern for company. Always dark.",
  theme: {
    dark: {
      colors: {
        background: "#12152a",
        surface: "#191d36",
        text: "#e9e6f5",
        mutedText: "#a9a6c4",
        border: "#2c3150",
        accent: "#f2c14e",
        accentText: "#1a1408",
        paper: "#171a31",
        paperText: "#ece9f7",
        highlight: "#7a5f1c",
        mention: "#f2c14e",
        chrome: "#0b0d1c",
      },
      paperTexture: "art/paper-grain-dark.png",
    },
  },
  atmosphere: { name: "Passing lights", layers: [{ effect: "lights", density: 0.6, speed: 1, opacity: 0.9, color: "#f2c14e" }] },
  companion: {
    name: "Lantern",
    sprite: { image: "art/lantern.png", frameWidth: 32, frameHeight: 32, pixelated: true, scale: 3 },
    animations: {
      idle: { row: 0, frames: 6, fps: 6, loop: true },
      typing: { row: 1, frames: 6, fps: 10, loop: true },
      sleeping: { row: 2, frames: 4, fps: 3, loop: true },
      celebrate: { row: 3, frames: 8, fps: 11, loop: false },
      brighten: { row: 4, frames: 4, fps: 8, loop: false },
      "wick-idle": { row: 5, frames: 6, fps: 5, loop: true },
      "wick-typing": { row: 6, frames: 6, fps: 9, loop: true },
      "signal-idle": { row: 7, frames: 6, fps: 6, loop: true },
      "signal-typing": { row: 8, frames: 6, fps: 10, loop: true },
    },
    states: { idle: "idle", typing: "typing", sleeping: "sleeping" },
    growth: [
      { streak: 0, name: "Wick", states: { idle: "wick-idle", typing: "wick-typing" } },
      { streak: 3, name: "Lantern" },
      { streak: 7, name: "Signal lamp", states: { idle: "signal-idle", typing: "signal-typing" } },
    ],
    reactions: {
      projectOpened: { animation: "brighten", lines: ["Wick trimmed. Ready.", "All aboard."] },
      saved: { animation: "brighten", lines: ["Safe in the luggage rack.", "Saved. Next stop, more words."] },
      wordMilestone: { animation: "brighten", lines: ["Another mile of track.", "Burning steady."] },
      goalReached: { animation: "celebrate", sound: "sound/bell.wav", lines: ["Goal reached. Brightest lamp in the carriage.", "That's our station. Well done."] },
      firstWordsToday: { animation: "brighten", lines: ["Welcome aboard.", "Evening or morning? Hard to tell in here."] },
      streakKept: { animation: "celebrate", lines: ["{streak} nights running. I'm burning brighter.", "{streak}-day streak. Keep the lamp lit."] },
      lateNight: { animation: "brighten", lines: ["Night train hours. My favorite.", "Late one. I'll keep the light on."] },
    },
  },
}

// Maple Hollow is a place in the Stationer too.
const mapleHollowManifest: PackManifest = {
  format: PACK_FORMAT,
  schemaVersion: PACK_SCHEMA_VERSION,
  id: "ascrivia.maple-hollow",
  name: "Maple Hollow",
  version: "1.1.0",
  author: AUTHOR,
  description: "Fall at the edge of the woods: maple leaves coming down, wind in the dry leaves, and a black cat who grows bolder as your streak does.",
  theme: {
    light: {
      colors: {
        background: "#ece0cb",
        surface: "#f6eedf",
        text: "#2b2016",
        mutedText: "#6f5d49",
        border: "#dccbb0",
        accent: "#a8441c",
        accentText: "#fff7ee",
        paper: "#fbf6ec",
        paperText: "#2b2016",
        highlight: "#e3a33a",
        mention: "#8f3a18",
        chrome: "#4a3a1e",
      },
      paperTexture: "art/paper-grain-light.png",
    },
    dark: {
      colors: {
        background: "#1b1416",
        surface: "#261c1f",
        text: "#f1e3cf",
        mutedText: "#bba58e",
        border: "#3b2b2e",
        accent: "#e8833f",
        accentText: "#1a110b",
        paper: "#221a1c",
        paperText: "#f2e5d2",
        highlight: "#d4a03a",
        mention: "#e8894a",
        chrome: "#120d0f",
      },
      paperTexture: "art/paper-grain-dark.png",
    },
  },
  atmosphere: { name: "Falling leaves", layers: [{ effect: "leaves", density: 0.55, speed: 0.8, opacity: 0.95 }] },
  companion: {
    name: "Inky",
    sprite: { image: "art/cat.png", frameWidth: 32, frameHeight: 32, pixelated: true, scale: 3 },
    animations: {
      idle: { row: 0, frames: 6, fps: 5, loop: true },
      typing: { row: 1, frames: 6, fps: 9, loop: true },
      sleeping: { row: 2, frames: 4, fps: 2, loop: true },
      celebrate: { row: 3, frames: 8, fps: 10, loop: false },
      perk: { row: 4, frames: 4, fps: 8, loop: false },
      "kitten-idle": { row: 5, frames: 6, fps: 5, loop: true },
      "kitten-typing": { row: 6, frames: 6, fps: 9, loop: true },
      "familiar-idle": { row: 7, frames: 6, fps: 5, loop: true },
      "familiar-typing": { row: 8, frames: 6, fps: 9, loop: true },
    },
    states: { idle: "idle", typing: "typing", sleeping: "sleeping" },
    growth: [
      { streak: 0, name: "Kitten", states: { idle: "kitten-idle", typing: "kitten-typing" } },
      { streak: 3, name: "Cat" },
      { streak: 7, name: "Familiar", states: { idle: "familiar-idle", typing: "familiar-typing" } },
    ],
    reactions: {
      projectOpened: { animation: "perk", lines: ["Mrrp. Ready when you are.", "I kept your chair warm."] },
      saved: { animation: "perk", lines: ["Saved. I'll guard it.", "Safe as a cat on a sill."] },
      wordMilestone: { animation: "perk", lines: ["Another hundred. I'm impressed. Mostly.", "Words like leaves. Keep them coming."] },
      goalReached: { animation: "celebrate", sound: "sound/purr.wav", lines: ["Goal reached. Purr.", "That's the goal. I'll allow a celebration."] },
      firstWordsToday: { animation: "perk", lines: ["Oh, it's you. Good.", "First words of the day. I noticed."] },
      streakKept: { animation: "celebrate", lines: ["{streak} days. I'm getting bolder.", "{streak}-day streak. Fine, I'm proud."] },
      lateNight: { animation: "perk", lines: ["Night is when cats do their best work.", "Late again? I'll keep watch."] },
    },
  },
}

type TypingClips = { keys: Uint8Array[]; space: Uint8Array; enter: Uint8Array; backspace: Uint8Array }

// A set of typing sounds and its files, for a pack of its own or as part of a bigger one.
function typingSounds(name: string, volume: number, clips: TypingClips) {
  const assets = new Map<string, Uint8Array>()
  const keys = clips.keys.map((bytes, index) => {
    const path = `sound/key-${index + 1}.wav`
    assets.set(path, bytes)
    return path
  })
  assets.set("sound/space.wav", clips.space)
  assets.set("sound/enter.wav", clips.enter)
  assets.set("sound/backspace.wav", clips.backspace)
  const typing: TypingSoundsSpec = { name, keys, space: "sound/space.wav", enter: "sound/enter.wav", backspace: "sound/backspace.wav", volume }
  return { typing, assets }
}

function typingPack(id: string, name: string, description: string, volume: number, clips: TypingClips) {
  const { typing, assets } = typingSounds(name, volume, clips)
  const manifest: PackManifest = { format: PACK_FORMAT, schemaVersion: PACK_SCHEMA_VERSION, id, name, version: "1.0.0", author: AUTHOR, description, typing }
  return { manifest, assets }
}

async function writePack(root: string, fileName: string, manifest: PackManifest, assets: Map<string, Uint8Array>) {
  const bytes = await writePackFile(manifest, assets, { allowReservedId: true })
  // Open it the way the app will, so a broken pack never ships.
  await readPackFile(bytes, { allowReservedId: true })
  const output = resolve(root, "public/packs", fileName)
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, bytes)
  console.log(`Wrote ${output} (${Math.round(bytes.length / 1024)} KB)`)
}

async function main() {
  const root = resolve(__dirname, "..")
  const campfire = buildCampfireSheet()

  const kindling = typingSounds("Kindling", 0.5, kindlingSounds())
  await writePack(
    root,
    "hearth.ascrivia-pack",
    { ...hearthManifest, typing: kindling.typing },
    new Map<string, Uint8Array>([
      ["art/campfire.png", campfire.png],
      ["art/paper-grain-light.png", buildPaperGrain([74, 52, 30], 1, 11)],
      ["art/paper-grain-dark.png", buildPaperGrain([255, 236, 210], 0.75, 12)],
      ["sound/flare.wav", buildFlareSound()],
      ...kindling.assets,
    ]),
  )

  const typewriter = typingPack("ascrivia.typewriter", "Typewriter", "Clack, clack, ding.", 0.55, typewriterSounds())
  await writePack(root, "typewriter.ascrivia-pack", typewriter.manifest, typewriter.assets)
  const mechanical = typingPack("ascrivia.mechanical", "Mechanical", "A clicky keyboard with a deep space bar.", 0.5, mechanicalSounds())
  await writePack(root, "mechanical.ascrivia-pack", mechanical.manifest, mechanical.assets)
  const pencil = typingPack("ascrivia.pencil", "Pencil", "Graphite on paper.", 0.6, pencilSounds())
  await writePack(root, "pencil.ascrivia-pack", pencil.manifest, pencil.assets)

  const seedling = buildSeedlingSheet()
  const droplets = typingSounds("Droplets", 0.45, dropletSounds())
  await writePack(
    root,
    "greenhouse.ascrivia-pack",
    { ...greenhouseManifest, typing: droplets.typing },
    new Map<string, Uint8Array>([
      ["art/seedling.png", seedling.png],
      ["art/paper-grain-light.png", buildPaperGrain([40, 64, 34], 0.9, 21)],
      ["art/paper-grain-dark.png", buildPaperGrain([220, 240, 210], 0.7, 22)],
      ["sound/bloom.wav", buildBloomSound()],
      ...droplets.assets,
    ]),
  )

  const lantern = buildLanternSheet()
  const punch = typingSounds("Ticket punch", 0.5, ticketPunchSounds())
  await writePack(
    root,
    "night-train.ascrivia-pack",
    { ...nightTrainManifest, typing: punch.typing },
    new Map<string, Uint8Array>([
      ["art/lantern.png", lantern.png],
      ["art/paper-grain-dark.png", buildPaperGrain([214, 214, 255], 0.65, 31)],
      ["sound/bell.wav", buildCarriageBellSound()],
      ...punch.assets,
    ]),
  )

  const cat = buildCatSheet()
  const dryLeaves = typingSounds("Dry leaves", 0.5, dryLeafSounds())
  await writePack(
    root,
    "maple-hollow.ascrivia-pack",
    { ...mapleHollowManifest, typing: dryLeaves.typing },
    new Map<string, Uint8Array>([
      ["art/cat.png", cat.png],
      ["art/paper-grain-light.png", buildPaperGrain([86, 52, 26], 0.95, 41)],
      ["art/paper-grain-dark.png", buildPaperGrain([255, 226, 200], 0.7, 42)],
      ["sound/purr.wav", buildPurrSound()],
      ...dryLeaves.assets,
    ]),
  )

  // The Stationer shows each companion at rest, and each growth stage, without opening its pack.
  const previews: [string, Sheet, number][] = [
    ["ascrivia.hearth", campfire.sheet, 0],
    ["ascrivia.hearth-stage-0", campfire.sheet, 5],
    ["ascrivia.hearth-stage-1", campfire.sheet, 0],
    ["ascrivia.hearth-stage-2", campfire.sheet, 7],
    ["ascrivia.greenhouse", seedling.sheet, 0],
    ["ascrivia.greenhouse-stage-0", seedling.sheet, 5],
    ["ascrivia.greenhouse-stage-1", seedling.sheet, 0],
    ["ascrivia.greenhouse-stage-2", seedling.sheet, 7],
    ["ascrivia.night-train", lantern.sheet, 0],
    ["ascrivia.night-train-stage-0", lantern.sheet, 5],
    ["ascrivia.night-train-stage-1", lantern.sheet, 0],
    ["ascrivia.night-train-stage-2", lantern.sheet, 7],
    ["ascrivia.maple-hollow", cat.sheet, 0],
    ["ascrivia.maple-hollow-stage-0", cat.sheet, 5],
    ["ascrivia.maple-hollow-stage-1", cat.sheet, 0],
    ["ascrivia.maple-hollow-stage-2", cat.sheet, 7],
  ]
  for (const [name, sheet, row] of previews) {
    const output = resolve(root, "public/packs/previews", `${name}.png`)
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, frameImage(sheet, 0, row))
  }
  console.log(`Wrote ${previews.length} companion previews`)

  const previewPath = process.env.PACK_PREVIEW_PATH
  if (previewPath) {
    writeFileSync(previewPath, campfire.preview)
    console.log(`Wrote sprite preview to ${previewPath}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
