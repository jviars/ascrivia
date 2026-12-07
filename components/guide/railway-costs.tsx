"use client"

// "How paying for your circle works", for a circle on Railway: what the owner pays Railway and when, in the
// order an owner needs it (lib/getting-started.ts has the words). Three places show it: a dialog from the
// desk's Getting started list, a panel at the top of Settings → Usage (open the first time the owner visits,
// then closed, and always one press away), and a one-paragraph version for a co-owner or member there.

import { useEffect, useState } from "react"
import { ChevronDown } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { RailwayLink } from "@/components/usage/usage-bits"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useGuide } from "@/hooks/use-guide"
import { costsAsOf, costsExplainer, memberCostsParagraph, type CostsPages } from "@/lib/getting-started"
import type { UsageReport } from "@/lib/usage"
import { cn } from "@/lib/utils"

/** Railway's numbers were right when written: a line saying so, with its pricing page. */
export function CostsAsOf() {
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      {costsAsOf.text}{" "}
      <a href={costsAsOf.link.href} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-2">
        {costsAsOf.link.label}
      </a>
    </p>
  )
}

/** The seven points, numbered, each with its Railway page when there is one, and when the numbers were checked. */
export function CostsList({ circleName, pages, onUsagePage = false, className }: { circleName: string; pages?: CostsPages; onUsagePage?: boolean; className?: string }) {
  const points = costsExplainer(circleName, { pages, onUsagePage })
  return (
    <>
      <ol className={cn("m-0 flex list-none flex-col gap-4 p-0", className)}>
        {points.map((point, index) => (
          <li key={point.id} className="flex gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-primary dark:bg-primary/15"
            >
              {index + 1}
            </span>
            <div className="min-w-0 space-y-1">
              <p className="text-[15px] font-semibold leading-snug">{point.title}</p>
              <p className="text-sm leading-relaxed text-muted-foreground">{point.body}</p>
              {point.link ? (
                <div className="pt-1">
                  <RailwayLink href={point.link.href} size="sm">
                    {point.link.label}
                  </RailwayLink>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <CostsAsOf />
    </>
  )
}

/** The explainer in a dialog, opened from the desk. "Got it" says the owner has read it, which ticks the step. */
export function CostsDialog({ open, onOpenChange, circleName, pages, onGotIt }: { open: boolean; onOpenChange: (open: boolean) => void; circleName: string; pages?: CostsPages; onGotIt: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-serif text-2xl font-medium">How paying for your circle works</DialogTitle>
          <DialogDescription>Railway runs {circleName}, and Railway is who you pay. Here’s what that means, in the order it happens.</DialogDescription>
        </DialogHeader>
        <CostsList circleName={circleName} pages={pages} />
        <DialogFooter>
          <Button
            className="min-h-11"
            onClick={() => {
              onGotIt()
              onOpenChange(false)
            }}
          >
            Got it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The owner's panel at the top of Settings → Usage. It opens by itself the first time they visit, and the
 * server remembers that, so afterwards it stays closed until they open it.
 */
function OwnerCosts({ report }: { report: UsageReport }) {
  const guide = useGuide()
  const [open, setOpen] = useState(false)
  const reply = guide.reply
  const alreadySeen = reply ? reply.marks.includes("usage") : null
  const { mark } = guide

  // The first visit: open it, and remember that it has been shown.
  useEffect(() => {
    if (alreadySeen !== false) return
    setOpen(true)
    void mark(["usage"])
  }, [alreadySeen, mark])

  const read = Boolean(reply && (reply.marks.includes("costs") || reply.facts.railwayConnected))

  return (
    <Panel className="p-0 sm:p-0">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex min-h-14 w-full items-center justify-between gap-3 rounded-[20px] px-5 py-3 text-left sm:px-6">
          <span className="font-serif text-xl font-medium">How paying for your circle works</span>
          <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-4 border-t border-border/70 px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
            <CostsList circleName={report.circle.name} pages={report.pages ?? undefined} onUsagePage />
            {reply && !read ? (
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => {
                  void mark(["costs"])
                  setOpen(false)
                }}
              >
                Got it
              </Button>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Panel>
  )
}

/** What a co-owner or member reads at the top of Settings → Usage: who pays, in a paragraph. */
function OthersCosts({ report }: { report: UsageReport }) {
  return (
    <Panel className="space-y-2">
      <h3 className="font-serif text-xl font-medium">How paying for your circle works</h3>
      <p className="text-sm leading-relaxed text-muted-foreground">{memberCostsParagraph(report.circle.name, report.circle.owner)}</p>
    </Panel>
  )
}

/** The top of Settings → Usage on Railway: the full explainer for the owner, a paragraph for everyone else. Nothing elsewhere. */
export function UsageCosts({ report }: { report: UsageReport }) {
  if (report.platform !== "railway") return null
  return report.role === "owner" ? <OwnerCosts report={report} /> : <OthersCosts report={report} />
}
