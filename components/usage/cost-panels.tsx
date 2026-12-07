"use client"

// The parts of Settings → Usage that are about money, drawn from what Railway says (lib/hosting.ts works
// the numbers out): warnings first, each with the Railway page that fixes it; what the circle costs this
// month and how that splits between the writers; what each part of it uses; the last week's memory and
// processor; and the plan, with Railway's pages for changing it, paying and setting a spending limit.
// Railway takes payments and changes plans itself, so those open Railway's pages.

import { Panel } from "@/components/community/community-shell"
import { CostsAsOf } from "@/components/guide/railway-costs"
import { UsageMeter } from "@/components/lamplight"
import { clockTime, gigabytes, meterSentence, monthDay, plural, sparkSentence, usd } from "@/components/usage/format"
import { Bar, Callout, RailwayLink, Sparkline } from "@/components/usage/usage-bits"
import { Button } from "@/components/ui/button"
import { projectedBill, RAILWAY_PLANS, RAILWAY_TRIAL, serviceLabel, type HostingOverview, type HostingWarning } from "@/lib/hosting"
import type { UsageReport } from "@/lib/usage"
import { cn } from "@/lib/utils"

const ACTIONS: Record<NonNullable<HostingWarning["action"]>, string> = {
  upgrade: "Choose a plan on Railway",
  project: "Open Railway",
}

/** Whether any warning offers a button, which then is the screen's one terracotta button. */
export const warningsOfferAButton = (report: UsageReport) => (report.hosting?.warnings ?? []).some((warning) => warning.action !== null)

/** What needs doing, most urgent first, each with the button that does it. Nothing when all is well. */
export function Warnings({ report }: { report: UsageReport }) {
  const { railway, hosting, pages } = report
  const lost = railway?.state === "lost"
  const owner = report.role === "owner"
  let primaryTaken = false
  return (
    <>
      {lost ? (
        <Callout
          tone="urgent"
          title="The circle lost its Railway connection"
          actions={
            owner ? (
              <Button variant="outline" className="min-h-11" asChild>
                <a href="#connect-railway">Connect Railway again</a>
              </Button>
            ) : null
          }
        >
          {railway?.error}
          {owner ? null : <> Ask {report.circle.owner ?? "the circle’s owner"} to connect it again.</>}
        </Callout>
      ) : null}
      {(hosting?.warnings ?? []).map((warning) => {
        const href = warning.action === "upgrade" ? pages?.upgrade : warning.action === "project" ? (pages?.project ?? "https://railway.com/dashboard") : null
        const first = !primaryTaken
        if (href) primaryTaken = true
        return (
          <Callout key={warning.key} tone={warning.level} title={warning.title} actions={href ? <RailwayLink href={href} variant={first ? "default" : "outline"}>{ACTIONS[warning.action!]}</RailwayLink> : null}>
            {warning.body}
          </Callout>
        )
      })}
    </>
  )
}

const TRIAL_CREDIT = RAILWAY_TRIAL.credit

function Legend({ spent, forecast, end, included, planName, over }: { spent: number; forecast: number | null; end: string; included: number | null; planName: string | null; over: boolean }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0 text-xs text-muted-foreground">
      <li className="flex items-center gap-1.5">
        <i aria-hidden="true" className="inline-block h-2.5 w-4 rounded-full bg-spine dark:bg-ribbon-revised" />
        So far {usd(spent)}
      </li>
      {forecast !== null ? (
        <li className="flex items-center gap-1.5">
          <i
            aria-hidden="true"
            className={cn(
              "inline-block h-2.5 w-4 rounded-full",
              over
                ? "bg-warning/40 bg-[repeating-linear-gradient(135deg,transparent_0_2px,hsl(var(--warning)/0.7)_2px_4px)]"
                : "bg-spine/20 bg-[repeating-linear-gradient(135deg,transparent_0_2px,hsl(var(--spine)/0.4)_2px_4px)] dark:bg-ribbon-revised/20 dark:bg-[repeating-linear-gradient(135deg,transparent_0_2px,hsl(var(--ribbon-revised)/0.6)_2px_4px)]",
            )}
          />
          By {monthDay(end)}, about {usd(forecast)}
        </li>
      ) : null}
      {included !== null && planName ? (
        <li className="flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-3.5 w-0.5 rounded-full bg-foreground" />
          {planName} includes {usd(included)}
        </li>
      ) : null}
    </ul>
  )
}

