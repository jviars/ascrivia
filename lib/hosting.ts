// What Railway charges for a circle, worked out from what Railway reports about its project: prices,
// the forecast for the month, the trial, and the warnings Settings → Usage shows and Lucy brings the
// owner (lib/server/hosting.ts reads Railway and calls this). Ported from Crewtavo's Hosting screen.
//
// Railway reports a project's usage in vCPU-minutes, GB-minutes and GB sent; Ascrivia prices it at
// Railway's published rates (RATES). Priced that way, a trial project's usage matched Railway's own
// "$4.39 left" (Crewtavo, 2026-10-20). Railway's estimatedUsage isn't a forecast for the month (it came
// to less than was already used), so the forecast here is this month so far plus the last day's rate for
// the rest of it.
//
// The connection reaches the project, not the account's billing (that takes workspace:admin, which
// Railway shows owners in red), so the trial's days and credit are counted from when the project was
// made, and plans, credit, the card and the spending limit are Railway's own pages.
//
// Pure functions and plain data, no "server-only": the tests run them with fixtures, and the screen
// imports the types.

export type RailwayPlan = "trial" | "free" | "hobby" | "pro"

/** Each plan's monthly price and the usage it includes, in dollars. The trial's is a one-time credit. */
export const RAILWAY_PLANS: Record<RailwayPlan, { name: string; price: number; included: number }> = {
  trial: { name: "Trial", price: 0, included: 5 },
  free: { name: "Free", price: 0, included: 5 },
  hobby: { name: "Hobby", price: 5, included: 5 },
  pro: { name: "Pro", price: 20, included: 20 },
}

/** Railway's trial: whichever runs out first. */
export const RAILWAY_TRIAL = { days: 30, credit: 5 }

/** When the plans, prices and limits here were last checked against Railway's pricing page. */
export const RAILWAY_PRICES_CHECKED = "December 2026"
export const RAILWAY_PRICING_PAGE = "https://railway.com/pricing"

/** The circle's three services on Railway, in words for people who've never heard of Postgres. */
export const RAILWAY_SERVICES: Record<string, string> = {
  ascrivia: "The app",
  db: "Your writing (database)",
  auth: "Sign-in",
}

export const serviceLabel = (name: string) => RAILWAY_SERVICES[name] ?? name

/** What Railway bills by, as its API names the measurements. */
export const BILLED = ["CPU_USAGE", "MEMORY_USAGE_GB", "NETWORK_TX_GB", "DISK_USAGE_GB", "BACKUP_USAGE_GB"] as const
export type Billed = (typeof BILLED)[number]

/** Railway's prices per unit it reports (railway.com/pricing). A 30-day month is 43,200 minutes. */
export const RATES: Record<Billed, number> = {
  CPU_USAGE: 20 / 43_200, // $20 per vCPU a month
  MEMORY_USAGE_GB: 10 / 43_200, // $10 per GB of memory a month
  NETWORK_TX_GB: 0.05, // $0.05 per GB sent out
  DISK_USAGE_GB: 0.15 / 43_200, // $0.15 per GB of volume a month
  BACKUP_USAGE_GB: 0.15 / 43_200,
}

export interface UsageRow {
  measurement: Billed
  serviceId: string | null
  value: number
}

export interface MetricSeries {
  measurement: "MEMORY_USAGE_GB" | "CPU_USAGE"
  serviceId: string | null
  values: { ts: number; value: number }[]
}

export interface VolumeSize {
  serviceId: string | null
  usedMb: number
  sizeMb: number
}

export interface HostingService {
  id: string
  name: string
  /** Dollars of usage so far this period. */
  cost: number
}

export interface HostingDisk {
  service: string
  usedGb: number
  sizeGb: number
}

export interface HostingWarning {
  /** Stays the same while the problem lasts, so the twice-daily check brings each one once. */
  key: string
  level: "urgent" | "warning"
  title: string
  body: string
  /** One sentence that reads after the circle's name, for Lucy's note and the bell ("... says Railway's trial ends in about 3 days"). */
  note: string
  /** The Railway page that fixes it. */
  action: "upgrade" | "project" | null
}

