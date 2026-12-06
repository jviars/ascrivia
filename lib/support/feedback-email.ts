// Turns a problem report or an error into the email the circle's owner receives: what the writer said
// at the top, a short summary of who, where and when, then every detail the browser and the server
// gathered, grouped. Settings → Inbox shows the same groups (feedbackSections).
// Everything the writer or their browser sent is escaped before it goes in the HTML.

import type { Feedback } from "@/lib/community/types"

export const SECTION_TITLES: Record<string, string> = {
  account: "Account",
  where: "Where they were",
  time: "When (their clock)",
  screens: "What was open",
  problem: "The error",
  recentPages: "Pages before this (newest first)",
  recentProblems: "Errors seen (newest first)",
  app: "Ascrivia",
  browser: "Browser",
  device: "Device",
  screen: "Screen",
  look: "Appearance",
  network: "Network",
  storage: "Storage on this device",
  performance: "Performance",
  connection: "Connection (seen by the server)",
}

const MAX_DEPTH = 6

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const asText = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)

const scalar = (value: unknown): string => {
  if (value === null || value === undefined) return "—"
  if (typeof value === "boolean") return value ? "yes" : "no"
  if (typeof value === "string") return value || "—"
  if (typeof value === "number") return String(value)
  return JSON.stringify(value)
}

const isPlain = (value: unknown) => value === null || ["string", "number", "boolean", "undefined"].includes(typeof value)

// Nested details as label/value rows. Lists of plain values join on one row; lists of objects
// (pages visited, errors seen) get a row each.
export function flattenDetails(value: unknown, prefix = "", depth = 0): [string, string][] {
  if (isPlain(value) || depth >= MAX_DEPTH) return [[prefix || "value", scalar(value)]]
  if (Array.isArray(value)) {
    if (value.length === 0) return [[prefix, "none"]]
    if (value.every(isPlain)) return [[prefix, value.map(scalar).join(", ")]]
    return value.map((entry, index) => {
      const row = isPlain(entry)
        ? scalar(entry)
        : Object.entries(asRecord(entry))
            .map(([key, inner]) => (key === "at" ? scalar(inner) : isPlain(inner) ? scalar(inner) : `${key}: ${JSON.stringify(inner)}`))
            .join("  ·  ")
      return [`${prefix} ${index + 1}`.trim(), row] as [string, string]
    })
  }
  const entries = Object.entries(asRecord(value))
  if (entries.length === 0) return [[prefix || "value", "—"]]
  return entries.flatMap(([key, inner]) => flattenDetails(inner, prefix ? `${prefix} › ${key}` : key, depth + 1))
}

