import "server-only"

// What the routes under app/api/usage and app/api/railway share: who may ask (everyone in the circle sees
// what it costs; only the owner connects Railway), the services they use, and the checks that this circle
// is running on Railway at all. The logic itself is hosting.ts, railway-access.ts and usage-report.ts.

import { cleanCircleName, DEFAULT_CIRCLE_NAME, normalizeSiteSettings, SITE_SETTINGS_ID } from "../community/site"
import type { SiteSettings } from "../community/types"
import { refuse } from "./access-routes"
import { parseAdminIds } from "./cloud-dispatch"
import { getServerDb } from "./db"
import { sharedSql } from "./postgres"
import { railwayIds } from "./railway"
import type { RailwayDeps } from "./railway-access"
import { deriveSecret, platformOf } from "./stack"
import { fileDeps } from "./file-storage"
import { fileStorageView } from "./files"
import { bookUsageByOwner, imageUsageByOwner, storageUsage, writingUsageByOwner } from "./usage-queries"
import type { UsageDeps } from "./usage-report"

/** The Railway connection's services: the database, the key its sealed access opens with, and the environment. */
export const railwayDeps = (): RailwayDeps => ({ db: getServerDb(), keyHex: deriveSecret("railway-access"), env: process.env })

/** Everything the usage report needs, with the database measured through the shared pool. */
export function usageDeps(): UsageDeps {
  return {
    ...railwayDeps(),
    adminIds: parseAdminIds(process.env.ASCRIVIA_ADMIN_IDS),
    measure: async () => {
      const sql = sharedSql()
      const [storage, writing, images, books] = await Promise.all([storageUsage(sql), writingUsageByOwner(sql), imageUsageByOwner(sql), bookUsageByOwner(sql)])
      return { storage, writing, images, books }
    },
    files: () => fileStorageView(fileDeps()),
  }
}

/** A refusal unless this circle runs on Railway and knows which project it is: Connect Railway means nothing anywhere else. */
export function onRailway(): Response | null {
  return platformOf() === "railway" && railwayIds() ? null : refuse(404, "This circle doesn’t run on Railway.")
}

/** The circle's name, for "Ascrivia for Tuesday Writers" on Railway's consent screen. */
export async function circleNameOf(): Promise<string> {
  const settings = normalizeSiteSettings(await getServerDb().get<SiteSettings>("siteSettings", SITE_SETTINGS_ID))
  return cleanCircleName(settings.circleName) ?? DEFAULT_CIRCLE_NAME
}
