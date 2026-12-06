// What a problem report carries besides the writer's own words. The writer never sees or fills
// in any of this: components/support/problem-recorder.tsx starts the recording when the app loads,
// screens add what they're showing with useReportContext, and the dialog gathers it all at send time.
// Browser only. Nothing here reads manuscript text, passwords, or sign-in tokens.

import { STORAGE_KEYS } from "@/lib/brand"

const VISIT_LIMIT = 25
const PROBLEM_LIMIT = 25
const TEXT_LIMIT = 2000

interface Visit {
  at: string
  path: string
}

export interface Problem {
  at: string
  // "shown" is an error message the writer saw as a toast; "save-failed", a save that didn't reach the account.
  kind: "error" | "unhandled-rejection" | "console-error" | "shown" | "save-failed"
  message: string
  source?: string
  stack?: string
}

const visits: Visit[] = []
const problems: Problem[] = []
const contexts = new Map<string, Record<string, unknown>>()

const clip = (text: string, limit = TEXT_LIMIT) => (text.length > limit ? `${text.slice(0, limit)}… (${text.length - limit} more)` : text)

const pushLimited = <T>(list: T[], entry: T, limit: number) => {
  list.push(entry)
  if (list.length > limit) list.splice(0, list.length - limit)
  saveSoon()
}

// Kept for the tab's lifetime, so a report sent after reloading (the first thing most people try)
// still has what happened before.
const SAVED_KEY = "ascrivia:report-trail"
let saveTimer: ReturnType<typeof setTimeout> | null = null

function saveSoon() {
  if (typeof window === "undefined" || saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    try {
      window.sessionStorage.setItem(SAVED_KEY, JSON.stringify({ visits, problems }))
    } catch {
      // Storage blocked or full; the report still has this page's history.
    }
  }, 500)
}

function restoreSaved() {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(SAVED_KEY) ?? "null") as { visits?: Visit[]; problems?: Problem[] } | null
    if (Array.isArray(saved?.visits)) visits.unshift(...saved.visits.slice(-VISIT_LIMIT))
    if (Array.isArray(saved?.problems)) problems.unshift(...saved.problems.slice(-PROBLEM_LIMIT))
    visits.splice(0, Math.max(0, visits.length - VISIT_LIMIT))
    problems.splice(0, Math.max(0, problems.length - PROBLEM_LIMIT))
  } catch {
    // Nothing saved, or storage blocked.
  }
}

// Query and hash values that could sign someone in (Supabase's recovery links put tokens in the hash).
const SECRET_PARAM = /token|secret|password|signature|api_?key|^code$|^key$|^otp$/i

const redactParams = (params: URLSearchParams) => {
  for (const name of Array.from(params.keys())) if (SECRET_PARAM.test(name)) params.set(name, "removed")
  return params.toString()
}

export function redactUrl(href: string): string {
  try {
    const url = new URL(href, window.location.origin)
    url.search = redactParams(url.searchParams)
    if (url.hash.includes("=")) url.hash = redactParams(new URLSearchParams(url.hash.slice(1)))
    return url.toString()
  } catch {
    return href
  }
}

export const currentPath = () => {
  const url = new URL(redactUrl(window.location.href))
  return `${url.pathname}${url.search}${url.hash}`
}