const browserName = (userAgent: string) => {
  const found =
    userAgent.match(/(Edg|EdgiOS|EdgA)\/([\d.]+)/) ??
    userAgent.match(/(OPR|SamsungBrowser|Firefox|FxiOS|CriOS)\/([\d.]+)/) ??
    userAgent.match(/(Chrome)\/([\d.]+)/) ??
    (/Safari\//.test(userAgent) ? userAgent.match(/(Version)\/([\d.]+)/) : null)
  if (!found) return null
  const names: Record<string, string> = {
    Edg: "Edge",
    EdgiOS: "Edge",
    EdgA: "Edge",
    OPR: "Opera",
    SamsungBrowser: "Samsung Internet",
    FxiOS: "Firefox",
    CriOS: "Chrome",
    Version: "Safari",
  }
  return `${names[found[1]] ?? found[1]} ${found[2].split(".")[0]}`
}

const systemName = (userAgent: string, hints: Record<string, unknown>) => {
  const platform = asText(hints.platform)
  const version = asText(hints.platformVersion)
  if (platform === "Windows" && version) return Number(version.split(".")[0]) >= 13 ? "Windows 11" : "Windows 10"
  if (platform && version) return `${platform} ${version}`
  const ios = userAgent.match(/(?:iPhone|CPU) OS ([\d_]+)/)
  if (ios) return `${/iPad/.test(userAgent) ? "iPadOS" : "iOS"} ${ios[1].replace(/_/g, ".")}`
  const android = userAgent.match(/Android ([\d.]+)/)
  if (android) return `Android ${android[1]}`
  if (/Mac OS X/.test(userAgent)) return "macOS"
  if (/Windows NT/.test(userAgent)) return "Windows"
  if (/CrOS/.test(userAgent)) return "ChromeOS"
  if (/Linux/.test(userAgent)) return "Linux"
  return platform
}

// "Chrome 141 on macOS 15.6.0", from the browser's own hints when it gave them.
export function describeBrowser(details: Record<string, unknown>): string {
  const browser = asRecord(details.browser)
  const userAgent = asText(browser.userAgent) ?? ""
  const hints = asRecord(browser.details)
  const fromHints = Array.isArray(hints.fullVersionList)
    ? (hints.fullVersionList as { brand?: string; version?: string }[]).find(
        (entry) => entry.brand && !/Not.?A.?Brand|Chromium/i.test(entry.brand),
      )
    : undefined
  const name = fromHints?.brand ? `${fromHints.brand.replace(/^Google /, "")} ${String(fromHints.version ?? "").split(".")[0]}` : browserName(userAgent)
  const system = systemName(userAgent, hints)
  const model = asText(hints.model)
  return [name ?? "Unknown browser", system ? `on ${system}` : null, model ? `(${model})` : null].filter(Boolean).join(" ")
}

const firstLine = (text: string, length: number) => {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > length ? `${line.slice(0, length - 1)}…` : line
}

// The page the writer was on, as a path ("/write/p_123"), or null when the browser didn't say.
// Whatever was sent, a path never leads off the circle: "//elsewhere.com" is only its path here.
export function feedbackPath(feedback: Pick<Feedback, "details">): string | null {
  const url = asText(asRecord(feedback.details.where).url)
  if (!url) return null
  if (!url.startsWith("/") && !/^https?:\/\//i.test(url)) return url
  try {
    const parsed = new URL(url, "https://circle.invalid")
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return null
  }
}

// Every detail in labelled groups, in a steady order: who and where first, the machine after.
export function feedbackSections(feedback: Pick<Feedback, "account" | "connection" | "details">): { key: string; title: string; rows: [string, string][] }[] {
  const sections: [string, unknown][] = [
    ["account", feedback.account],
    ...Object.entries(feedback.details).filter(([key]) => key !== "reportOpenedAt"),
    ["connection", feedback.connection],
  ]
  const order = Object.keys(SECTION_TITLES)
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length)
  // A section the browser had nothing for (no editor open, no network details) is left out.
  const empty = (value: unknown) => value === null || value === undefined || (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)
  return sections
    .filter(([, value]) => !empty(value))
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, value]) => ({ key, title: SECTION_TITLES[key] ?? key, rows: flattenDetails(value) }))
}

// "3 times, by 2 signed-in writers", for an error.
export function describeSightings(feedback: Pick<Feedback, "count" | "writers">): string {
  const times = feedback.count ?? 1
  const writers = feedback.writers?.length ?? 0
  return `${times} ${times === 1 ? "time" : "times"}, by ${writers} signed-in ${writers === 1 ? "writer" : "writers"}`
}

const WORDING = {
  problem: { subject: "Problem report", eyebrow: "Problem report", verb: "reported a problem on", said: "What they wrote:" },
  error: { subject: "New error", eyebrow: "New error", verb: "ran into an error on", said: "The error:" },
} as const

