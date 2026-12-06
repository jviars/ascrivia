// What changed in the version the circle runs, for Settings → About: GET /api/changelog. It reads CHANGELOG.md, which
// is public (the project is open source) and ships next to the app, and answers with that version's section cut down
// to a few plain lines (lib/changelog.ts). When the file has no section for the version (a build from between
// releases), it is the newest section, and `exact` says so.

import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { parseChangelog, sectionFor, shortened } from "@/lib/changelog"
import { refuse, reply, TOO_MANY } from "@/lib/server/access-routes"
import { slidingWindow, visitorAddress } from "@/lib/server/rate-limit"
import { SOURCE_URL } from "@/lib/terms"

export const dynamic = "force-dynamic"

const perVisitor = slidingWindow(30, 60 * 1000)

export async function GET(request: Request) {
  if (perVisitor(`changelog:${visitorAddress(request)}`)) return refuse(429, TOO_MANY)
  const version = process.env.ASCRIVIA_VERSION ?? ""
  let text: string
  try {
    text = await readFile(join(process.cwd(), "CHANGELOG.md"), "utf8")
  } catch {
    return reply({ version, section: null, exact: false, url: `${SOURCE_URL}/blob/main/CHANGELOG.md` })
  }
  const sections = parseChangelog(text)
  const exact = sectionFor(sections, version)
  const section = exact ?? sections[0] ?? null
  return reply({ version, section: section ? shortened(section) : null, exact: Boolean(exact), url: `${SOURCE_URL}/blob/main/CHANGELOG.md` })
}
