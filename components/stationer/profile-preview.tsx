"use client"

// A small copy of the writer's own profile wearing a look: the banner with its effect, their picture in
// the frame, their name, and a block in the look's colors. It uses the banner and avatar the profile
// page draws with, so what the Stationer shows is what other writers will see.

import type { CSSProperties } from "react"
import { useSession } from "@/components/account/session-provider"
import { ProfileBanner } from "@/components/community/profile-view"
import { UserAvatar } from "@/components/community/user-avatar"
import { useMediaUrl } from "@/hooks/use-media-url"
import { getProfileFontStack, getProfileTheme, profileEffect, readableOn } from "@/lib/community/profile"
import { cn } from "@/lib/utils"

const SAMPLE_WRITER = { displayName: "Your name", handle: "you", avatarColor: "#8a5a44", avatarMediaId: null, bannerMediaId: null, bio: "" }

export function ProfileLookPreview({
  themeId,
  frame,
  effect,
  accent,
  ownBanner = false,
  className,
}: {
  themeId: string
  frame: string | null
  effect: string | null
  accent?: string
  // Show the writer's own banner, if they have one, the way their profile does.
  ownBanner?: boolean
  className?: string
}) {
  const { user } = useSession()
  const writer = user ?? SAMPLE_WRITER
  const theme = getProfileTheme(themeId)
  const ownBannerUrl = useMediaUrl(ownBanner ? writer.bannerMediaId : null)
  const shownAccent = accent ?? theme.accent ?? user?.profile.accent ?? "#8a5a44"
  const heading = getProfileFontStack(user?.profile.headingFont)
  const layers = profileEffect(effect)?.layers ?? null
  const hasBanner = Boolean(ownBannerUrl ?? theme.banner ?? layers)

  return (
    <div
      aria-hidden="true"
      className={cn("overflow-hidden rounded-xl border", className)}
      style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text } as CSSProperties}
    >
      <ProfileBanner theme={theme} imageUrl={ownBannerUrl} effect={layers} className="h-[92px]" />
      <div className={cn("flex flex-col items-center gap-1 px-4 pb-4 text-center", !hasBanner && "pt-6")}>
        <UserAvatar user={{ ...writer, frame }} size="lg" className={hasBanner ? "-mt-8" : undefined} />
        <span className="mt-1.5 text-[9.5px] uppercase tracking-[0.24em]" style={{ color: theme.muted }}>
          Ex libris
        </span>
        <span className="max-w-full truncate text-[22px] font-medium leading-tight" style={{ fontFamily: heading }}>
          {writer.displayName}
        </span>
        <span className="text-xs" style={{ color: theme.muted }}>
          @{writer.handle}
        </span>
        <span className="mt-1.5 rounded-full px-3 py-1 text-[11px] font-semibold" style={{ backgroundColor: shownAccent, color: readableOn(shownAccent) }}>
          Edit profile
        </span>
      </div>
      <div className="px-4 pb-4" style={{ backgroundColor: theme.surface }}>
        <div className="mt-3 rounded-xl border p-3 text-left" style={{ borderColor: theme.border, backgroundColor: theme.surface }}>
          <p className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: theme.muted }}>
            About
          </p>
          {writer.bio ? (
            <p className="line-clamp-2 text-[13px] leading-snug">{writer.bio}</p>
          ) : (
            <div className="flex flex-col gap-1.5 py-0.5">
              <span className="h-[6px] w-[92%] rounded" style={{ backgroundColor: theme.text, opacity: 0.2 }} />
              <span className="h-[6px] w-[70%] rounded" style={{ backgroundColor: theme.text, opacity: 0.2 }} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
