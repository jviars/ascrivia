"use client"

import Link from "next/link"
import type { LibraryTab } from "@/lib/library-view"
import { cn } from "@/lib/utils"

// The Library's tabs: every book, the ones the reader is reading, wants to read or has finished, and the
// circle's book clubs (/library/clubs), and the manuscripts writers in the circle shared with them for
// notes (/shared).
export function LibraryTabs({ active, counts, sharedCount }: { active: LibraryTab | "clubs" | "shared"; counts?: Partial<Record<LibraryTab, number>>; sharedCount?: number }) {
  const tabs: { id: LibraryTab | "clubs" | "shared"; href: string; label: string; short: string; count?: number; badge?: boolean }[] = [
    { id: "all", href: "/library", label: "All books", short: "All" },
    { id: "reading", href: "/library?tab=reading", label: "Reading", short: "Reading", count: counts?.reading },
    { id: "want", href: "/library?tab=want", label: "Want to read", short: "Want to read", count: counts?.want },
    { id: "finished", href: "/library?tab=finished", label: "Finished", short: "Finished" },
    { id: "clubs", href: "/library/clubs", label: "Book clubs", short: "Clubs" },
    { id: "shared", href: "/shared", label: "Shared with you", short: "Shared", count: sharedCount, badge: true },
  ]
  return (
    <nav aria-label="Library" className="mb-6 flex gap-0.5 overflow-x-auto overflow-y-hidden border-b border-border [scrollbar-width:none] sm:gap-1 [&::-webkit-scrollbar]:hidden">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={active === tab.id ? "page" : undefined}
          className={cn(
            "inline-flex min-h-12 shrink-0 items-center gap-2 whitespace-nowrap px-2.5 text-[14px] transition-colors sm:px-3.5 sm:text-[15px]",
            active === tab.id ? "font-semibold text-foreground shadow-[inset_0_-2px_0_hsl(var(--primary))]" : "font-medium text-muted-foreground hover:text-foreground",
          )}
        >
          <span className="sm:hidden">{tab.short}</span>
          <span className="hidden sm:inline">{tab.label}</span>
          {tab.count ? (
            tab.badge ? (
              <span className="rounded-full bg-primary px-2 py-0.5 text-[11.5px] font-bold text-primary-foreground">{tab.count}</span>
            ) : (
              <span className="text-[13px] font-medium text-muted-foreground">{tab.count}</span>
            )
          ) : null}
        </Link>
      ))}
    </nav>
  )
}