export interface HostingOverview {
  /** Railway's name for the project the circle runs in. */
  projectName: string | null
  plan: RailwayPlan | null
  /** The calendar month so far: Railway doesn't share the billing period with a project's sign-in. */
  period: { start: string; end: string }
  /** Usage so far this month, the last day's rate, a forecast for the month at that rate, and what each service used. */
  project: { cost: number; perDay: number | null; forecast: number | null; services: HostingService[] } | null
  /** On Railway's trial, counted from when this project was made. Railway's dashboard has the exact figures. */
  trial: { daysLeft: number; creditLeft: number } | null
  disks: HostingDisk[]
  /** The last seven days, every few hours, across all the services: memory in GB and CPU in vCPUs. */
  week: Array<{ at: string; memory: number; cpu: number }>
  warnings: HostingWarning[]
  /** Parts Railway didn't share just now. */
  missing: Array<"usage" | "charts">
  checkedAt: string
}

/** Railway's own pages, for the things Ascrivia can't do for the owner: plans, the card and credit, the spending limit. */
export interface RailwayPages {
  usage: string
  billing: string
  upgrade: string
  plans: string
  /** The project's page, with every service in it. Null without Railway's ids. */
  project: string | null
  /** The project's Settings → Tokens page, where a project token is made. Null without Railway's ids. */
  tokens: string | null
}

export const RAILWAY_PAGES = {
  usage: "https://railway.com/workspace/usage",
  billing: "https://railway.com/workspace/billing",
  upgrade: "https://railway.com/workspace/upgrade",
  plans: "https://railway.com/workspace/plans",
} as const

const DAY_MS = 24 * 60 * 60_000
/** The week's charts: a point every three hours. */
export const STEP_SECONDS = 3 * 60 * 60
/** A rate from less than this much use isn't worth a forecast. */
const MIN_RATE_MS = 60 * 60_000

