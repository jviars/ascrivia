import "server-only"

// What the routes under app/api/apps share: the services the apps code runs on, and reading which app a
// request is about. The logic itself is apps-service.ts, apps.ts and app-outbox.ts, which the tests run
// without a web server.

import { cleanCircleName, DEFAULT_CIRCLE_NAME, normalizeSiteSettings, SITE_SETTINGS_ID } from "../community/site"
import type { SiteSettings } from "../community/types"
import { isAppId, type AppId } from "../apps/registry"
import { refuse } from "./access-routes"
import { serverApp } from "./apps/index"
import type { AppsServiceDeps } from "./apps-service"
import { parseAdminIds } from "./cloud-dispatch"
import { getServerDb } from "./db"
import { deriveSecret, getAuthAdmin } from "./stack"

/** The services an app's code runs on: the database, the keys settings are sealed with, and who to ask for an address. */
export function appsDeps(): AppsServiceDeps {
  const db = getServerDb()
  return {
    db,
    keyHex: deriveSecret("apps"),
    emailKeyHex: deriveSecret("email-config"),
    env: process.env,
    adminIds: parseAdminIds(process.env.ASCRIVIA_ADMIN_IDS),
    hook: serverApp,
    emailOf: async (userId) => {
      const { data, error } = await getAuthAdmin().auth.admin.getUserById(userId)
      // Only a sign-in that's gone has no address; trouble reaching the sign-in service is tried again later.
      if (error && error.status !== 404) throw error
      return data.user?.email ?? null
    },
    circleName: async () => cleanCircleName(normalizeSiteSettings(await db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID)).circleName) ?? DEFAULT_CIRCLE_NAME,
  }
}

/** The app a route's [id] names, or the answer to send back. */
export async function appFrom(params: Promise<{ id: string }>): Promise<AppId | Response> {
  const { id } = await params
  return isAppId(id) ? id : refuse(404, "There’s no app by that name.")
}