// announce is for errors (app/api/problems): "back" when one marked done has happened again.
export function formatFeedbackEmail(feedback: Feedback, announce?: "new" | "back" | null): { subject: string; text: string; html: string } {
  const account = asRecord(feedback.account)
  const handle = asText(account.handle)
  const who = handle ? `@${handle}` : (asText(account.displayName) ?? "someone not signed in")
  const url = asText(asRecord(feedback.details.where).url) ?? "an unknown page"
  const path = feedbackPath(feedback) ?? "an unknown page"
  const base = WORDING[feedback.kind] ?? WORDING.problem
  const wording = feedback.kind === "error" && announce === "back" ? { ...base, subject: "Error came back", eyebrow: "Error came back" } : base
  const subject =
    feedback.kind === "error"
      ? `${wording.subject}: “${firstLine(feedback.message, 70)}” (${who})`
      : `${wording.subject} from ${who}: “${firstLine(feedback.message, 70)}”`

  const summary: [string, string][] = [
    ["From", [asText(account.displayName), handle ? `@${handle}` : null].filter(Boolean).join(" ") || "Not signed in"],
    ["Email", feedback.replyTo ?? "none given"],
    ["Signed in", account.verified ? "yes, checked by the server" : (asText(account.mode) ?? "not checked")],
    ["Page", url],
    ...(feedback.kind === "error"
      ? ([
          ["First seen", `${feedback.createdAt} (UTC)`],
          ["Seen", describeSightings(feedback)],
        ] as [string, string][])
      : ([
          ["Sent", `${feedback.createdAt} (server time, UTC)`],
          ["Their clock", scalar(asRecord(feedback.details.time).local)],
        ] as [string, string][])),
    ["Browser", describeBrowser(feedback.details)],
    ["Id", feedback.id],
  ]
  const sections = feedbackSections(feedback)
  const json = JSON.stringify(feedback, null, 2)

  const text = [
    `${who} ${wording.verb} ${path}.`,
    "",
    wording.said,
    ...feedback.message.split("\n").map((line) => `> ${line}`),
    "",
    ...summary.map(([label, value]) => `${label}: ${value}`),
    "",
    ...sections.flatMap(({ title, rows }) => [`── ${title} ──`, ...rows.map(([label, row]) => `${label}: ${row}`), ""]),
    "── Everything, as JSON ──",
    json,
  ].join("\n")

  const row = (label: string, value: string) =>
    `<tr><td style="width:180px;padding:4px 12px 4px 0;color:#7a6e62;vertical-align:top">${escapeHtml(label)}</td><td style="padding:4px 0;color:#2b241d;word-break:break-word;white-space:pre-wrap">${escapeHtml(value)}</td></tr>`
  const table = (rows: [string, string][]) =>
    `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;line-height:1.45;width:100%">${rows.map(([label, value]) => row(label, value)).join("")}</table>`

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4efe6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#2b241d">
<div style="max-width:680px;margin:0 auto;background:#fffdf8;border:1px solid #e6dccb;border-radius:16px;padding:24px">
<p style="margin:0 0 4px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#b4532f;font-weight:600">${wording.eyebrow}</p>
<h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-weight:500;font-size:22px">${escapeHtml(who)} on ${escapeHtml(path)}</h1>
<div style="margin:0 0 20px;padding:14px 16px;border-left:3px solid #b4532f;background:#f8f1e6;border-radius:8px;white-space:pre-wrap;font-size:15px;line-height:1.55">${escapeHtml(feedback.message)}</div>
${table(summary)}
${sections
  .map(
    ({ title, rows }) =>
      `<h2 style="margin:24px 0 6px;font-size:13px;font-weight:600;color:#5b4f43;border-bottom:1px solid #eee4d4;padding-bottom:4px">${escapeHtml(title)}</h2>${table(rows)}`,
  )
  .join("\n")}
<h2 style="margin:24px 0 6px;font-size:13px;font-weight:600;color:#5b4f43">Everything, as JSON</h2>
<pre style="margin:0;padding:12px;background:#f6f1e8;border-radius:8px;font-size:11px;line-height:1.4;white-space:pre-wrap;word-break:break-all">${escapeHtml(json)}</pre>
</div></body></html>`

  return { subject, text, html }
}
