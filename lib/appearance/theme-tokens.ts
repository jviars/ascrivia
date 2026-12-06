// Turns a theme's public colors into the CSS variables the app paints with (see :root in app/globals.css).
// Creators set a handful of colors; everything else is derived here, so internal variables can be renamed
// or added without breaking published themes.

import { BLACK, WHITE, contrastRatio, hslTriplet, mix, mostReadable, parseHex, rgbTriplet, rgba, toHex, type Rgb } from "./color"
import { THEME_COLOR_KEYS, type ThemeColorKey, type ThemeColors, type ThemeTone } from "./package-format"

export type ThemePalette = Record<ThemeColorKey, Rgb>

// Variables a theme may set. Anything else is ignored, both here and by the boot script.
export const THEME_VARIABLE_NAMES = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--destructive-text",
  "--warning",
  "--warning-foreground",
  "--warning-text",
  "--success",
  "--success-foreground",
  "--success-text",
  "--border",
  "--input",
  "--ring",
  "--overlay",
  "--glass-bg",
  "--glass-bg-strong",
  "--glass-bg-tauri",
  "--glass-border",
  "--glass-border-muted",
  "--glass-shadow",
  "--workspace-gradient",
  "--control-hover-bg",
  "--control-hover-border",
  "--control-hover-shadow",
  "--control-active-bg",
  "--control-active-shadow",
  "--paper",
  "--paper-foreground",
  "--paper-shadow",
  "--manuscript-shadow",
  "--editor-backdrop",
  "--pane-surface",
  "--comment-highlight",
  "--comment-underline",
  "--mention-bg",
  "--mention-underline",
  "--desk",
  "--spine",
  "--spine-foreground",
  "--spine-muted",
  "--spine-active",
] as const
export type ThemeVariableName = (typeof THEME_VARIABLE_NAMES)[number]
export type ThemeVariables = Record<ThemeVariableName, string>

