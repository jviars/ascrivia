"use client"

import type { CSSProperties, ReactNode } from "react"
import Link from "next/link"
import { ExternalLink, Lock, Quote } from "lucide-react"
import { AtmosphereCanvas } from "@/components/appearance/atmosphere"
import { BadgeMedal } from "@/components/community/badge-icon"
import { CurrentlyWritingCard } from "@/components/community/currently-writing"
import { UserAvatar } from "@/components/community/user-avatar"
import { UserText } from "@/components/community/user-text"
import { WorkCover } from "@/components/community/work-cover"
import { useMediaUrl } from "@/hooks/use-media-url"
import type { ProfileView } from "@/lib/community/api"
import { getBadge } from "@/lib/community/badges"
import type { AtmosphereLayer } from "@/lib/appearance/package-format"
import { getProfileFontStack, getProfileTheme, profileEffect, readableOn, type ProfileTheme } from "@/lib/community/profile"
import type { ProfileBlockType } from "@/lib/community/types"
import { cn } from "@/lib/utils"

// The top of a profile: the writer's own banner image, or else the art of the pack look they wear, with
// the effect they chose drawn over it (over the look's own colors when there's no image at all).
// AtmosphereCanvas holds the effect still when the device asks for less motion, and pauses it off screen.
export function ProfileBanner({ theme, imageUrl, effect, className }: { theme: ProfileTheme; imageUrl: string | null; effect: AtmosphereLayer[] | null; className?: string }) {
  const art = imageUrl ?? theme.banner ?? null
  if (!art && !effect) return null
  return (
    <div
      className={cn("relative overflow-hidden", className)}
      style={{ backgroundColor: theme.surfaceAlt, backgroundImage: art ? `url("${art}")` : undefined, backgroundSize: "cover", backgroundPosition: "center" }}
    >
      {effect ? <AtmosphereCanvas layers={effect} tone={theme.tone} scale={0.6} seed={17} className="absolute inset-0 h-full w-full" /> : null}
    </div>
  )
}

function MoodboardImage({ mediaId }: { mediaId: string }) {
  const url = useMediaUrl(mediaId)
  return (
    <div className="aspect-square overflow-hidden rounded-xl" style={{ backgroundColor: "var(--pf-surface-alt)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the writer's own uploaded image */}
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null}
    </div>
  )
}

function Block({ title, children, wide = false }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={wide ? "rounded-[18px] border p-6 md:col-span-2" : "rounded-[18px] border p-6"} style={{ backgroundColor: "var(--pf-surface)", borderColor: "var(--pf-border)" }}>
      <h2 className="mb-3.5 text-xs font-semibold uppercase tracking-[0.12em]" style={{ color: "var(--pf-muted)" }}>
        {title}
      </h2>
      {children}
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl p-3" style={{ backgroundColor: "var(--pf-surface-alt)" }}>
      <p className="text-2xl font-medium tabular-nums" style={{ fontFamily: "var(--pf-heading)" }}>
        {value}
      </p>
      <p className="text-xs" style={{ color: "var(--pf-muted)" }}>
        {label}
      </p>
    </div>
  )
}

interface ProfileViewProps {
  view: ProfileView
  actions?: ReactNode
  // In the profile editor the page links stay inert.
  preview?: boolean
}