export const priced = (rows: Array<{ measurement: Billed; value: number }>) => rows.reduce((sum, row) => sum + (RATES[row.measurement] ?? 0) * row.value, 0)
const cents = (n: number) => Math.round(n * 100) / 100
export const money = (n: number) => `$${n.toFixed(2)}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/** The calendar month `now` is in, in UTC. */
export function monthOf(now: Date): { start: string; end: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  return { start: start.toISOString(), end: end.toISOString() }
}

export const planOf = (plan: string | null | undefined): RailwayPlan | null => {
  const name = (plan ?? "").toLowerCase()
  return name in RAILWAY_PLANS ? (name as RailwayPlan) : null
}

export interface ReadWindows {
  period: { start: string; end: string }
  /** The last day, or since the project was made when that's sooner. */
  rateFrom: Date
  /** Whether the last day holds enough use to price a day by. */
  wantsRate: boolean
  /** On a trial made before this month: the credit is spent from then, in a usage call of its own. */
  trialFrom: Date | null
}

/** Which stretches of usage to ask Railway for. */
export function readWindows(project: { plan: string | null; createdAt: string | null }, now: Date): ReadWindows {
  const plan = planOf(project.plan)
  const period = monthOf(now)
  const created = project.createdAt ? Date.parse(project.createdAt) : Number.NaN
  const rateFrom = new Date(Math.max(now.getTime() - DAY_MS, Number.isNaN(created) ? 0 : created))
  return {
    period,
    rateFrom,
    wantsRate: now.getTime() - rateFrom.getTime() >= MIN_RATE_MS,
    trialFrom: plan === "trial" && !Number.isNaN(created) && created < Date.parse(period.start) ? new Date(created) : null,
  }
}

export interface HostingReads {
  now: Date
  project: { name: string; plan: string | null; createdAt: string | null; services: { id: string; name: string }[] }
  windows: ReadWindows
  /** This month so far. */
  usage: UsageRow[] | null
  /** The last day. */
  recent: UsageRow[] | null
  /** Since the trial began, when that was before this month. */
  sinceMade: UsageRow[] | null
  metrics: MetricSeries[] | null
  volumes: VolumeSize[] | null
}

/** Everything Railway shared, turned into what the screen shows. Whatever Railway didn't share is left out and named in `missing`. */
export function assembleOverview(reads: HostingReads): HostingOverview {
  const { now, project, windows, usage, recent, sinceMade, metrics, volumes } = reads
  const plan = planOf(project.plan)
  const { period, rateFrom, trialFrom } = windows
  const created = project.createdAt ? Date.parse(project.createdAt) : Number.NaN
  const names = new Map(project.services.map((service) => [service.id, service.name]))

  const services = new Map<string, HostingService>()
  for (const row of usage ?? []) {
    const id = row.serviceId ?? "other"
    const service = services.get(id) ?? { id, name: names.get(id) ?? "Other", cost: 0 }
    service.cost += (RATES[row.measurement] ?? 0) * row.value
    services.set(id, service)
  }

  const points = new Map<number, { memory: number; cpu: number }>()
  for (const series of metrics ?? []) {
    // A series without a service (one that's gone) is all zeros.
    if (!series.serviceId) continue
    for (const { ts, value } of series.values) {
      const at = Math.round(ts / STEP_SECONDS) * STEP_SECONDS
      const point = points.get(at) ?? { memory: 0, cpu: 0 }
      if (series.measurement === "MEMORY_USAGE_GB") point.memory += value
      else point.cpu += value
      points.set(at, point)
    }
  }

  const cost = usage ? priced(usage) : 0
  const perDay = recent ? priced(recent) / ((now.getTime() - rateFrom.getTime()) / DAY_MS) : null
  const forecast = usage && perDay !== null ? cost + perDay * ((Date.parse(period.end) - now.getTime()) / DAY_MS) : null
  const spentOnTrial = trialFrom ? (sinceMade ? priced(sinceMade) : null) : usage ? cost : null

  const overview: Omit<HostingOverview, "warnings"> = {
    projectName: project.name,
    plan,
    period,
    project: usage
      ? {
          cost: cents(cost),
          perDay: perDay === null ? null : cents(perDay),
          forecast: forecast === null ? null : cents(forecast),
          services: [...services.values()]
            .map((service) => ({ ...service, cost: cents(service.cost) }))
            .filter((service) => service.cost > 0)
            .sort((left, right) => right.cost - left.cost),
        }
      : null,
    trial:
      plan === "trial" && !Number.isNaN(created) && spentOnTrial !== null
        ? { daysLeft: Math.max(0, Math.ceil(RAILWAY_TRIAL.days - (now.getTime() - created) / DAY_MS)), creditLeft: cents(Math.max(0, RAILWAY_TRIAL.credit - spentOnTrial)) }
        : null,
    disks: (volumes ?? []).map((volume) => ({
      service: names.get(volume.serviceId ?? "") ?? "Volume",
      usedGb: Math.round(volume.usedMb / 10) / 100,
      sizeGb: Math.round(volume.sizeMb / 10) / 100,
    })),
    week: [...points.entries()]
      .sort(([left], [right]) => left - right)
      .map(([at, point]) => ({ at: new Date(at * 1000).toISOString(), memory: Math.round(point.memory * 1000) / 1000, cpu: Math.round(point.cpu * 1000) / 1000 })),
    missing: [...(usage ? [] : ["usage" as const]), ...(metrics ? [] : ["charts" as const])],
    checkedAt: now.toISOString(),
  }
  return { ...overview, warnings: hostingWarnings(overview) }
}

/** What a volume is called on the screen: the database's is the circle's writing. */
export const diskName = (service: string) => (service === "db" ? "Your writing’s storage" : `${serviceLabel(service)} storage`)

/** What needs doing before Railway stops the circle or bills more than the plan includes, most urgent first. */
export function hostingWarnings(o: Omit<HostingOverview, "warnings">): HostingWarning[] {
  const warnings: HostingWarning[] = []
  const period = o.period.start.slice(0, 7)
  const { plan, trial } = o
  const perDay = o.project?.perDay ?? null

  if (trial) {
    const left = trial.daysLeft
    if (left <= 7) {
      const step = left <= 1 ? 1 : left <= 3 ? 3 : 7
      const when = left <= 0 ? "ends today" : `ends in about ${plural(left, "day")}`
      warnings.push({
        key: `trial-${step}`,
        level: left <= 3 ? "urgent" : "warning",
        title: `Your Railway trial ${when}`,
        body: "The circle stops when it does, and Railway doesn’t choose a plan for you. To keep it running, choose Free ($5 of usage a month, no card) or Hobby ($5 a month, for your own address and more room) on Railway.",
        note: `says Railway’s trial ${when}. Choose a plan to keep the circle running.`,
        action: "upgrade",
      })
    }
    const days = perDay ? Math.floor(trial.creditLeft / perDay) : null
    if (trial.creditLeft <= 1 || (days !== null && days <= 3 && days < left)) {
      warnings.push({
        key: "trial-credit",
        level: "urgent",
        title: "Your Railway trial credit is almost used up",
        body: `About ${money(trial.creditLeft)} of the $5 is left${days === null ? "" : days <= 0 ? ", less than a day at this rate" : `, about ${plural(days, "day")} at this rate`}. The circle stops when it runs out, so choose Free or Hobby on Railway before then.`,
        note: "says Railway’s trial credit is almost used up. Choose a plan to keep the circle running.",
        action: "upgrade",
      })
    }
  }

  const forecast = o.project?.forecast ?? null
  // Free covers a quiet circle, but Railway stops it when a month uses up what Free includes.
  if (plan === "free" && forecast !== null && forecast >= RAILWAY_PLANS.free.included) {
    const { included } = RAILWAY_PLANS.free
    const hobby = RAILWAY_PLANS.hobby
    warnings.push({
      key: `free-over:${period}`,
      level: "warning",
      title: `About ${money(forecast)} of Railway usage this month`,
      body: `That’s more than the ${money(included)} the Free plan includes, so Railway will stop the circle when it’s used up, until the next month starts. Nothing on its disk is lost. To keep it running, move to Hobby: ${money(hobby.price)} a month, plus any usage over the ${money(hobby.included)} it includes.`,
      note: `is on track to use about ${money(forecast)} on Railway this month, more than the Free plan’s ${money(included)}, and Railway stops it when that runs out. Choose a plan.`,
      action: "upgrade",
    })
  }
  if ((plan === "hobby" || plan === "pro") && forecast !== null) {
    const { name, price, included } = RAILWAY_PLANS[plan]
    const over = forecast - included
    if (over >= 0.5) {
      warnings.push({
        key: `over:${period}`,
        level: "warning",
        title: `About ${money(forecast)} of Railway usage this month`,
        body: `That’s ${money(over)} more than the ${money(included)} ${name} includes, so Railway adds about ${money(over)} to the ${money(price)} plan. The rest of this page shows what’s using it.`,
        note: `is on track to use about ${money(forecast)} on Railway this month, ${money(over)} more than the plan includes.`,
        action: null,
      })
    }
  }

  for (const disk of o.disks) {
    const full = disk.sizeGb > 0 ? disk.usedGb / disk.sizeGb : 0
    if (full < 0.85) continue
    const percent = Math.floor(full * 100)
    warnings.push({
      key: `disk:${disk.service}:${full >= 0.95 ? 95 : 85}`,
      level: full >= 0.95 ? "urgent" : "warning",
      title: `${diskName(disk.service)} is ${percent}% full`,
      body: `${disk.usedGb} of ${disk.sizeGb} GB is used. When it’s full, the circle can’t save anything new there. Make the volume on the ${disk.service} service bigger in Railway. Each plan has a ceiling: 0.5 GB on the trial and Free plans, 5 GB on Hobby, and 1 TB on Pro.`,
      note: `says its storage is ${percent}% full. Make the volume bigger on Railway so nothing stops saving.`,
      action: "project",
    })
  }

  return warnings.sort((left, right) => (left.level === right.level ? 0 : left.level === "urgent" ? -1 : 1))
}

/** Railway stopped accepting the circle's sign-in: nothing else can be checked until the owner connects again. */
export const LAPSED_WARNING: HostingWarning = {
  key: "lapsed",
  level: "urgent",
  title: "The circle lost its Railway connection",
  body: "Connect Railway again, so the circle can show what it costs and warn you before your Railway trial runs out or the bill goes over your plan.",
  note: "lost its connection to Railway, so it can’t warn you about costs. Connect Railway again in Usage.",
  action: null,
}

/* ---------- without Railway ------------------------------------------------------------------ */

export interface RoughEstimate {
  /** Dollars a month, about. */
  monthly: number
  /** A range to say it as: whole dollars. */
  low: number
  high: number
}

// What the database and sign-in services typically hold in memory when the circle is quiet (Crewtavo
// measured the same two images idle: about 0.15 and 0.03 GB), and the processor the three use between
// them. Railway bills memory held, page cache included.
const IDLE_DATABASE_GB = 0.15
const IDLE_SIGN_IN_GB = 0.03
const IDLE_CPU = 0.01
const GIB = 1024 ** 3

/**
 * A rough monthly cost for a circle on Railway that hasn't connected it, from what the app itself can
 * see: how much memory it holds, how big the database is, and typical amounts for the other two
 * services. Labelled as rough wherever it's shown: Railway's own numbers replace it once connected.
 */
export function roughMonthlyEstimate(measured: { appMemoryBytes: number; databaseBytes: number }): RoughEstimate {
  const memoryGb = measured.appMemoryBytes / GIB + IDLE_DATABASE_GB + IDLE_SIGN_IN_GB
  const monthly =
    memoryGb * RATES.MEMORY_USAGE_GB * 43_200 + IDLE_CPU * RATES.CPU_USAGE * 43_200 + (measured.databaseBytes / GIB) * RATES.DISK_USAGE_GB * 43_200
  return { monthly: cents(monthly), low: Math.max(1, Math.floor(monthly * 0.8)), high: Math.max(2, Math.ceil(monthly * 1.35)) }
}

/* ---------- splitting it between the writers ---------------------------------------------------- */

export interface ProjectedBill {
  /** What Railway bills the owner for the month at the current pace: the plan's price plus usage over what it includes. */
  amount: number
  plan: RailwayPlan
  /** The circle isn't on this plan yet (it's on the trial): this is what Hobby would come to. */
  assumed: boolean
}

/**
 * The month's bill at the current pace, for splitting between the writers. Hobby and Pro charge their price
 * plus whatever usage goes over what they include; a circle on the trial has nothing to pay yet, so what
 * Hobby would come to is worked out, said to be assumed. Null when there's no usage to go by, and on the
 * Free plan, which Railway never bills (it stops the circle instead).
 */
export function projectedBill(o: Pick<HostingOverview, "plan" | "project">): ProjectedBill | null {
  if (!o.project || o.plan === "free") return null
  const usage = o.project.forecast ?? o.project.cost
  const assumed = o.plan !== "hobby" && o.plan !== "pro"
  const plan: RailwayPlan = assumed ? "hobby" : (o.plan as RailwayPlan)
  const { price, included } = RAILWAY_PLANS[plan]
  return { amount: cents(price + Math.max(0, usage - included)), plan, assumed }
}

/**
 * What a rough estimate would come to on the Hobby plan: the plan's price plus any usage over what it
 * includes, at the low and the high end of the guess. (On the Free plan it's nothing while it fits.)
 */
export function estimatedBillRange(estimate: Pick<RoughEstimate, "low" | "high">): { low: number; high: number } {
  const { price, included } = RAILWAY_PLANS.hobby
  const bill = (usage: number) => price + Math.max(0, usage - included)
  return { low: bill(estimate.low), high: bill(estimate.high) }
}
