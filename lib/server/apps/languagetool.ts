// Grammar and spelling (LanguageTool), on the server. The owner chooses the LanguageTool server (their own
// service in the same Railway project, reached over its private network, or LanguageTool's public one); each
// writer turns it on for themselves; and "Check this scene" goes through app/api/apps/languagetool/check
// (lib/server/grammar-check.ts). Here: the owner's address is checked as it's saved, and the Test button.

import { appConfig } from "../apps"
import { languageToolBase, testLanguageTool, whereIs } from "../grammar-check"
import { checkOutboundAddress } from "../outbound"
import type { ServerApp } from "./types"

const app: ServerApp = {
  ready: true,
  // The address has to be somewhere Ascrivia may send to: https anywhere public, or plain http only to a
  // *.railway.internal name (the circle's own LanguageTool service). It's kept as the server's base address.
  async prepare({ values }) {
    const address = values.server
    if (typeof address !== "string") return values
    const base = languageToolBase(address)
    await checkOutboundAddress(base, { allowRailwayInternal: true })
    return { ...values, server: base }
  },
  async test(context) {
    return testLanguageTool(String(context.config.server))
  },
  // What a writer who turned it on is told about where their scenes go.
  async describePersonal(context) {
    const server = (await appConfig(context, "languagetool"))?.server
    return typeof server === "string" ? { ...whereIs(server) } : {}
  },
}

export default app