const describe = (value: unknown): string => {
  if (value instanceof Error) return `${value.name}: ${value.message}`
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

export function recordVisit() {
  if (typeof window === "undefined") return
  const path = currentPath()
  if (visits.at(-1)?.path === path) return
  pushLimited(visits, { at: new Date().toISOString(), path }, VISIT_LIMIT)
}

// Told about each problem as it's recorded (lib/support/problem-sender.ts sends some on to the team).
const listeners = new Set<(problem: Problem) => void>()

export function onProblem(listener: (problem: Problem) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function recordProblem(kind: Problem["kind"], message: string, extra: { source?: string; stack?: string } = {}) {
  // A stack usually starts by repeating the message; keep only the lines that say where.
  const stack = extra.stack?.startsWith(message) ? extra.stack.slice(message.length).replace(/^\n/, "") : extra.stack
  const problem: Problem = {
    at: new Date().toISOString(),
    kind,
    message: clip(message),
    ...(extra.source ? { source: clip(extra.source, 300) } : {}),
    ...(stack ? { stack: clip(stack) } : {}),
  }
  pushLimited(problems, problem, PROBLEM_LIMIT)
  for (const listener of listeners) {
    try {
      listener(problem)
    } catch {
      // A listener must never stop the problem being recorded, or throw from the code that hit it.
    }
  }
}

let installed = false
let restored = false

// Listens for errors from the moment the app loads, so a report sent later still has them.
export function installProblemRecorder(): () => void {
  if (typeof window === "undefined" || installed) return () => {}
  installed = true
  if (!restored) {
    restored = true
    restoreSaved()
  }

  const onError = (event: ErrorEvent) => {
    const where = event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined
    recordProblem("error", event.message || describe(event.error), { source: where, stack: event.error instanceof Error ? event.error.stack : undefined })
  }
  const onRejection = (event: PromiseRejectionEvent) => {
    recordProblem("unhandled-rejection", describe(event.reason), { stack: event.reason instanceof Error ? event.reason.stack : undefined })
  }
  const originalConsoleError = console.error
  // Not while developing: Next.js would show this file as where every console error came from.
  const wrapConsole = process.env.NODE_ENV === "production"
  if (wrapConsole) console.error = (...args: unknown[]) => {
    try {
      const error = args.find((arg): arg is Error => arg instanceof Error)
      recordProblem("console-error", args.map(describe).join(" "), { stack: error?.stack })
    } catch {
      // Recording must never stop the original message.
    }
    originalConsoleError.apply(console, args)
  }

  window.addEventListener("error", onError)
  window.addEventListener("unhandledrejection", onRejection)
  return () => {
    window.removeEventListener("error", onError)
    window.removeEventListener("unhandledrejection", onRejection)
    if (wrapConsole) console.error = originalConsoleError
    installed = false
  }
}

// What a screen is showing, such as the open project and chapter in the editor. null removes it.
export function setReportContext(name: string, value: Record<string, unknown> | null) {
  if (value) contexts.set(name, value)
  else contexts.delete(name)
}

type HighEntropyHints = Record<string, unknown>

interface NavigatorExtras {
  userAgentData?: {
    brands?: { brand: string; version: string }[]
    mobile?: boolean
    platform?: string
    getHighEntropyValues?: (hints: string[]) => Promise<HighEntropyHints>
  }
  deviceMemory?: number
  connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean; type?: string }
}

const settle = async <T>(work: () => Promise<T> | T, fallback: T, ms = 1500): Promise<T> => {
  try {
    return await Promise.race([Promise.resolve().then(work), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))])
  } catch {
    return fallback
  }
}

const matches = (query: string) => {
  try {
    return window.matchMedia(query).matches
  } catch {
    return null
  }
}

const readStorage = (key: string) => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

const localStorageWorks = () => {
  try {
    const probe = "ascrivia:report-probe"
    window.localStorage.setItem(probe, "1")
    window.localStorage.removeItem(probe)
    return true
  } catch {
    return false
  }
}

// The writer's settings without the per-day word counts, which only grow.
const savedPreferences = () => {
  const stored = readStorage(STORAGE_KEYS.preferences)
  if (!stored) return null
  try {
    const { writingDays, ...rest } = JSON.parse(stored) as Record<string, unknown>
    const days = writingDays && typeof writingDays === "object" ? Object.keys(writingDays).length : 0
    return { ...rest, daysWithWords: days }
  } catch {
    return { unreadable: clip(stored, 200) }
  }
}

// Extensions that change pages people type in, which can trip up the editor.
const extensionsSeen = () => {
  const body = document.body
  const seen: string[] = []
  if (body.hasAttribute("data-gr-ext-installed") || body.hasAttribute("data-new-gr-c-s-check-loaded")) seen.push("Grammarly")
  if (body.hasAttribute("data-lt-installed") || document.querySelector("lt-toolbar, lt-mirror")) seen.push("LanguageTool")
  if (document.documentElement.hasAttribute("data-darkreader-mode") || document.querySelector("style.darkreader")) seen.push("Dark Reader")
  if (document.documentElement.classList.contains("translated-ltr") || document.documentElement.classList.contains("translated-rtl")) {
    seen.push("Page translation")
  }
  return seen
}

const navigationTiming = () => {
  const entry = performance.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined
  if (!entry) return null
  return {
    type: entry.type,
    loadedInMs: Math.round(entry.loadEventEnd || entry.domContentLoadedEventEnd),
    interactiveInMs: Math.round(entry.domInteractive),
    transferredKb: Math.round(entry.transferSize / 1024),
  }
}

