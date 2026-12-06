"use client"

import {
  BookCheck,
  BookMarked,
  BookOpen,
  Calendar,
  CalendarCheck,
  Crown,
  Feather,
  Flag,
  Glasses,
  HandHeart,
  Heart,
  Hourglass,
  Layers,
  Library,
  Lock,
  MessageSquare,
  Moon,
  Mountain,
  PartyPopper,
  RefreshCw,
  Send,
  Sun,
  Target,
  Timer,
  Trophy,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { getBadge, type BadgeCategory, type BadgeIconName } from "@/lib/community/badges"
import { cn } from "@/lib/utils"

const ICONS: Record<BadgeIconName, LucideIcon> = {
  feather: Feather,
  bookmark: BookMarked,
  layers: Layers,
  mountain: Mountain,
  crown: Crown,
  flag: Flag,
  "book-open": BookOpen,
  library: Library,
  calendar: Calendar,
  "calendar-check": CalendarCheck,
  sun: Sun,
  timer: Timer,
  zap: Zap,
  "message-square": MessageSquare,
  send: Send,
  glasses: Glasses,
  "hand-heart": HandHeart,
  heart: Heart,
  "party-popper": PartyPopper,
  moon: Moon,
  hourglass: Hourglass,
  refresh: RefreshCw,
  target: Target,
  trophy: Trophy,
  "book-check": BookCheck,
}

// Each category has its own medal color, readable in light and dark mode: ochre milestones, sage habits,
// terracotta community and plum generosity, the Lamplight keepsake colors.
const CATEGORY_STYLES: Record<BadgeCategory, string> = {
  milestone: "bg-[#f5e6c8] text-[#6b4a12] ring-[#b9822a] dark:bg-[#d49a3a]/20 dark:text-[#ecc98b] dark:ring-[#d49a3a]/60",
  habit: "bg-[#dce6dd] text-[#24473c] ring-[#4e7a60] dark:bg-[#6f8f78]/25 dark:text-[#b7d3c2] dark:ring-[#7fa88b]/60",
  community: "bg-[#f6dccb] text-[#8a3a22] ring-[#b9482a] dark:bg-[#e07a55]/20 dark:text-[#f0b39c] dark:ring-[#e07a55]/60",
  generosity: "bg-[#e9ddeb] text-[#4e3466] ring-[#6e4a7e] dark:bg-[#6e4a7e]/35 dark:text-[#dcc8e6] dark:ring-[#b79bd6]/60",
}

// The ribbon each keepsake hangs from.
export const KEEPSAKE_RIBBON: Record<BadgeCategory, string> = {
  milestone: "#b9822a",
  habit: "#4e7a60",
  community: "#b9482a",
  generosity: "#6e4a7e",
}

// The same medals for surfaces with a look of their own, such as a profile card, whatever the app's mode.
const FIXED_TONE_STYLES: Record<"light" | "dark", Record<BadgeCategory, string>> = {
  light: {
    milestone: "bg-[#f5e6c8] text-[#6b4a12] ring-[#b9822a]",
    habit: "bg-[#dce6dd] text-[#24473c] ring-[#4e7a60]",
    community: "bg-[#f6dccb] text-[#8a3a22] ring-[#b9482a]",
    generosity: "bg-[#e9ddeb] text-[#4e3466] ring-[#6e4a7e]",
  },
  dark: {
    milestone: "bg-[#d49a3a]/20 text-[#ecc98b] ring-[#d49a3a]/60",
    habit: "bg-[#6f8f78]/25 text-[#b7d3c2] ring-[#7fa88b]/60",
    community: "bg-[#e07a55]/20 text-[#f0b39c] ring-[#e07a55]/60",
    generosity: "bg-[#6e4a7e]/35 text-[#dcc8e6] ring-[#b79bd6]/60",
  },
}

const SIZES = {
  sm: { box: "h-8 w-8", icon: "h-4 w-4" },
  md: { box: "h-12 w-12", icon: "h-6 w-6" },
  lg: { box: "h-16 w-16", icon: "h-8 w-8" },
} as const

export function BadgeMedal({
  badgeId,
  earned = true,
  size = "md",
  tone,
  className,
}: {
  badgeId: string
  earned?: boolean
  size?: keyof typeof SIZES
  // Draws the medal for a light or dark surface instead of following the app's mode.
  tone?: "light" | "dark"
  className?: string
}) {
  const badge = getBadge(badgeId)
  if (!badge) return null
  const hidden = badge.secret && !earned
  const Icon = hidden ? Lock : ICONS[badge.icon]
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full ring-2",
        SIZES[size].box,
        earned
          ? (tone ? FIXED_TONE_STYLES[tone] : CATEGORY_STYLES)[badge.category]
          : "bg-overlay/5 text-muted-foreground ring-overlay/15",
        className,
      )}
      title={hidden ? "A secret keepsake" : badge.name}
      aria-hidden="true"
    >
      <Icon className={SIZES[size].icon} />
    </span>
  )
}

export function BadgeChip({ badgeId, className }: { badgeId: string; className?: string }) {
  const badge = getBadge(badgeId)
  if (!badge) return null
  return (
    <span className={cn("inline-flex items-center gap-2 rounded-full bg-overlay/5 py-1 pl-1 pr-3 text-xs font-medium", className)}>
      <BadgeMedal badgeId={badgeId} size="sm" className="h-6 w-6 [&_svg]:h-3.5 [&_svg]:w-3.5" />
      {badge.name}
    </span>
  )
}
