"use client"

// The bookcloth spine: Ascrivia's main navigation, down the left edge on wide screens and along the bottom
// on phones. The writing room passes onNavigate so it can save before the page changes.

import type { MouseEvent, ReactNode, SVGProps } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { AscriviaLogo } from "@/components/ascrivia-logo"
import { AccountMenu } from "@/components/community/account-menu"
import { NotificationsBell } from "@/components/community/notifications-bell"
import { SETTINGS_HREF } from "@/lib/settings-links"
import { cn } from "@/lib/utils"

type IconProps = SVGProps<SVGSVGElement>

const Stroke = ({ children, ...props }: IconProps & { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    {...props}
  >
    {children}
  </svg>
)

export const DeskIcon = (props: IconProps) => (
  <Stroke {...props}>
    <path d="M3.5 11 12 4l8.5 7" />
    <path d="M5.5 9.5V20h13V9.5" />
    <path d="M10 20v-5h4v5" />
  </Stroke>
)

export const ProjectsIcon = (props: IconProps) => (
  <Stroke {...props}>
    <path d="M8 3.5h7.5L19 7v12.5H8z" />
    <path d="M15 3.5V7h4" />
    <path d="M5 7v13.5h11" />
  </Stroke>
)

export const LibraryIcon = (props: IconProps) => (
  <Stroke {...props}>
    <path d="M3 6c2.6-1.2 6-1.2 9 .8 3-2 6.4-2 9-.8v13c-2.6-1.2-6-1.2-9 .8-3-2-6.4-2-9-.8z" />
    <path d="M12 6.8v13" />
  </Stroke>
)

// Three writers close together: the circle.
export const CircleIcon = (props: IconProps) => (
  <Stroke {...props}>
    <circle cx="12" cy="8" r="2.6" />
    <circle cx="5.5" cy="10" r="2" />
    <circle cx="18.5" cy="10" r="2" />
    <path d="M7.5 19c0-2.6 2-4.5 4.5-4.5s4.5 1.9 4.5 4.5" />
    <path d="M2.5 18c0-1.9 1.3-3.3 3-3.5" />
    <path d="M21.5 18c0-1.9-1.3-3.3-3-3.5" />
  </Stroke>
)

// A pennant on a pole: the finish line of a challenge.
export const ChallengesIcon = (props: IconProps) => (
  <Stroke {...props}>
    <path d="M6 21V3.5" />
    <path d="M6 4h11l-2.5 4L17 12H6" />
    <path d="M3.5 21h5" />
  </Stroke>
)

// A shop front under an awning: the Stationer, where packs come from.
export const StationerIcon = (props: IconProps) => (
  <Stroke {...props}>
    <path d="M3.5 9.5 5 4.5h14l1.5 5" />
    <path d="M3.5 9.5c0 1.5 1.3 2.6 2.83 2.6s2.84-1.1 2.84-2.6c0 1.5 1.3 2.6 2.83 2.6s2.84-1.1 2.84-2.6c0 1.5 1.3 2.6 2.83 2.6s2.84-1.1 2.84-2.6" />
    <path d="M5 12v8.5h14V12" />
    <path d="M10 20.5V16h4v4.5" />
  </Stroke>
)

export const SettingsIcon = (props: IconProps) => (
  <Stroke {...props}>
    <path d="M4 7h9" />
    <path d="M17 7h3" />
    <path d="M4 17h3" />
    <path d="M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </Stroke>
)

interface SpineItem {
  href: string
  label: string
  icon: (props: IconProps) => ReactNode
  // Other paths that belong to this section.
  also?: string[]
  // Phones show the most-used five along the bottom.
  phone?: boolean
}

// The same five places on wide screens and along the bottom of a phone. The Stationer is in the account menu.
export const SPINE_ITEMS: SpineItem[] = [
  { href: "/home", label: "Desk", icon: DeskIcon, phone: true },
  { href: "/projects", label: "Projects", icon: ProjectsIcon, also: ["/write"], phone: true },
  { href: "/library", label: "Library", icon: LibraryIcon, also: ["/shared", "/books", "/read", "/classics"], phone: true },
  { href: "/community", label: "Circle", icon: CircleIcon, also: ["/groups", "/u"], phone: true },
  { href: "/challenges", label: "Challenges", icon: ChallengesIcon, phone: true },
]

// The pages a spine item opens onto, so the account menu beside it can leave them out.
const coveredBy = (items: SpineItem[]) => items.flatMap((item) => [item.href, ...(item.also ?? [])])
const SPINE_COVERS = { hrefs: coveredBy(SPINE_ITEMS), settings: true }
const BAR_COVERS = { hrefs: coveredBy(SPINE_ITEMS.filter((item) => item.phone)) }

const matches = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`)

export const isSpineItemActive = (pathname: string, item: SpineItem) =>
  [item.href, ...(item.also ?? [])].some((base) => matches(pathname, base))

interface AppSpineProps {
  className?: string
  // Return to let the link navigate; the writing room saves first and navigates itself.
  onNavigate?: (href: string) => void
  // The writing room opens its own Settings, with the project's sections.
  onOpenSettings?: () => void
  // Runs before the account menu leaves the page. Returning false stays put.
  beforeLeave?: () => Promise<boolean>
}

function useNavigateHandler(onNavigate?: (href: string) => void) {
  return (href: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigate) return
    // Let a new tab open as usual.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    onNavigate(href)
  }
}

// Wide screens: a column down the left edge.
export function AppSpine({ className, onNavigate, onOpenSettings, beforeLeave }: AppSpineProps) {
  const pathname = usePathname() ?? ""
  const handle = useNavigateHandler(onNavigate)

  return (
    <nav
      aria-label="Ascrivia"
      className={cn(
        // Short windows get a tighter spine, and it scrolls if it still doesn't fit, so the account menu is always reachable.
        "sticky top-0 z-30 flex h-dvh w-[76px] shrink-0 flex-col items-center justify-between gap-4 overflow-y-auto bg-spine px-1.5 py-4 text-spine-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [@media(max-height:760px)]:gap-2 [@media(max-height:760px)]:py-2.5",
        className,
      )}
    >
      <div className="flex flex-col items-center gap-1">
        <Link
          href="/home"
          onClick={handle("/home")}
          aria-label="Ascrivia, your desk"
          className="mb-3 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-spine-foreground transition-colors hover:bg-spine-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-foreground/70 [@media(max-height:760px)]:mb-1 [@media(max-height:760px)]:h-10"
        >
          <AscriviaLogo className="h-8 w-8" />
        </Link>
        {SPINE_ITEMS.map((item) => {
          const active = isSpineItemActive(pathname, item)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={handle(item.href)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-14 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-xl text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-foreground/70 [@media(max-height:760px)]:min-h-12 [@media(max-height:760px)]:gap-0.5",
                active
                  ? "bg-spine-active font-semibold text-spine-foreground"
                  : "font-medium text-spine-muted hover:bg-spine-active/70 hover:text-spine-foreground",
              )}
            >
              <Icon className="h-[22px] w-[22px]" />
              {item.label}
            </Link>
          )
        })}
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <NotificationsBell variant="spine" />
        <SpineSettingsButton onOpenSettings={onOpenSettings} active={matches(pathname, "/settings")} onClick={handle(SETTINGS_HREF)} />
        <AccountMenu variant="spine" beforeLeave={beforeLeave} onOpenSettings={onOpenSettings} alongside={SPINE_COVERS} />
      </div>
    </nav>
  )
}

// Settings is a page; the writing room opens its own dialog instead, with the project's sections.
function SpineSettingsButton({ onOpenSettings, active, onClick }: { onOpenSettings?: () => void; active: boolean; onClick: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const className = cn(
    "flex h-11 w-11 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-foreground/70",
    active ? "bg-spine-active text-spine-foreground" : "text-spine-muted hover:bg-spine-active hover:text-spine-foreground",
  )
  const icon = <SettingsIcon className="h-[22px] w-[22px]" />
  if (onOpenSettings) {
    return (
      <button type="button" onClick={onOpenSettings} aria-label="Settings" title="Settings" className={className}>
        {icon}
      </button>
    )
  }
  return (
    <Link href={SETTINGS_HREF} onClick={onClick} aria-label="Settings" title="Settings" aria-current={active ? "page" : undefined} className={className}>
      {icon}
    </Link>
  )
}

// Phones: a bar along the bottom with the same five places and the account menu.
export function AppSpineBar({ className, onNavigate, beforeLeave }: AppSpineProps) {
  const pathname = usePathname() ?? ""
  const handle = useNavigateHandler(onNavigate)

  return (
    <nav
      aria-label="Ascrivia"
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 flex items-stretch justify-around gap-1 bg-spine px-2 pt-1.5 text-spine-foreground pb-[max(0.5rem,env(safe-area-inset-bottom))]",
        className,
      )}
    >
      {SPINE_ITEMS.filter((item) => item.phone).map((item) => {
        const active = isSpineItemActive(pathname, item)
        const Icon = item.icon
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={handle(item.href)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] transition-colors",
              active ? "bg-spine-active font-semibold text-spine-foreground" : "font-medium text-spine-muted",
            )}
          >
            <Icon className="h-[22px] w-[22px]" />
            {item.label}
          </Link>
        )
      })}
      <div className="flex flex-1 flex-col items-center justify-center">
        <AccountMenu variant="spine" beforeLeave={beforeLeave} showLabel alongside={BAR_COVERS} />
      </div>
    </nav>
  )
}
