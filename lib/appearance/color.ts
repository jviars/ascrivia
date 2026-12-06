// Small color math for themes. Every color that reaches CSS is parsed here into numbers and
// formatted again by this module, so a theme can never smuggle text into a stylesheet.

export interface Rgb {
  r: number
  g: number
  b: number
}

const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

export const WHITE: Rgb = { r: 255, g: 255, b: 255 }
export const BLACK: Rgb = { r: 0, g: 0, b: 0 }

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_PATTERN.test(value)
}

export function parseHex(value: unknown): Rgb | null {
  if (!isHexColor(value)) return null
  const digits = value.slice(1)
  const full = digits.length === 3 ? digits.replace(/./g, (digit) => digit + digit) : digits
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  }
}

const clampChannel = (value: number) => Math.min(255, Math.max(0, Math.round(value)))

export function toHex(color: Rgb): string {
  return `#${[color.r, color.g, color.b].map((channel) => clampChannel(channel).toString(16).padStart(2, "0")).join("")}`
}

// Blends `amount` of `to` into `from`.
export function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  const t = Math.min(1, Math.max(0, amount))
  return {
    r: clampChannel(from.r + (to.r - from.r) * t),
    g: clampChannel(from.g + (to.g - from.g) * t),
    b: clampChannel(from.b + (to.b - from.b) * t),
  }
}

const linearize = (channel: number) => {
  const value = channel / 255
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(color: Rgb): number {
  return 0.2126 * linearize(color.r) + 0.7152 * linearize(color.g) + 0.0722 * linearize(color.b)
}

// WCAG 2 contrast ratio, from 1 to 21.
export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = relativeLuminance(a)
  const second = relativeLuminance(b)
  const lighter = Math.max(first, second)
  const darker = Math.min(first, second)
  return (lighter + 0.05) / (darker + 0.05)
}

export function isDarkColor(color: Rgb): boolean {
  return relativeLuminance(color) < 0.18
}

// Whichever candidate reads best on the background.
export function mostReadable(background: Rgb, candidates: Rgb[]): Rgb {
  return candidates.reduce((best, candidate) =>
    contrastRatio(candidate, background) > contrastRatio(best, background) ? candidate : best,
  )
}

const round = (value: number, places = 1) => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

// "H S% L%" for the hsl(var(--token)) pattern the app's CSS and Tailwind config use.
export function hslTriplet(color: Rgb): string {
  const r = color.r / 255
  const g = color.g / 255
  const b = color.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2
  const delta = max - min
  let hue = 0
  let saturation = 0
  if (delta !== 0) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1))
    if (max === r) hue = ((g - b) / delta) % 6
    else if (max === g) hue = (b - r) / delta + 2
    else hue = (r - g) / delta + 4
    hue *= 60
    if (hue < 0) hue += 360
  }
  return `${round(hue)} ${round(saturation * 100)}% ${round(lightness * 100)}%`
}

// "R G B" for the rgb(var(--overlay) / alpha) pattern.
export function rgbTriplet(color: Rgb): string {
  return `${clampChannel(color.r)} ${clampChannel(color.g)} ${clampChannel(color.b)}`
}

export function rgba(color: Rgb, alpha: number): string {
  return `rgba(${clampChannel(color.r)}, ${clampChannel(color.g)}, ${clampChannel(color.b)}, ${round(Math.min(1, Math.max(0, alpha)), 3)})`
}
