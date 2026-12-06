// Which writing tools to offer a writer (lib/apps/writing-tools.ts). One small answer for the writing room and the
// Publish page to ask once, instead of each tool asking for itself. It tells a writer only about themselves: whether
// the apps are on for the circle, and whether they turned the personal ones on.
//
// No "server-only" here, so the tests can reach it.

import type { WritingTools } from "../apps/writing-tools"
import { appConfig, isAppOn, personalPrefs, type AppsDeps } from "./apps"
import { whereIs } from "./grammar-check"
import { kindleSetup } from "./kindle"

export async function writingToolsFor(deps: AppsDeps, userId: string): Promise<WritingTools> {
  const [dictionary, grammarOn, kindleOn] = await Promise.all([isAppOn(deps, "dictionary"), isAppOn(deps, "languagetool"), isAppOn(deps, "kindle")])
  let grammar: WritingTools["grammar"] = null
  if (grammarOn && (await personalPrefs(deps, "languagetool", userId))?.enabled) {
    const server = (await appConfig(deps, "languagetool"))?.server
    if (typeof server === "string") {
      const { where, host } = whereIs(server)
      grammar = { where, host }
    }
  }
  return { dictionary, grammar, kindle: kindleOn ? await kindleSetup(deps, userId) : null }
}