export function ProfileDisplay({ view, actions, preview = false }: ProfileViewProps) {
  const { user, limited, stats, awards, currentlyWriting, published } = view
  const theme = getProfileTheme(user.profile.themeId)
  const accent = user.profile.accent
  const ownBanner = useMediaUrl(user.bannerMediaId)
  const effect = profileEffect(user.profile.effect)?.layers ?? null
  const hasBanner = Boolean(ownBanner ?? theme.banner ?? effect)
  const style = {
    "--pf-surface": theme.surface,
    "--pf-surface-alt": theme.surfaceAlt,
    "--pf-text": theme.text,
    "--pf-muted": theme.muted,
    "--pf-border": theme.border,
    "--pf-accent": accent,
    "--pf-heading": getProfileFontStack(user.profile.headingFont),
    color: theme.text,
  } as CSSProperties

  const earnedIds = awards.map((award) => award.badgeId)
  const shelf = (user.profile.featuredBadges.length > 0 ? user.profile.featuredBadges : earnedIds).filter((id) => earnedIds.includes(id) || preview).slice(0, 6)

  const renderBlock = (block: ProfileBlockType): ReactNode => {
    switch (block) {
      case "about":
        return (
          <Block key={block} title="About" wide>
            {user.bio ? <UserText text={user.bio} className="text-[15px] leading-relaxed" /> : <p style={{ color: "var(--pf-muted)" }}>No bio yet.</p>}
            {user.genres.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {user.genres.map((genre) => (
                  <span key={genre} className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ backgroundColor: "var(--pf-surface-alt)" }}>
                    {genre}
                  </span>
                ))}
              </div>
            ) : null}
            {user.links.length > 0 ? (
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {user.links.map((link) => (
                  <li key={link.url}>
                    <a href={link.url} target="_blank" rel="nofollow ugc noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline" style={{ color: "var(--pf-accent)" }}>
                      {link.label}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </Block>
        )
      case "currently-writing":
        return currentlyWriting ? (
          <Block key={block} title="Currently writing">
            <CurrentlyWritingCard writing={currentlyWriting} accent={accent} showLabel={false} className="bg-transparent p-0" />
          </Block>
        ) : null
      case "badge-shelf":
        return shelf.length > 0 ? (
          <Block key={block} title={`Keepsakes · ${earnedIds.length}`}>
            <ul className="grid grid-cols-3 gap-3">
              {shelf.map((badgeId) => (
                <li key={badgeId} className="flex flex-col items-center gap-1.5 text-center">
                  <BadgeMedal badgeId={badgeId} tone={theme.tone} />
                  <span className="text-[11px] leading-tight">{getBadge(badgeId)?.name}</span>
                </li>
              ))}
            </ul>
          </Block>
        ) : null
      case "published":
        return published.length > 0 ? (
          <Block key={block} title="Published">
            <div className="grid grid-cols-3 gap-4 sm:grid-cols-4">
              {published.map((work) => {
                const cover = <WorkCover title={work.title} authorName={user.displayName} coverColor={work.coverColor} coverMediaId={work.coverMediaId} />
                return preview ? (
                  <div key={work.id}>{cover}</div>
                ) : (
                  <Link key={work.id} href={`/books/${work.id}`} className="block transition-transform hover:-translate-y-0.5" aria-label={work.title}>
                    {cover}
                  </Link>
                )
              })}
            </div>
          </Block>
        ) : null
      case "favorite-books":
        return user.profile.favoriteBooks.length > 0 ? (
          <Block key={block} title="Favorite books">
            <ul className="space-y-1.5">
              {user.profile.favoriteBooks.map((book) => (
                <li key={`${book.title}-${book.author}`} className="text-[15px]">
                  <span className="font-semibold" style={{ fontFamily: "var(--pf-heading)" }}>
                    {book.title}
                  </span>
                  {book.author ? <span style={{ color: "var(--pf-muted)" }}> · {book.author}</span> : null}
                </li>
              ))}
            </ul>
          </Block>
        ) : null
      case "moodboard":
        return user.profile.moodboard.length > 0 ? (
          <Block key={block} title="Moodboard">
            <div className="grid grid-cols-3 gap-2">
              {user.profile.moodboard.map((mediaId) => (
                <MoodboardImage key={mediaId} mediaId={mediaId} />
              ))}
            </div>
          </Block>
        ) : null
      case "stats":
        return stats ? (
          <Block key={block} title="Writing stats">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="words written" value={stats.wordsWritten.toLocaleString()} />
              <Stat label="days written" value={stats.daysWritten.toLocaleString()} />
              <Stat label="drafts finished" value={stats.draftsComplete.toLocaleString()} />
              <Stat label="books published" value={stats.publishedWorks.toLocaleString()} />
            </div>
          </Block>
        ) : null
      case "favorite-line":
        return user.profile.favoriteLine.text ? (
          <Block key={block} title="A favorite line">
            <figure>
              <Quote className="mb-2 h-5 w-5" style={{ color: "var(--pf-accent)" }} />
              <blockquote className="text-2xl italic leading-snug" style={{ fontFamily: "var(--pf-heading)" }}>
                {user.profile.favoriteLine.text}
              </blockquote>
              {user.profile.favoriteLine.source ? (
                <figcaption className="mt-2 text-sm" style={{ color: "var(--pf-muted)" }}>
                  {user.profile.favoriteLine.source}
                </figcaption>
              ) : null}
            </figure>
          </Block>
        ) : null
      default:
        return null
    }
  }

  return (
    <div
      style={{ ...style, borderColor: "var(--pf-border)" }}
      className="overflow-hidden rounded-[26px] border shadow-[0_30px_60px_-40px_rgb(40_25_10/0.5)]"
      data-profile-theme={theme.id}
    >
      <ProfileBanner theme={theme} imageUrl={ownBanner} effect={effect} className="h-36 sm:h-48" />
      {/* A bookplate: the writer's name set like the inside cover of a book they own. */}
      <div
        className={hasBanner ? "flex flex-col items-center gap-2 px-5 pb-9 text-center sm:px-8" : "flex flex-col items-center gap-2 px-5 pb-9 pt-12 text-center sm:px-8"}
        style={{ backgroundColor: theme.surfaceAlt, borderBottom: "1px solid var(--pf-border)" }}
      >
        <UserAvatar
          user={user}
          size="xl"
          className={hasBanner ? "-mt-12 ring-4 ring-[color:var(--pf-surface-alt)]" : "shadow-[0_0_0_5px_var(--pf-surface-alt),0_0_0_6.5px_var(--pf-border)]"}
        />
        <div className="mt-2 text-[11.5px] uppercase tracking-[0.24em]" style={{ color: "var(--pf-muted)" }}>
          Ex libris
        </div>
        <h1 className="max-w-full truncate text-[2.5rem] font-medium leading-[1.05] sm:text-[2.9rem]" style={{ fontFamily: "var(--pf-heading)" }}>
          {user.displayName}
        </h1>
        <p className="text-sm" style={{ color: "var(--pf-muted)" }}>
          @{user.handle}
          {user.pronouns ? ` · ${user.pronouns}` : ""}
          {view.followerCount ? ` · ${view.followerCount.toLocaleString()} ${view.followerCount === 1 ? "follower" : "followers"}` : ""}
        </p>
        {actions ? <div className="mt-3 flex flex-wrap items-center justify-center gap-2">{actions}</div> : null}
      </div>

      <div className="px-5 pb-7 pt-6 sm:px-8" style={{ backgroundColor: theme.surface }}>
        {limited ? (
          <div className="flex items-center gap-3 rounded-[18px] border p-5" style={{ borderColor: "var(--pf-border)", backgroundColor: "var(--pf-surface-alt)" }}>
            <Lock className="h-5 w-5 shrink-0" />
            <p className="text-sm">You blocked {user.displayName.split(" ")[0]}, so you only see their name and picture. Unblock them to see more.</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">{user.profile.blocks.map(renderBlock)}</div>
        )}
      </div>
    </div>
  )
}

// Buttons drawn in the profile's accent color.
export const accentButtonStyle = (accent: string): CSSProperties => ({ backgroundColor: accent, color: readableOn(accent) })
