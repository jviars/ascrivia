import type { Metadata } from "next"
import Link from "next/link"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { Lucy } from "@/components/lucy/lucy"

export const metadata: Metadata = { title: "Page not found" }

// Any address the circle doesn't have. Pages that look things up (books, profiles, threads) say what's
// missing themselves; this is for mistyped or old links.
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="mx-auto flex h-20 w-full max-w-[1240px] items-center px-4 sm:px-8">
        <Link href="/" className="text-xl" aria-label="Ascrivia home">
          <AscriviaWordmark markClassName="h-7 w-7" />
        </Link>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center gap-4 px-4 pb-24 sm:px-8">
        <Lucy pose="sit" scale={4} className="-ml-3 mb-1" />
        <p className="text-sm font-semibold uppercase tracking-[0.12em] text-primary">Page not found</p>
        <h1 className="font-serif text-[2.6rem] font-medium leading-[1.05] tracking-[-0.015em]">This page isn’t in the binder.</h1>
        <p className="text-[15px] text-muted-foreground">The link may be mistyped, or the page has moved. Here are some ways back.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link
            href="/home"
            className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Go to your desk
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold shadow-[inset_0_0_0_1px_hsl(var(--input))] hover:bg-secondary"
          >
            Back to the start
          </Link>
        </div>
      </main>
    </div>
  )
}
