"use client"

// Settings → Usage, for everyone in the circle: what the circle costs to run and how much room it takes, and
// each writer's own share. Railway runs the circle and bills its owner, so the cost comes from Railway once
// the owner connects it (Settings → Usage has the button); until then, and everywhere that isn't Railway, the
// app measures what it can itself. Everyone sees the cost: in a circle that chips in together, the bill is
// everyone's business. Connecting and removing Railway are the owner's; the owner and co-owners also see
// every writer's share. On Railway it opens with "How paying for your circle works" (components/guide):
// the whole explainer for the owner, open the first time they visit, and a paragraph for everyone else.
// Warnings come next, each with the button that fixes it, and the owner and co-owners get the same ones
// from Lucy (lib/server/hosting.ts).

import { useCallback, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { RefreshCw } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { UsageCosts } from "@/components/guide/railway-costs"
import { ConnectRailway, RemoveAccess } from "@/components/usage/connect-railway"
import { checkedLine, CostPanel, PlanPanel, ServicesPanel, Warnings, warningsOfferAButton, WeekPanel } from "@/components/usage/cost-panels"
import { usd, usdWhole } from "@/components/usage/format"
import { MembersPanel, SharePanel, StoragePanel } from "@/components/usage/room-panels"
import { RailwayLink } from "@/components/usage/usage-bits"
import { Button } from "@/components/ui/button"
import { getUsage } from "@/lib/auth/circle-settings"
import { estimatedBillRange, RAILWAY_PLANS } from "@/lib/hosting"
import { notifyFailure, notifyInfo, notifySuccess } from "@/lib/notify"
import type { UsageReport } from "@/lib/usage"

const RETURNS: Record<string, string> = {
  expired: "The Railway sign-in took too long, so it didn’t finish. Try connecting again.",
  cancelled: "Railway wasn’t connected: the sign-in was cancelled.",
  error: "Railway couldn’t be connected. The reason is below.",
}

/** Where the circle runs when it isn't Railway: said plainly, with the numbers the app can still measure. */
function ElsewherePanel({ report }: { report: UsageReport }) {
  const where = report.platform === "compose" ? "with docker compose" : "on a server of its own"
  return (
    <Panel className="space-y-2">
      <h3 className="font-serif text-xl font-medium">What {report.circle.name} costs</h3>
      <p className="text-sm text-muted-foreground">
        This circle runs {where}, not on Railway, so what it costs depends on where you host it: your own computer, or a hosting company’s bill. Ascrivia can’t see that bill. Below is how much room
        the circle takes and the memory the app holds, which is what a host charges for.
      </p>
      {report.circle.chipIn ? (
        <figure className="m-0 mt-2 rounded-2xl bg-overlay/5 px-4 py-3">
          <figcaption className="text-xs text-muted-foreground">How to chip in, from {report.circle.owner ?? "the owner"}</figcaption>
          <p className="mt-1 whitespace-pre-line break-words text-sm">{report.circle.chipIn}</p>
        </figure>
      ) : null}
    </Panel>
  )
}

/** A guess at the cost, for a circle on Railway that hasn't connected it, said to be a guess. */
function EstimatePanel({ report }: { report: UsageReport }) {
  const estimate = report.estimate
  if (!estimate) return null
  const bill = estimatedBillRange(estimate)
  const writers = Math.max(1, report.circle.writers)
  return (
    <Panel className="space-y-2">
      <h3 className="font-serif text-xl font-medium">A rough guess</h3>
      <p className="text-sm">
        The circle probably uses <b className="tabular-nums">{usdWhole(estimate.low)} to {usdWhole(estimate.high)}</b> of Railway usage a month. It’s a guess from the memory the app holds right now and typical amounts for the
        database and sign-in, so it’s only roughly right.
      </p>
      <p className="text-sm text-muted-foreground">
        {estimate.high <= RAILWAY_PLANS.free.included ? "Railway’s Free plan, with $5 of usage a month, would cover that. " : ""}
        Railway’s Hobby plan is $5 a month and includes $5 of usage, so on Hobby a circle this size pays about {usdWhole(bill.low)}{bill.high > bill.low ? ` to ${usdWhole(bill.high)}` : ""} a month. Split between {writers}{" "}
        {writers === 1 ? "writer" : "writers"}, that’s roughly {usd(bill.low / writers)}{bill.high > bill.low ? ` to ${usd(bill.high / writers)}` : ""} each. Connect Railway for the real numbers.
      </p>
      {report.circle.chipIn ? (
        <figure className="m-0 mt-2 rounded-2xl bg-overlay/5 px-4 py-3">
          <figcaption className="text-xs text-muted-foreground">How to chip in, from {report.circle.owner ?? "the owner"}</figcaption>
          <p className="mt-1 whitespace-pre-line break-words text-sm">{report.circle.chipIn}</p>
        </figure>
      ) : null}
    </Panel>
  )
}

function Loading() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <div className="h-48 animate-pulse rounded-2xl bg-overlay/5" />
      <div className="h-32 animate-pulse rounded-2xl bg-overlay/5" />
      <div className="h-40 animate-pulse rounded-2xl bg-overlay/5" />
    </div>
  )
}