/** What the circle costs: this month so far, where it's heading, what the plan includes, and what that comes to for each writer. */
export function CostPanel({ report }: { report: UsageReport }) {
  const o = report.hosting
  if (!o) return null
  const plan = o.plan ? RAILWAY_PLANS[o.plan] : null
  const spent = o.project?.cost ?? 0
  const forecast = o.project?.forecast ?? null
  // The trial's credit is a one-time amount, shown with the trial below rather than as a monthly mark.
  const included = plan && o.plan !== "trial" ? plan.included : null
  const over = included !== null && forecast !== null ? forecast - included : 0
  const bill = projectedBill(o)
  const writers = Math.max(1, report.circle.writers)
  const { chipIn } = report.circle

  return (
    <Panel className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-serif text-xl font-medium">What {report.circle.name} costs</h3>
          <p className="text-sm text-muted-foreground">This month so far, since {monthDay(o.period.start)}</p>
        </div>
        {plan ? <span className="settings-badge shrink-0">{plan.name} plan</span> : null}
      </div>

      {!o.project ? (
        <p className="text-sm text-muted-foreground">Railway didn’t share this project’s usage just now. Check again in a few minutes.</p>
      ) : (
        <>
          <div className="space-y-1">
            <p className="font-serif text-[3rem] leading-none tabular-nums sm:text-[3.25rem]">{usd(spent)}</p>
            <p className="text-sm text-muted-foreground">
              so far{o.project.perDay !== null ? `, about ${usd(o.project.perDay)} a day lately` : ""}.
              {forecast !== null ? ` About ${usd(forecast)} by ${monthDay(o.period.end)} at that rate.` : ""}
            </p>
          </div>
          <div className="space-y-2.5">
            <UsageMeter used={spent} forecast={forecast} included={included} label={meterSentence(o)} />
            <Legend spent={spent} forecast={forecast} end={o.period.end} included={included} planName={plan?.name ?? null} over={over > 0} />
          </div>
        </>
      )}

      {plan && (o.plan === "hobby" || o.plan === "pro") && forecast !== null ? (
        <p className="text-sm">
          Railway’s bill for the month: the {usd(plan.price)} plan{over >= 0.01 ? `, plus about ${usd(over)} of usage over what it includes` : ", with your usage included"}.
        </p>
      ) : null}

      {o.trial ? (
        <div className="space-y-2">
          <p className="text-sm">
            Railway’s trial: about <b>{plural(o.trial.daysLeft, "day")}</b> or <b className="tabular-nums">{usd(o.trial.creditLeft)}</b> of its {usd(TRIAL_CREDIT)} credit left, whichever runs out first. The
            circle stops then, unless you choose a plan.
          </p>
          <div role="img" aria-label={`${usd(o.trial.creditLeft)} of the ${usd(TRIAL_CREDIT)} trial credit is left, and about ${plural(o.trial.daysLeft, "day")}.`}>
            <Bar fraction={o.trial.creditLeft / TRIAL_CREDIT} tone={o.trial.creditLeft <= 1 ? "urgent" : "calm"} />
          </div>
          <p className="text-xs text-muted-foreground">Counted from when the circle was set up. Railway’s dashboard has the exact figures.</p>
        </div>
      ) : null}

      <div className="space-y-2.5 border-t border-border/70 pt-4">
        {bill ? (
          <>
            <p className="text-sm">
              Split between <b>{plural(writers, "writer")}</b>, that’s about <b className="tabular-nums">{usd(bill.amount / writers)}</b> each this month.
            </p>
            <p className="text-xs text-muted-foreground">
              {bill.assumed
                ? `Nothing to pay yet. On Railway’s ${RAILWAY_PLANS[bill.plan].name} plan, this is what it would come to: ${usd(RAILWAY_PLANS[bill.plan].price)} for the plan, plus any usage over the ${usd(RAILWAY_PLANS[bill.plan].included)} it includes. On the Free plan it’s nothing while a month stays within its ${usd(RAILWAY_PLANS.free.included)}.`
                : `Railway bills ${report.circle.owner ?? "the owner"} one amount: the ${RAILWAY_PLANS[bill.plan].name} plan’s ${usd(RAILWAY_PLANS[bill.plan].price)}, plus any usage over what it includes. Divided equally, at the pace so far.`}
            </p>
          </>
        ) : o.plan === "free" ? (
          <p className="text-sm">Railway’s Free plan costs nothing while a month stays within its {usd(RAILWAY_PLANS.free.included)}, so there’s nothing to split.</p>
        ) : null}
        {chipIn ? (
          <figure className="m-0 rounded-2xl bg-overlay/5 px-4 py-3">
            <figcaption className="text-xs text-muted-foreground">How to chip in, from {report.circle.owner ?? "the owner"}</figcaption>
            <p className="mt-1 whitespace-pre-line break-words text-sm">{chipIn}</p>
          </figure>
        ) : null}
      </div>
    </Panel>
  )
}

