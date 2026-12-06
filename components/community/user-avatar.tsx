"use client"

import { usePrefersReducedMotion } from "@/components/appearance/use-environment"
import { useMediaUrl } from "@/hooks/use-media-url"
import { profileFrameUrl, readableOn } from "@/lib/community/profile"
import { cn } from "@/lib/utils"

interface AvatarSource {
  displayName: string
  avatarColor: string
  avatarMediaId: string | null
  // A frame from a pack's profile look: on a user card as frame (null for none), on a whole writer in
  // their profile.
  frame?: string | null
  profile?: { frame?: string | null }
}

const SIZES = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-16 w-16 text-xl",
  xl: "h-24 w-24 text-3xl",
} as const

const initialsOf = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  const first = parts[0][0] ?? ""
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : ""
  return `${first}${last}`.toUpperCase()
}

export function UserAvatar({
  user,
  size = "md",
  className,
}: {
  user: AvatarSource
  size?: keyof typeof SIZES
  className?: string
}) {
  const url = useMediaUrl(user.avatarMediaId)
  const reducedMotion = usePrefersReducedMotion()
  // Too small to make out at the smallest size, so frames start a step up. They move where the picture
  // is large (a profile, a preview) and hold still in lists, where a page of them would be a lot.
  const live = (size === "lg" || size === "xl") && !reducedMotion
  const frameUrl = size === "xs" ? null : profileFrameUrl(user.frame !== undefined ? user.frame : user.profile?.frame, live)
  return (
    <span
      className={cn("relative inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold", SIZES[size], className)}
      style={url ? undefined : { backgroundColor: user.avatarColor, color: readableOn(user.avatarColor) }}
      aria-hidden="true"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- images come from the writer's own uploads, stored as blobs
        <img src={url} alt="" className="h-full w-full rounded-full object-cover" />
      ) : (
        initialsOf(user.displayName)
      )}
      {frameUrl ? (
        // The frame's art is drawn on a square a third wider than the picture, centered on it.
        // eslint-disable-next-line @next/next/no-img-element -- a small SVG from public/packs/profiles
        <img src={frameUrl} alt="" draggable={false} className="pointer-events-none absolute left-[-16%] top-[-16%] h-[132%] w-[132%] max-w-none" />
      ) : null}
    </span>
  )
}
