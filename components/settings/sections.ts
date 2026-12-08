// The sections of Settings, in the order the left column (and the sideways strip on phones) lists them.
// One entry per section, and one component: that is all it takes to add one.
//
//   1. Add a SettingsSectionDef to SECTIONS below, in the group it belongs to.
//   2. Write the section as the default export of a file in components/settings/sections/. It takes no
//      props: the page already shows its title, who it affects and a line about it, and has checked
//      the person may see it. Draw the content with SettingsSection / SettingRow (settings-primitives)
//      or Panel; keep the circle's data in routes under app/api/<name>/ that check the caller with
//      requireCapability (lib/server/access-routes.ts) and call them from the section.
//
// A section nobody may see isn't listed or opened: ?tab=<id> shows a short "this is for the owner" note.
//
// Nothing here draws anything (the sections load on demand), so the tests can reach it.

import { Blocks, Gauge, Globe, Info, Inbox, Palette, Settings2, UserRound, Users, type LucideIcon } from "lucide-react"
import type { ComponentType } from "react"
import { siteCan } from "@/lib/community/site"
import type { SiteRole } from "@/lib/community/types"

export type SettingsGroupId = "you" | "circle" | "about"

export const SETTINGS_GROUPS: { id: SettingsGroupId; label: string }[] = [
  { id: "you", label: "You" },
  { id: "circle", label: "The circle" },
  { id: "about", label: "About" },
]

// Who sees a section: "everyone" in the circle, "manage" for the owner and co-owners, "owner" for the owner.
export type SettingsAudience = "everyone" | "manage" | "owner"

export interface SettingsSectionDef {
  // The ?tab= value: /settings?tab=people.
  id: string
  label: string
  group: SettingsGroupId
  audience: SettingsAudience
  // Who a change here reaches, said under the title: "Only you", "Everyone in the circle".
  affects: string
  // One line about what's here, under the title.
  description: string
  // Words people type when looking for it ("password", "domain"), for the Find box.
  keywords: string
  icon: LucideIcon
  // The section's component, as the default export of a module. Loaded when the section is opened.
  load: () => Promise<{ default: ComponentType }>
}

export const SECTIONS: SettingsSectionDef[] = [
  {
    id: "account",
    label: "Your account",
    group: "you",
    audience: "everyone",
    affects: "Only you",
    description: "How you appear to the circle, and how you sign in.",
    keywords: "profile pen name handle email password sign out devices delete account spare keys",
    icon: UserRound,
    load: () => import("./sections/account-section"),
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "you",
    audience: "everyone",
    affects: "Only you, on this device",
    description: "Light or dark, the page you write on, the sounds and scenery around it, and Lucy.",
    keywords: "theme dark mode light paper font atmosphere companion lucy cat sounds packs looks colors",
    icon: Palette,
    load: () => import("./sections/appearance-section"),
  },

  // The circle's group, in this order. Usage goes first: everyone in the circle can see what it costs; only
  // the owner gets its Connect Railway buttons.
  {
    id: "usage",
    label: "Usage",
    group: "circle",
    audience: "everyone",
    affects: "Everyone in the circle",
    description: "What the circle costs to run, and how much room is left.",
    keywords: "cost bill railway money storage space disk memory share chip in hosting plan trial price spending limit usage",
    icon: Gauge,
    load: () => import("./sections/usage-section"),
  },

  // Apps come after Usage. What was Settings → Email is the Email app's page in here (?tab=email opens it).
  {
    id: "apps",
    label: "Apps",
    group: "circle",
    audience: "everyone",
    affects: "Everyone in the circle",
    description: "What the circle can do beyond writing: email, chat, backups, feeds and writing tools. Each is off until the owner turns it on.",
    keywords:
      "apps email resend notifications push chat discord slack telegram webhook backup calendar feed rss kindle dictionary word lookup grammar spelling languagetool recap digest send sends",
    icon: Blocks,
    load: () => import("./sections/apps-section"),
  },

  {
    id: "people",
    label: "People",
    group: "circle",
    audience: "everyone",
    affects: "Everyone in the circle",
    description: "Who is in the circle, and the links that let a friend in.",
    keywords: "members friends invite link join owner co-owner remove reset password last active",
    icon: Users,
    load: () => import("./sections/people-section"),
  },
  {
    id: "circle",
    label: "Circle",
    group: "circle",
    audience: "manage",
    affects: "Everyone in the circle",
    description: "The circle’s name, a note across the top of every page, and how friends can chip in.",
    keywords: "name rename announcement banner note news chip in pay hosting",
    icon: Settings2,
    load: () => import("./sections/circle-section"),
  },
  {
    id: "inbox",
    label: "Inbox",
    group: "circle",
    audience: "manage",
    affects: "Owner and co-owners",
    description: "Problems friends report, and errors their browsers ran into. They leave the circle only if you post one on GitHub.",
    keywords: "problems reports feedback errors bugs help github issues",
    icon: Inbox,
    load: () => import("./sections/inbox-section"),
  },
  {
    id: "address",
    label: "Web address",
    group: "circle",
    audience: "owner",
    affects: "Everyone in the circle",
    description: "Where the circle lives on the web, and how to give it your own address.",
    keywords: "domain url custom domain dns railway networking link website address",
    icon: Globe,
    load: () => import("./sections/address-section"),
  },

  {
    id: "about",
    label: "About",
    group: "about",
    audience: "everyone",
    affects: "Everyone in the circle",
    description: "Which version this circle runs, where your writing lives, the terms and the license.",
    keywords: "version terms license agpl source code open source privacy where writing lives report problem feature request",
    icon: Info,
    load: () => import("./sections/about-section"),
  },
]

export const DEFAULT_SECTION = "account"

/** Whether someone with this role in the circle (null for a member) may see a section. */
export const canSeeSection = (section: Pick<SettingsSectionDef, "audience">, role: SiteRole | null): boolean =>
  section.audience === "everyone" || (section.audience === "manage" ? siteCan(role, "manage") : siteCan(role, "owners"))

/** The sections someone may see, in order. */
export const visibleSections = (role: SiteRole | null): SettingsSectionDef[] => SECTIONS.filter((section) => canSeeSection(section, role))

export const sectionById = (id: string | null | undefined): SettingsSectionDef | null => SECTIONS.find((section) => section.id === id) ?? null

/** The sections that match what was typed in the Find box, among those the person may see. */
export function findSections(query: string, role: SiteRole | null): SettingsSectionDef[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const visible = visibleSections(role)
  if (words.length === 0) return visible
  return visible.filter((section) => {
    const haystack = `${section.label} ${section.description} ${section.keywords}`.toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}