/** What each part of the circle used so far this month, in words that don't need Railway's names. */
export function ServicesPanel({ o }: { o: HostingOverview }) {
  const services = o.project?.services ?? []
  if (services.length === 0) return null
  const most = Math.max(...services.map((service) => service.cost), 0.01)
  return (
    <Panel className="space-y-3">
      <div>
        <h3 className="font-serif text-xl font-medium">What it’s used for</h3>
        <p className="text-sm text-muted-foreground">The circle’s parts on Railway, so far this month.</p>
      </div>
      <ul className="m-0 list-none divide-y divide-border/70 p-0">
        {services.map((service) => {
          const label = serviceLabel(service.name)
          return (
            <li key={service.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3 first:pt-0 last:pb-0">
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{label}</span>
                {label !== service.name ? <span className="block text-xs text-muted-foreground">{service.name}</span> : null}
              </span>
              <span className="text-sm tabular-nums">{usd(service.cost)}</span>
              <Bar fraction={service.cost / most} className="col-span-2" />
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

/** The last 7 days of memory and processor, small. */
export function WeekPanel({ o }: { o: HostingOverview }) {
  if (o.week.length < 2) return null
  const memory = o.week.map((point) => point.memory)
  const cpu = o.week.map((point) => point.cpu)
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const processor = (n: number) => `${n.toFixed(2)} of a processor`
  return (
    <section aria-labelledby="usage-week" className="space-y-3">
      <h3 id="usage-week" className="px-1 font-serif text-xl font-medium">
        The last 7 days
      </h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Panel className="space-y-2">
          <p className="text-sm text-muted-foreground">Memory</p>
          <p className="font-serif text-3xl tabular-nums leading-tight">{gigabytes(memory[memory.length - 1])}</p>
          <Sparkline values={memory} label={sparkSentence("Memory", memory, gigabytes)} />
          <p className="text-xs text-muted-foreground">Averaged {gigabytes(average(memory))}. Railway charges $10 for each GB held for a month.</p>
        </Panel>
        <Panel className="space-y-2">
          <p className="text-sm text-muted-foreground">Processor</p>
          <p className="font-serif text-3xl tabular-nums leading-tight">{processor(cpu[cpu.length - 1])}</p>
          <Sparkline values={cpu} label={sparkSentence("Processor", cpu, processor)} />
          <p className="text-xs text-muted-foreground">Averaged {processor(average(cpu))}. Railway charges $20 for a whole processor used for a month.</p>
        </Panel>
      </div>
    </section>
  )
}

const PLAN_WORDS: Record<string, string> = {
  trial: "Railway’s free trial: 30 days or $5 of credit, whichever runs out first. When it ends the circle stops until you choose Free or Hobby, and Railway deletes a stopped trial’s data 30 days later.",
  free: "$5 of usage a month with no card, which covers a quiet circle. A month that goes past it stops the circle until the next one. The database gets 0.5 GB, there’s no address of your own, and Railway may put the circle to sleep when it’s quiet. Hobby ($5 a month) gives it up to 5 GB, your own address, and keeps it on.",
  hobby: "$5 a month, including $5 of usage. You only pay for usage above that.",
  pro: "$20 a month, including $20 of usage. You only pay for usage above that.",
}

/** The plan, with Railway's pages to change it, pay, and set a spending limit. `primary`: this screen's one terracotta button is free to use here. */
export function PlanPanel({ report, primary }: { report: UsageReport; primary: boolean }) {
  const { pages, hosting } = report
  if (!pages) return null
  const plan = hosting?.plan ?? null
  const upgradeFirst = plan === "trial"
  return (
    <Panel className="space-y-4">
      <div className="space-y-1">
        <h3 className="font-serif text-xl font-medium">Plan{plan ? `: ${RAILWAY_PLANS[plan].name}` : ""}</h3>
        {plan ? <p className="text-sm text-muted-foreground">{PLAN_WORDS[plan]}</p> : <p className="text-sm text-muted-foreground">Railway bills the owner. Its pages below are where a plan is chosen and paid for.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {upgradeFirst ? <RailwayLink href={pages.upgrade} variant={primary ? "default" : "outline"}>Choose a plan on Railway</RailwayLink> : <RailwayLink href={pages.plans}>Change plan</RailwayLink>}
        {plan !== "trial" ? <RailwayLink href={pages.billing}>Card and credit</RailwayLink> : null}
      </div>
      <div className="space-y-2 border-t border-border/70 pt-4">
        <h4 className="text-sm font-semibold">Set a spending limit</h4>
        <p className="text-sm text-muted-foreground">
          Railway can switch your projects off when a month’s usage reaches an amount you choose, so a busy month never surprises you. The least it allows is $10, and when it’s reached
          everything on your Railway account stops, including {report.circle.name}. So set it well above what the circle normally costs. On the Hobby plan, a $10 limit means at most $5 more
          than the plan’s included $5.
        </p>
        <p className="text-sm text-muted-foreground">You can also ask Railway to email you at a lower amount. That one never switches anything off.</p>
        <RailwayLink href={pages.usage}>Set a spending limit on Railway</RailwayLink>
      </div>
      <p className="text-xs text-muted-foreground">Railway takes payments and changes plans itself, so these open Railway’s pages.</p>
      <CostsAsOf />
    </Panel>
  )
}

/** The line under everything: when Railway was asked, that these are close estimates, and the buttons to ask again. */
export function checkedLine(hosting: HostingOverview | null, report: UsageReport): string {
  if (hosting) return `From Railway, ${clockTime(hosting.checkedAt)}. Ascrivia works out the cost at Railway’s prices, so these are close estimates; Railway’s bill is the final word.`
  return `Measured by the app at ${clockTime(report.checkedAt)}.`
}