// Everything the report carries quietly. Each part is gathered on its own, so one browser API
// that's missing or throws never costs the rest.
export async function collectReportContext(): Promise<Record<string, unknown>> {
  const nav = navigator as Navigator & NavigatorExtras
  const now = new Date()
  const offsetMinutes = -now.getTimezoneOffset()
  const offset = `${offsetMinutes >= 0 ? "+" : "-"}${String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, "0")}:${String(Math.abs(offsetMinutes) % 60).padStart(2, "0")}`

  const [hints, storageEstimate, storagePersisted] = await Promise.all([
    settle(
      () =>
        nav.userAgentData?.getHighEntropyValues?.(["platform", "platformVersion", "architecture", "bitness", "model", "fullVersionList", "formFactors"]) ??
        null,
      null,
    ),
    settle(() => navigator.storage?.estimate?.() ?? null, null),
    settle(() => navigator.storage?.persisted?.() ?? null, null),
  ])

  const lastVisit = visits.at(-1)
  const minutesSince = (start: number) => Math.round(((Date.now() - start) / 60000) * 10) / 10
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory
  const resolved = Intl.DateTimeFormat().resolvedOptions()

  return {
    where: {
      url: redactUrl(window.location.href),
      title: document.title,
      cameFrom: document.referrer ? redactUrl(document.referrer) : null,
      tabVisible: document.visibilityState,
      minutesOnThisPage: lastVisit ? minutesSince(Date.parse(lastVisit.at)) : null,
      minutesSinceAppOpened: minutesSince(performance.timeOrigin),
    },
    time: {
      utc: now.toISOString(),
      local: now.toString(),
      timeZone: resolved.timeZone,
      utcOffset: offset,
    },
    app: {
      version: process.env.ASCRIVIA_VERSION || null,
      commit: process.env.ASCRIVIA_COMMIT || null,
      builtAt: process.env.ASCRIVIA_BUILT_AT || null,
      online: navigator.onLine,
    },
    browser: {
      userAgent: navigator.userAgent,
      brands: nav.userAgentData?.brands?.map((entry) => `${entry.brand} ${entry.version}`) ?? null,
      details: hints,
      language: navigator.language,
      languages: navigator.languages,
      locale: resolved.locale,
      cookies: navigator.cookieEnabled,
      localStorage: localStorageWorks(),
      indexedDb: typeof indexedDB !== "undefined",
      extensionsSeen: extensionsSeen(),
      automated: navigator.webdriver || false,
    },
    device: {
      platform: nav.userAgentData?.platform ?? navigator.platform,
      mobile: nav.userAgentData?.mobile ?? null,
      cpuCores: navigator.hardwareConcurrency ?? null,
      memoryGb: nav.deviceMemory ?? null,
      touchPoints: navigator.maxTouchPoints,
      pointer: matches("(pointer: coarse)") ? "touch" : matches("(pointer: fine)") ? "mouse or trackpad" : "none",
      installedApp: matches("(display-mode: standalone)"),
    },
    screen: {
      screen: `${screen.width}×${screen.height}`,
      window: `${window.innerWidth}×${window.innerHeight}`,
      pixelRatio: window.devicePixelRatio,
      zoom: window.visualViewport ? Math.round(window.visualViewport.scale * 100) / 100 : null,
      orientation: screen.orientation?.type ?? null,
      colorDepth: screen.colorDepth,
    },
    look: {
      dark: document.documentElement.classList.contains("dark"),
      modeSetting: readStorage(STORAGE_KEYS.theme) ?? "system",
      systemPrefersDark: matches("(prefers-color-scheme: dark)"),
      reducedMotion: matches("(prefers-reduced-motion: reduce)"),
      moreContrast: matches("(prefers-contrast: more)"),
      forcedColors: matches("(forced-colors: active)"),
      brandPage: document.documentElement.getAttribute("data-app-theme") === "brand",
      preferences: savedPreferences(),
    },
    network: nav.connection
      ? {
          type: nav.connection.type ?? null,
          effectiveType: nav.connection.effectiveType ?? null,
          downlinkMbps: nav.connection.downlink ?? null,
          rttMs: nav.connection.rtt ?? null,
          saveData: nav.connection.saveData ?? null,
        }
      : null,
    storage: storageEstimate
      ? {
          usedMb: storageEstimate.usage !== undefined ? Math.round((storageEstimate.usage / 1048576) * 10) / 10 : null,
          quotaMb: storageEstimate.quota !== undefined ? Math.round(storageEstimate.quota / 1048576) : null,
          persisted: storagePersisted,
        }
      : null,
    performance: {
      page: navigationTiming(),
      memoryMb: memory ? { used: Math.round(memory.usedJSHeapSize / 1048576), limit: Math.round(memory.jsHeapSizeLimit / 1048576) } : null,
    },
    screens: Object.fromEntries(contexts),
    recentPages: [...visits].reverse(),
    recentProblems: [...problems].reverse(),
  }
}
