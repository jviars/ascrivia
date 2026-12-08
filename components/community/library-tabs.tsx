"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"

// The Library's shelves: manuscripts shared with you for notes, the books writers in the circle have
// published, the classics anyone can read, and the EPUBs and PDFs the reader added for themselves.
export function LibraryTabs({ sharedCount }: { sharedCount?: number }) {
  const pathname = usePathname() ?? ""
  const tabs = [
    { href: "/shared", label: "Shared with you", short: "Shared", count: sharedCount },
    { href: "/library", label: "Published books", short: "Published" },
    { href: "/library/classics", label: "Classics", short: "Classics" },
    { href: "/library/yours", label: "Your books", short: "Yours" },
  ]
  return (
    <nav aria-label="Library shelves" className="mb-7 flex gap-0.5 overflow-x-auto overflow-y-hidden border-b border-border [scrollbar-width:none] sm:gap-1 [&::-webkit-scrollbar]:hidden">
      {tabs.map((tab) => {
        const active = pathname === tab.href
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-12 shrink-0 items-center gap-2 whitespace-nowrap px-2.5 text-[14px] transition-colors sm:px-3.5 sm:text-[15px]",
              active ? "font-semibold text-foreground shadow-[inset_0_-2px_0_hsl(var(--primary))]" : "font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="sm:hidden">{tab.short}</span>
            <span className="hidden sm:inline">{tab.label}</span>
            {tab.count ? (
              <span className="rounded-full bg-primary px-2 py-0.5 text-[11.5px] font-bold text-primary-foreground">{tab.count}</span>
            ) : null}
          </Link>
        )
      })}
    </nav>
  )
}
