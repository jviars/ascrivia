// Who looks after the circle, and its settings. Both live in the database (the siteRoles and
// siteSettings collections), so the owner chooses co-owners and renames the circle without a deploy.
//
// A short list of account ids can still be set on the server (ASCRIVIA_ADMIN_IDS). Those accounts are
// always owners, even with nothing in the database: a way back in if the owners are ever removed by
// mistake. Everyone else's role comes from siteRoles.

import { cleanUserText } from "./text"
import type { SiteAnnouncement, SiteRole, SiteSettings } from "./types"

export const SITE_SETTINGS_ID = "site"

export const SITE_ROLES: SiteRole[] = ["owner", "admin"]

export const SITE_ROLE_LABELS: Record<SiteRole, { label: string; description: string }> = {
  owner: { label: "Owner", description: "Runs the circle: everything a co-owner does, and chooses the co-owners." },
  admin: { label: "Co-owner", description: "Looks after the circle with the owner: invites friends, removes posts, books and challenges, and changes the circle's name and note." },
}

// What each role may do in the circle.
// manage: invite friends, remove and restore posts, books, notes and challenges, pin and lock threads,
// suspend accounts, read problem reports, and change the circle's name and announcement.
// owners: choose co-owners and owners, and delete someone's account.
export type SiteCapability = "manage" | "owners"

const CAPABILITIES: Record<SiteRole, SiteCapability[]> = {
  owner: ["manage", "owners"],
  admin: ["manage"],
}

export const siteCan = (role: SiteRole | null | undefined, capability: SiteCapability): boolean => Boolean(role) && CAPABILITIES[role as SiteRole].includes(capability)

const RANK: Record<SiteRole, number> = { owner: 2, admin: 1 }

// The higher of two roles, for an account that's both a server owner and has a role in the database.
export const higherRole = (first: SiteRole | null, second: SiteRole | null): SiteRole | null => {
  if (!first) return second
  if (!second) return first
  return RANK[first] >= RANK[second] ? first : second
}

// Whether someone with `actor` may give or take away a role: only owners choose owners and co-owners.
export const canAssignRole = (actor: SiteRole | null): boolean => siteCan(actor, "owners")

// Whether someone with `actor` may make a one-time password reset link for someone with `target`: only
// for people below them. The owner can for co-owners and members, a co-owner for members. Never for an
// owner (they use a spare key or the server's recovery code), and never for yourself (change your
// password in your account).
export const canMakeResetLink = (actor: SiteRole | null, target: SiteRole | null): boolean =>
  siteCan(actor, "manage") && (actor ? RANK[actor] : 0) > (target ? RANK[target] : 0)

// What a circle is called until whoever sets it up names it.
export const DEFAULT_CIRCLE_NAME = "Our circle"
export const CIRCLE_NAME_MIN = 2
export const CIRCLE_NAME_MAX = 60

// A circle's name as it's kept: one line, trimmed, within bounds. Null when there's too little of it.
export const cleanCircleName = (value: unknown): string | null => {
  const name = cleanUserText(value, CIRCLE_NAME_MAX * 2).replace(/\s+/g, " ").slice(0, CIRCLE_NAME_MAX).trim()
  return name.length >= CIRCLE_NAME_MIN ? name : null
}

// The owner's note on how friends can chip in toward hosting (Settings → Circle), plain text.
export const CHIP_IN_MAX = 500

// A chip-in note as it's kept: plain text with its line breaks, trimmed. Null when there's nothing in it,
// which takes the note down.
export const cleanChipIn = (value: unknown): string | null => cleanUserText(value, CHIP_IN_MAX) || null

export const defaultSiteSettings = (at = new Date(0).toISOString()): SiteSettings => ({
  id: SITE_SETTINGS_ID,
  announcement: null,
  circleName: DEFAULT_CIRCLE_NAME,
  chipIn: null,
  updatedAt: at,
  updatedBy: null,
  revision: 0,
})

export const ANNOUNCEMENT_MAX = 280

// Settings as stored, with anything missing put right.
export const normalizeSiteSettings = (raw: Partial<SiteSettings> | null | undefined): SiteSettings => {
  const base = defaultSiteSettings()
  if (!raw) return base
  return {
    ...base,
    announcement: raw.announcement ?? null,
    circleName: cleanCircleName(raw.circleName) ?? base.circleName,
    chipIn: cleanChipIn(raw.chipIn),
    updatedAt: raw.updatedAt ?? base.updatedAt,
    updatedBy: raw.updatedBy ?? null,
    revision: typeof raw.revision === "number" ? raw.revision : 0,
  }
}

export const cleanAnnouncement = (input: unknown, previous: SiteAnnouncement | null, at: string, makeId: () => string): SiteAnnouncement | null => {
  if (input === null) return null
  const raw = (input ?? {}) as Partial<SiteAnnouncement>
  const text = cleanUserText(raw.text, ANNOUNCEMENT_MAX).replace(/\s+/g, " ")
  if (!text) return null
  const link = typeof raw.link === "string" && /^(?:https?:\/\/|\/)[^\s]*$/i.test(raw.link.trim()) ? raw.link.trim().slice(0, 300) : null
  const tone = raw.tone === "celebrate" || raw.tone === "warning" ? raw.tone : "info"
  const same = previous && previous.text === text && previous.link === link && previous.tone === tone
  return same ? previous : { id: makeId(), text, link, tone, postedAt: at }
}