export default function UsageSection() {
  const router = useRouter()
  const params = useSearchParams()
  // undefined while it loads, null if the server couldn't say.
  const [report, setReport] = useState<UsageReport | null | undefined>(undefined)
  const [problem, setProblem] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  const load = useCallback(async (fresh: boolean) => {
    if (fresh) setChecking(true)
    try {
      const { report: next } = await getUsage(fresh)
      setReport(next)
      setProblem(null)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn’t read the usage just now.")
      // A page already on screen stays there; a failed first load has nothing to show but the words.
      setReport((current) => (current === undefined ? null : current))
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  // Back from Railway's consent screen (?railway=connected, expired, cancelled or error): say how it went, then tidy the address bar.
  const result = params.get("railway")
  useEffect(() => {
    if (!result) return
    if (result === "connected") notifySuccess("Connected to Railway. The circle can now show what it costs, and Lucy will warn you before it stops.")
    else if (result === "error") notifyFailure(new Error(RETURNS.error))
    else notifyInfo(RETURNS[result] ?? RETURNS.error)
    router.replace("/settings?tab=usage", { scroll: false })
  }, [result, router])

  if (report === undefined) return <Loading />
  if (report === null) {
    return (
      <Panel className="space-y-3">
        <p role="alert" className="text-sm text-destructive-text">
          {problem ?? "Couldn’t read the usage just now."}
        </p>
        <Button variant="outline" className="min-h-11" onClick={() => void load(false)}>
          Try again
        </Button>
      </Panel>
    )
  }

  const { hosting, railway } = report
  const onRailway = report.platform === "railway"
  const showCosts = Boolean(hosting)
  const connected = railway?.state === "connected"

  return (
    <div className="space-y-6">
      <UsageCosts report={report} />
      <Warnings report={report} />

      {!onRailway ? <ElsewherePanel report={report} /> : null}
      {showCosts ? <CostPanel report={report} /> : null}
      {onRailway && connected && !hosting ? (
        <Panel className="space-y-2">
          <h3 className="font-serif text-xl font-medium">What {report.circle.name} costs</h3>
          <p role="status" className="text-sm text-muted-foreground">
            {report.hostingProblem ?? "Railway didn’t answer just now."} Check again in a few minutes.
          </p>
        </Panel>
      ) : null}
      {onRailway && !connected ? (
        <div id="connect-railway" className="scroll-mt-24">
          <ConnectRailway report={report} onChanged={() => void load(false)} />
        </div>
      ) : null}
      {onRailway && !hosting ? <EstimatePanel report={report} /> : null}

      {hosting ? <ServicesPanel o={hosting} /> : null}
      {hosting ? <WeekPanel o={hosting} /> : null}

      <StoragePanel report={report} onChanged={() => void load(false)} />
      <SharePanel report={report} />
      <MembersPanel report={report} />
      {onRailway ? <PlanPanel report={report} primary={!warningsOfferAButton(report) && connected} /> : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
        <p className="min-w-0 flex-1 basis-64">{checkedLine(hosting, report)}</p>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" className="min-h-11" disabled={checking} onClick={() => void load(true)}>
            <RefreshCw className={checking ? "animate-spin" : undefined} aria-hidden="true" />
            {checking ? "Checking…" : "Check again"}
          </Button>
          {report.pages ? (
            <RailwayLink href={report.pages.usage} variant="ghost" size="sm">
              Railway’s usage page
            </RailwayLink>
          ) : null}
          {report.role === "owner" && connected ? <RemoveAccess onRemoved={() => void load(false)} /> : null}
        </div>
      </div>
      {problem ? (
        <p role="alert" className="px-1 text-sm text-destructive-text">
          {problem}
        </p>
      ) : null}
    </div>
  )
}
