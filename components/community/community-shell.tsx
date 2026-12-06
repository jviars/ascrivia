"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { Megaphone, PartyPopper, TriangleAlert, X } from "lucide-react"
import { AppSpine, AppSpineBar } from "@/components/app-spine"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { useSession } from "@/components/account/session-provider"
import { SignInLinks } from "@/components/community/account-menu"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { cn } from "@/lib/utils"

const DISMISSED_KEY = "ascrivia:dismissed-announcement"

const readDismissed = () => {
  try {
    return window.localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

// What the circle's owner wants everyone to know, set from Settings → Circle. Dismissing it hides this
// announcement on this device; a new one shows again.
export function SiteAnnouncementBanner() {
  const { data } = useCloudQuery(() => getCommunity().getSiteInfo(), [], { collections: ["siteSettings"] })
  const [dismissed, setDismissed] = useState<string | null>(null)
  useEffect(() => setDismissed(readDismissed()), [])
  const announcement = data?.announcement
  if (!announcement || dismissed === announcement.id) return null
  const Icon = announcement.tone === "warning" ? TriangleAlert : announcement.tone === "celebrate" ? PartyPopper : Megaphone
  return (
    <div
      role="status"
      className={cn(
        "mb-6 flex items-start gap-3 rounded-2xl px-4 py-3 text-sm shadow-[0_0_0_1px_hsl(var(--border))]",
        announcement.tone === "warning" ? "bg-ribbon-draft/15" : announcement.tone === "celebrate" ? "bg-ribbon-revised/15" : "bg-brand-soft/60 dark:bg-primary/10",
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        {announcement.text}
        {announcement.link ? (
          <>
            {" "}
            <Link href={announcement.link} className="font-semibold underline-offset-2 hover:underline">
              Take a look
            </Link>
          </>
        ) : null}
      </p>
      <button
        type="button"
        className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
        aria-label="Dismiss announcement"
        onClick={() => {
          try {
            window.localStorage.setItem(DISMISSED_KEY, announcement.id)
          } catch {
            // Private windows can refuse storage; it just shows again next time.
          }
          setDismissed(announcement.id)
        }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

// Signed-in pages hang off the bookcloth spine, under the owner's announcement; someone opening an invite
// before signing in gets a light header, and the announcement stays for the circle's members.
export function CommunityShell({ children }: { children: ReactNode }) {
  const { user, status } = useSession()
  const signedIn = status === "signed-in" && Boolean(user)

  if (signedIn) {
    return (
      <div className="flex min-h-dvh bg-background">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-24 focus:top-3 focus:z-50 focus:rounded-full focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:shadow-lg"
        >
          Skip to content
        </a>
        <AppSpine className="hidden md:flex" />
        <main id="main" className="min-w-0 flex-1 pb-28 md:pb-0">
          <div className="mx-auto w-full max-w-[1240px] px-4 pb-16 pt-7 sm:px-8 sm:pt-10 lg:px-10">
            <SiteAnnouncementBanner />
            {children}
          </div>
        </main>
        <AppSpineBar className="md:hidden" />
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex h-20 w-full max-w-[1240px] items-center justify-between gap-3 px-4 sm:px-8">
        <Link href="/" className="shrink-0 text-xl" aria-label="Ascrivia">
          <AscriviaWordmark markClassName="h-7 w-7" />
        </Link>
        {status === "loading" ? null : (
          <div className="flex items-center gap-2">
            <SignInLinks />
          </div>
        )}
      </header>
      <main id="main" className="mx-auto w-full max-w-[1240px] px-4 pb-16 pt-4 sm:px-8">
        {children}
      </main>
    </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  eyebrow?: ReactNode
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1 text-sm text-muted-foreground">{eyebrow}</div> : null}
        <h1 className="font-serif text-[2.4rem] font-medium leading-[1.05] tracking-[-0.015em] sm:text-[2.75rem]">{title}</h1>
        {description ? <div className="mt-2 max-w-2xl text-[15px] text-muted-foreground">{description}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section className={cn("rounded-[20px] border border-border/80 bg-card p-5 shadow-[0_1px_0_rgb(60_40_20/0.04)] sm:p-6", className)}>
      {children}
    </section>
  )
}

// A section title inside a page: Newsreader, with an optional link or action on the right.
export function SectionTitle({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("mb-4 flex items-baseline justify-between gap-3", className)}>
      <h2 className="font-serif text-2xl font-medium tracking-[-0.01em]">{children}</h2>
      {action ? <div className="shrink-0 text-sm font-semibold">{action}</div> : null}
    </div>
  )
}

export function EmptyNote({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[20px] border border-dashed border-border px-6 py-12 text-center">
      {icon ? <div className="text-muted-foreground">{icon}</div> : null}
      <p className="font-serif text-xl font-medium">{title}</p>
      {children ? <div className="max-w-md text-sm text-muted-foreground">{children}</div> : null}
    </div>
  )
}
