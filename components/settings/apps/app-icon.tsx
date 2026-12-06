// The picture on each app's card and page, and the logos that sit beside a service's name elsewhere in the apps.
// A service's own logo goes on a white tile, like an app on a phone's home screen, so it reads the same in the
// light and dark themes. The things Ascrivia does itself get its own look: a glyph on a bookcloth tile. Which
// picture each app has is in app-logos.ts, and where the logo files came from is in public/apps/README.md.
// All of them are decoration by default, because the app's or service's name is always written next to them;
// pass `label` where a logo stands on its own.

import { BookOpenText, DatabaseBackup, Mailbox, Newspaper, Smartphone, Tablet, Webhook, type LucideIcon } from "lucide-react"
import { APP_LOOKS, CHAT_LOGOS, LOGOS, type Glyph, type LogoId } from "@/components/settings/apps/app-logos"
import type { AppId } from "@/lib/apps/registry"
import { cn } from "@/lib/utils"

export type IconSize = "xs" | "sm" | "md" | "lg"

const TILE: Record<IconSize, string> = {
  xs: "h-6 w-6 rounded-md",
  sm: "h-8 w-8 rounded-lg",
  md: "h-11 w-11 rounded-xl",
  lg: "h-16 w-16 rounded-[1.1rem]",
}

const GLYPH: Record<Glyph, LucideIcon> = {
  mailbox: Mailbox,
  newspaper: Newspaper,
  smartphone: Smartphone,
  backup: DatabaseBackup,
  tablet: Tablet,
  dictionary: BookOpenText,
  webhook: Webhook,
}

const GLYPH_SIZE: Record<IconSize, string> = { xs: "h-3.5 w-3.5", sm: "h-4 w-4", md: "h-5 w-5", lg: "h-7 w-7" }

// Weekday and day number, by tile size. The smallest tile has room for the number only.
const DATE_TEXT: Record<IconSize, { weekday: string; day: string }> = {
  xs: { weekday: "hidden", day: "text-[12px] font-bold" },
  sm: { weekday: "text-[7px]", day: "text-[15px]" },
  md: { weekday: "text-[9px]", day: "text-[21px]" },
  lg: { weekday: "text-[12px]", day: "text-[31px]" },
}

// A white tile that doesn't change with the theme. The ring keeps it from melting into a white page.
const WHITE_TILE = "inline-flex shrink-0 items-center justify-center overflow-hidden bg-white shadow-sm ring-1 ring-black/10"

/** Says what a picture is, or hides it from a screen reader when its name is written beside it. */
const describe = (label: string | undefined) => (label ? ({ role: "img", "aria-label": label } as const) : ({ "aria-hidden": true } as const))

function LogoImage({ logo, className }: { logo: LogoId; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- small SVG files of ours, served as they are; there is nothing for next/image to optimize.
  return <img src={LOGOS[logo].src} alt="" draggable={false} className={cn("object-contain", className)} />
}

/** One service's logo on a white tile. */
export function LogoTile({ logo, size = "md", label = false, className }: { logo: LogoId; size?: IconSize; label?: boolean; className?: string }) {
  const { name, wide } = LOGOS[logo]
  return (
    <span className={cn(WHITE_TILE, TILE[size], className)} {...describe(label ? name : undefined)}>
      <LogoImage logo={logo} className={wide ? "h-[80%] w-[80%]" : "h-[58%] w-[58%]"} />
    </span>
  )
}

/** Today's weekday and date on a white tile, like the calendar on a phone. */
export function DateTile({ size = "md", className }: { size?: IconSize; className?: string }) {
  const now = new Date()
  const text = DATE_TEXT[size]
  // The date is the reader's own, so the server's and the browser's may differ for a moment.
  return (
    <span className={cn(WHITE_TILE, "flex-col gap-0 leading-none text-[#111]", TILE[size], className)} aria-hidden="true">
      <span suppressHydrationWarning className={cn("font-semibold uppercase tracking-wide text-[#e5352b]", text.weekday)}>
        {now.toLocaleDateString(undefined, { weekday: "short" })}
      </span>
      <strong suppressHydrationWarning className={cn("font-medium tabular-nums", text.day)}>
        {now.getDate()}
      </strong>
    </span>
  )
}

/** One of Ascrivia's own features: a glyph on the bookcloth tile. */
export function GlyphTile({ glyph, size = "md", className }: { glyph: Glyph; size?: IconSize; className?: string }) {
  const Icon = GLYPH[glyph]
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center bg-spine text-spine-foreground shadow-sm dark:bg-ribbon-final dark:text-background", TILE[size], className)} aria-hidden="true">
      <Icon className={GLYPH_SIZE[size]} />
    </span>
  )
}

// Discord, Slack and Telegram together on one tile: Chat posts to all three.
function ChatsTile({ size, className }: { size: IconSize; className?: string }) {
  return (
    <span className={cn(WHITE_TILE, TILE[size], className)} aria-hidden="true">
      <span className="grid h-[74%] w-[74%] grid-cols-2 grid-rows-2 place-items-center gap-[10%]">
        {CHAT_LOGOS.map((logo, index) => (
          <LogoImage key={logo} logo={logo} className={cn("h-full w-full", index === 2 && "col-span-2 w-1/2")} />
        ))}
      </span>
    </span>
  )
}

/** An app's picture: on its card in Settings → Apps and at the top of its page. */
export function AppIcon({ id, size = "md", className }: { id: AppId; size?: IconSize; className?: string }) {
  const look = APP_LOOKS[id]
  switch (look.kind) {
    case "logo":
      return <LogoTile logo={look.logo} size={size} className={className} />
    case "chats":
      return <ChatsTile size={size} className={className} />
    case "date":
      return <DateTile size={size} className={className} />
    case "glyph":
      return <GlyphTile glyph={look.glyph} size={size} className={className} />
  }
}

/** The service a saved chat posts to: its own logo, or a glyph for a plain JSON web hook, which has none. */
export function ChatIcon({ preset, size = "sm", className }: { preset: string; size?: IconSize; className?: string }) {
  const logo = CHAT_LOGOS.find((id) => id === preset)
  return logo ? <LogoTile logo={logo} size={size} className={className} /> : <GlyphTile glyph="webhook" size={size} className={className} />
}
