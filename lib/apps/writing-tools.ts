// Which of the writing tools the writing room and the Publish page should offer this writer, and what they need to
// say about each: the answer of GET /api/apps/writing-tools. A tool is offered only when the owner turned its
// app on and, for the ones that are personal, the writer turned it on for themselves.
//
// No "server-only" and no imports, so the tests and the browser can reach it.

export interface WritingTools {
  // Word lookup is on for the circle.
  dictionary: boolean
  // Grammar and spelling is on for this writer, and where a checked scene goes: the circle's own LanguageTool on
  // Railway's private network, LanguageTool's public server, or another server the owner chose.
  grammar: { where: "private" | "public" | "other"; host: string } | null
  // Send to Kindle: "ready" once the writer turned it on and saved an address; "needs-setup" until then. `sentTo` is
  // their address with most of it hidden; `from` is the address the circle's email comes from, which Amazon has to approve.
  kindle: { state: "ready" | "needs-setup"; sentTo: string | null; from: string | null } | null
}

export const NO_WRITING_TOOLS: WritingTools = { dictionary: false, grammar: null, kindle: null }
