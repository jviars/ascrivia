"use client"

import { useEffect, type ReactNode } from "react"
import Link from "next/link"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { recordProblem } from "@/lib/support/report-context"

// What a page shows instead of itself when something on it breaks (app/error.tsx, app/(site)/error.tsx).
// The error goes into the recent problems a report carries, so "Report a problem" explains itself.
export function ErrorScreen({ error, retry, children }: { error: Error & { digest?: string }; retry: () => void; children?: ReactNode }) {
  useEffect(() => {
    recordProblem("error", error.message || "A page couldn't be shown.", { source: error.digest ? `server ${error.digest}` : "error boundary", stack: error.stack })
  }, [error])

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="mx-auto flex h-20 w-full max-w-[1240px] items-center px-4 sm:px-8">
        <Link href="/" className="text-xl" aria-label="Ascrivia home">
          <AscriviaWordmark markClassName="h-7 w-7" />
        </Link>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center gap-4 px-4 pb-24 sm:px-8">
        <p className="text-sm font-semibold uppercase tracking-[0.12em] text-primary">Something went wrong</p>
        <h1 className="font-serif text-[2.6rem] font-medium leading-[1.05] tracking-[-0.015em]">This page tripped over itself.</h1>
        <p className="text-[15px] text-muted-foreground">
          Your saved writing is safe. Try again, and if it keeps happening, tell us what you were doing so we can fix it.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => retry()}
            className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Try again
          </button>
          <Link href="/home" className="inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold shadow-[inset_0_0_0_1px_hsl(var(--input))] hover:bg-secondary">
            Go to your desk
          </Link>
          {children}
        </div>
        {error.digest ? <p className="text-xs text-muted-foreground">Reference: {error.digest}</p> : null}
      </main>
    </div>
  )
}
