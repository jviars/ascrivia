// Who looks after the circle (its owners and co-owners) and its settings, read and changed from Settings.
// Both live in the database (siteRoles and siteSettings), so choosing a co-owner or posting an
// announcement needs no deploy. Renaming the circle is CommunityApi.setCircleName (forum.ts).

import { createId } from "../cloud/local-db"
import type { CommunityApi, SiteTeamMember } from "./api"
import { now, isString, type ForumKernel } from "./forum-kernel"
import { canAssignRole, cleanAnnouncement, cleanChipIn, CHIP_IN_MAX, normalizeSiteSettings, SITE_ROLES, SITE_SETTINGS_ID } from "./site"
import type { SiteRole, SiteRoleRecord, SiteSettings, User } from "./types"

export type SiteApi = Pick<CommunityApi, "getSiteInfo" | "getSiteSettings" | "updateSiteSettings" | "listSiteTeam" | "setSiteRole">

export function createSiteService(kernel: ForumKernel, serverOwnerIds: () => string[]): SiteApi {
  const { db, invalid, forbidden, notFound, loadSettings, loadViewer, requireSite, cardsFor, cardIn, notify } = kernel

  return {
    async getSiteInfo() {
      const [viewer, settings] = await Promise.all([loadViewer(), loadSettings()])
      return { announcement: settings.announcement, role: viewer.role, circleName: settings.circleName, chipIn: settings.chipIn ?? null }
    },

    async getSiteSettings() {
      await requireSite("manage")
      return loadSettings()
    },

    async updateSiteSettings(patch) {
      const viewer = await requireSite("manage", "Only the circle's owner and co-owners change its settings.")
      if (!patch || typeof patch !== "object") throw invalid("Nothing to change.")
      if (patch.chipIn !== undefined && patch.chipIn !== null) {
        if (typeof patch.chipIn !== "string") throw invalid("Write the note as plain text.")
        if (patch.chipIn.trim().length > CHIP_IN_MAX) throw invalid(`Keep the note to ${CHIP_IN_MAX} characters or fewer.`)
      }
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const stored = await db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID)
        const current = normalizeSiteSettings(stored)
        const next: SiteSettings = { ...current, updatedAt: now(), updatedBy: viewer.id, revision: current.revision + 1 }
        if (patch.announcement !== undefined) next.announcement = cleanAnnouncement(patch.announcement, current.announcement, now(), () => createId("ann"))
        if (patch.chipIn !== undefined) next.chipIn = cleanChipIn(patch.chipIn)
        if (!stored) {
          await db.put("siteSettings", { ...next, revision: 1 })
          return { ...next, revision: 1 }
        }
        if (await db.putIfRevision("siteSettings", next, stored.revision)) return next
      }
      throw kernel.slowDown("Someone else is changing the settings. Try again in a moment.")
    },

    async listSiteTeam() {
      await requireSite("manage")
      const viewer = await loadViewer()
      const records = await db.query<SiteRoleRecord>("siteRoles", { where: {}, limit: 500 })
      const fromServer = new Set(serverOwnerIds())
      if (viewer.id && kernel.isServerOwner(viewer.id)) fromServer.add(viewer.id)
      const ids = Array.from(new Set([...records.map((record) => record.userId), ...fromServer]))
      const cards = await cardsFor([...ids, ...records.map((record) => record.grantedBy ?? "")])
      const users = await kernel.byIds<User>("users", ids)
      const existing = new Set(users.map((user) => user.id))
      const members: SiteTeamMember[] = ids
        .filter((id) => existing.has(id))
        .map((id) => {
          const record = records.find((entry) => entry.userId === id)
          const server = fromServer.has(id)
          return {
            user: cardIn(cards, id),
            role: server ? "owner" : (record?.role ?? "admin"),
            grantedAt: record?.grantedAt ?? null,
            grantedBy: record?.grantedBy ? cardIn(cards, record.grantedBy) : null,
            fromServer: server,
          }
        })
      const rank: Record<SiteRole, number> = { owner: 0, admin: 1 }
      return members.sort((left, right) => rank[left.role] - rank[right.role] || left.user.displayName.localeCompare(right.user.displayName))
    },

    async setSiteRole(userId, role) {
      const viewer = await requireSite("owners", "Only the circle's owners choose its co-owners.")
      if (!isString(userId)) throw notFound("That writer could not be found.")
      if (role !== null && !SITE_ROLES.includes(role)) throw invalid("Choose owner or co-owner.")
      const user = await db.get<User>("users", userId)
      if (!user || user.house) throw notFound("That writer could not be found.")
      if (kernel.isServerOwner(userId)) throw invalid("This account is an owner on the circle's server, so its role can't be changed here.")
      const current = await db.get<SiteRoleRecord>("siteRoles", userId)
      if (current?.role === role || (!current && role === null)) return
      if (!canAssignRole(viewer.role)) throw forbidden("Only the circle's owners choose its co-owners.")
      if (userId === viewer.id && role !== "owner" && current?.role === "owner") {
        const owners = (await db.query<SiteRoleRecord>("siteRoles", { where: { role: "owner" }, limit: 10 })).length + serverOwnerIds().filter((id) => id !== userId).length
        if (owners <= 1) throw invalid("You're the only owner. Make someone else an owner before stepping down.")
      }
      if (user.suspended && role) throw invalid("Lift their suspension first.")
      if (role) await db.put("siteRoles", { id: userId, userId, role, grantedBy: viewer.id, grantedAt: now() } satisfies SiteRoleRecord)
      else await db.delete("siteRoles", userId)
      if (role) await notify(userId, "role-changed", viewer.id, null, `made you ${role === "owner" ? "an owner" : "a co-owner"} of the circle`, "/settings?tab=people")
    },
  }
}