// Values may only use these characters, and never url(), so a tampered cache cannot load anything.
const SAFE_CSS_VALUE = /^[#%(),./\s0-9a-z-]*$/i

export function isSafeCssValue(value: unknown): value is string {
  return typeof value === "string" && value.length <= 300 && SAFE_CSS_VALUE.test(value) && !/url\s*\(/i.test(value)
}

const fallbackHex: Record<ThemeTone, Partial<Record<ThemeColorKey, string>>> = {
  light: { highlight: "#facc15", mention: "#3b82f6", danger: "#ef4444", warning: "#d97706", success: "#16a34a" },
  dark: { highlight: "#f59e0b", mention: "#60a5fa", danger: "#b91c1c", warning: "#f59e0b", success: "#22c55e" },
}

// Nudges a status color toward the text color until it reads as text on the given surface.
function readableOn(color: Rgb, surface: Rgb, toward: Rgb, minimum = 4.5): Rgb {
  let candidate = color
  for (let step = 1; step <= 20 && contrastRatio(candidate, surface) < minimum; step += 1) {
    candidate = mix(color, toward, step * 0.05)
  }
  return candidate
}

// Fills in the optional colors from the required ones.
export function resolveThemePalette(colors: ThemeColors, tone: ThemeTone): ThemePalette {
  const pick = (key: ThemeColorKey): Rgb | null => parseHex(colors[key])
  const background = pick("background") ?? (tone === "dark" ? parseHex("#0b0f19")! : parseHex("#f6f7f8")!)
  const text = pick("text") ?? (tone === "dark" ? WHITE : parseHex("#0f172a")!)
  const accent = pick("accent") ?? text
  const surface = pick("surface") ?? (tone === "dark" ? mix(background, text, 0.06) : mix(background, WHITE, 0.65))
  const paper = pick("paper") ?? (tone === "dark" ? mix(background, text, 0.04) : mix(surface, WHITE, 0.4))
  const readableOnPaper = mostReadable(paper, [text, WHITE, parseHex("#1c1917")!])

  return {
    background,
    surface,
    text,
    mutedText: pick("mutedText") ?? mix(text, surface, 0.42),
    border: pick("border") ?? mix(surface, text, tone === "dark" ? 0.16 : 0.13),
    accent,
    accentText: pick("accentText") ?? mostReadable(accent, [WHITE, BLACK]),
    paper,
    paperText: pick("paperText") ?? (contrastRatio(text, paper) >= 7 ? text : readableOnPaper),
    highlight: pick("highlight") ?? parseHex(fallbackHex[tone].highlight)!,
    mention: pick("mention") ?? parseHex(fallbackHex[tone].mention)!,
    danger: pick("danger") ?? parseHex(fallbackHex[tone].danger)!,
    warning: pick("warning") ?? parseHex(fallbackHex[tone].warning)!,
    success: pick("success") ?? parseHex(fallbackHex[tone].success)!,
    // Light themes get a deep spine from their ink and accent; dark ones sink it below the background.
    chrome: pick("chrome") ?? (tone === "dark" ? mix(background, BLACK, 0.35) : mix(text, accent, 0.3)),
  }
}

export function deriveThemeVariables(colors: ThemeColors, tone: ThemeTone): ThemeVariables {
  const p = resolveThemePalette(colors, tone)
  const dark = tone === "dark"
  const secondary = mix(p.surface, p.text, dark ? 0.08 : 0.06)
  const muted = mix(p.surface, p.text, dark ? 0.05 : 0.045)
  const shadowInk = dark ? BLACK : mix(p.text, BLACK, 0.4)
  // The desk sits just behind the page: a step darker than the background.
  const desk = dark ? mix(p.background, BLACK, 0.3) : mix(p.background, p.text, 0.05)
  const spineText = mostReadable(p.chrome, [mix(WHITE, p.paper, 0.4), BLACK])

  return {
    "--background": hslTriplet(p.background),
    "--foreground": hslTriplet(p.text),
    "--card": hslTriplet(p.surface),
    "--card-foreground": hslTriplet(p.text),
    "--popover": hslTriplet(p.surface),
    "--popover-foreground": hslTriplet(p.text),
    "--primary": hslTriplet(p.accent),
    "--primary-foreground": hslTriplet(p.accentText),
    "--secondary": hslTriplet(secondary),
    "--secondary-foreground": hslTriplet(p.text),
    "--muted": hslTriplet(muted),
    "--muted-foreground": hslTriplet(p.mutedText),
    "--accent": hslTriplet(secondary),
    "--accent-foreground": hslTriplet(p.text),
    "--destructive": hslTriplet(p.danger),
    "--destructive-foreground": hslTriplet(mostReadable(p.danger, [WHITE, BLACK])),
    "--destructive-text": hslTriplet(readableOn(p.danger, p.surface, p.text)),
    "--warning": hslTriplet(p.warning),
    "--warning-foreground": hslTriplet(mostReadable(p.warning, [WHITE, BLACK])),
    "--warning-text": hslTriplet(readableOn(p.warning, p.surface, p.text)),
    "--success": hslTriplet(p.success),
    "--success-foreground": hslTriplet(mostReadable(p.success, [WHITE, BLACK])),
    "--success-text": hslTriplet(readableOn(p.success, p.surface, p.text)),
    "--border": hslTriplet(p.border),
    "--input": hslTriplet(p.border),
    "--ring": hslTriplet(p.accent),
    "--overlay": rgbTriplet(p.text),
    // Panels are solid; the glass names stay so older components and themes keep working.
    "--glass-bg": rgba(p.surface, 0.97),
    "--glass-bg-strong": rgba(p.surface, 1),
    "--glass-bg-tauri": rgba(p.surface, 1),
    "--glass-border": rgba(p.border, 0.95),
    "--glass-border-muted": rgba(p.text, dark ? 0.12 : 0.09),
    "--glass-shadow": dark ? `0 16px 40px -18px ${rgba(BLACK, 0.6)}` : `0 14px 32px -18px ${rgba(shadowInk, 0.32)}`,
    "--workspace-gradient": `linear-gradient(180deg, ${rgba(p.background, 1)}, ${rgba(p.background, 1)})`,
    "--control-hover-bg": rgba(p.text, dark ? 0.08 : 0.06),
    "--control-hover-border": rgba(p.text, dark ? 0.08 : 0.06),
    "--control-hover-shadow": "none",
    "--control-active-bg": dark ? rgba(p.text, 0.14) : rgba(mix(p.surface, WHITE, 0.6), 1),
    "--control-active-shadow": dark
      ? `inset 0 0 0 1px ${rgba(p.text, 0.12)}`
      : `0 1px 2px ${rgba(shadowInk, 0.12)}, inset 0 0 0 1px ${rgba(p.text, 0.06)}`,
    "--paper": hslTriplet(p.paper),
    "--paper-foreground": hslTriplet(p.paperText),
    "--paper-shadow": dark
      ? `0 0 0 1px ${rgba(WHITE, 0.05)}, 0 18px 44px ${rgba(BLACK, 0.32)}`
      : `0 1px 2px ${rgba(shadowInk, 0.05)}, 0 12px 32px ${rgba(shadowInk, 0.07)}`,
    "--manuscript-shadow": dark
      ? `0 16px 40px ${rgba(BLACK, 0.35)}`
      : `0 1px 2px ${rgba(shadowInk, 0.06)}, 0 12px 32px ${rgba(shadowInk, 0.08)}`,
    "--editor-backdrop": rgba(desk, 1),
    "--pane-surface": "transparent",
    "--comment-highlight": rgba(p.highlight, dark ? 0.28 : 0.32),
    "--comment-underline": rgba(dark ? mix(p.highlight, WHITE, 0.2) : mix(p.highlight, BLACK, 0.25), dark ? 0.82 : 0.65),
    "--mention-bg": rgba(p.mention, dark ? 0.2 : 0.16),
    "--mention-underline": rgba(dark ? mix(p.mention, WHITE, 0.35) : mix(p.mention, BLACK, 0.15), dark ? 0.95 : 0.85),
    "--desk": hslTriplet(desk),
    "--spine": hslTriplet(p.chrome),
    "--spine-foreground": hslTriplet(spineText),
    "--spine-muted": hslTriplet(mix(spineText, p.chrome, 0.3)),
    "--spine-active": hslTriplet(mix(p.chrome, spineText, 0.12)),
  }
}

export interface ContrastCheck {
  label: string
  ratio: number
  ok: boolean
}

// The pairs a writer reads most. Below 4.5:1 fails WCAG AA for body text.
export function checkThemeContrast(colors: ThemeColors, tone: ThemeTone): ContrastCheck[] {
  const p = resolveThemePalette(colors, tone)
  const pairs: [string, Rgb, Rgb][] = [
    ["Text on background", p.text, p.background],
    ["Text on panels", p.text, p.surface],
    ["Muted text on panels", p.mutedText, p.surface],
    ["Text on the page", p.paperText, p.paper],
    ["Text on accent buttons", p.accentText, p.accent],
  ]
  return pairs.map(([label, foreground, background]) => {
    const ratio = contrastRatio(foreground, background)
    return { label, ratio, ok: ratio >= 4.5 }
  })
}

// Hex values for swatches, with the optional colors filled in.
export function resolvedThemeHex(colors: ThemeColors, tone: ThemeTone): Record<ThemeColorKey, string> {
  const palette = resolveThemePalette(colors, tone)
  const result = {} as Record<ThemeColorKey, string>
  for (const key of THEME_COLOR_KEYS) result[key] = toHex(palette[key])
  return result
}
