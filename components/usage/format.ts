// How Settings → Usage writes numbers: dollars as Railway bills them (US dollars, whatever the writer's
// own currency), sizes in plain units, and the one-sentence descriptions that screen readers get for the
// charts. No JSX, so the tests can reach it.

import { RAILWAY_PLANS, type HostingOverview } from "@/lib/hosting"

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
export const usd = (amount: number) => dollars.format(amount)

const wholeDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
export const usdWhole = (amount: number) => wholeDollars.format(amount)

export const count = (value: number) => value.toLocaleString("en-US")

export const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`

/** "Nov 1": a month boundary from Railway's period, which is midnight UTC. */
export const monthDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

/** "2:14 PM", in the reader's own time zone. */
export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })

/** 4096 → "4 KB", 38_000_000 → "36 MB": one decimal under ten, none above. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 bytes"
  if (bytes < 1024) return `${Math.round(bytes)} bytes`
  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const text = value < 10 ? String(Math.round(value * 10) / 10) : String(Math.round(value))
  return `${text} ${units[unit]}`
}

/** Railway's gigabytes, as the volume and memory figures are shown. */
export const gigabytes = (n: number) => `${Number(n.toFixed(n < 10 ? 2 : 1))} GB`

/** The meter in a sentence, for the chart's label: what's used, where it's heading, and what the plan includes. */
export function meterSentence(o: Pick<HostingOverview, "plan" | "project" | "period">): string {
  if (!o.project) return "Railway didn’t share this month’s usage."
  const { cost, forecast } = o.project
  const plan = o.plan ? RAILWAY_PLANS[o.plan] : null
  const included = plan && o.plan !== "trial" ? plan.included : null
  const parts = [`So far this month the circle has used ${usd(cost)} of Railway usage.`]
  if (forecast !== null) {
    parts.push(`At the last day’s pace it will come to about ${usd(forecast)} by ${monthDay(o.period.end)}.`)
  }
  if (included !== null && plan) {
    const heading = forecast ?? cost
    parts.push(heading > included ? `That is more than the ${usd(included)} the ${plan.name} plan includes.` : `That is within the ${usd(included)} the ${plan.name} plan includes.`)
  }
  return parts.join(" ")
}

/** A sparkline in a sentence: where it sits now, and its range. */
export function sparkSentence(what: string, values: number[], format: (n: number) => string): string {
  if (values.length === 0) return `${what} over the last seven days: nothing measured.`
  const low = Math.min(...values)
  const high = Math.max(...values)
  const average = values.reduce((sum, value) => sum + value, 0) / values.length
  return `${what} over the last seven days: now ${format(values[values.length - 1])}, between ${format(low)} and ${format(high)}, averaging ${format(average)}.`
}
