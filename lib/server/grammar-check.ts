// Grammar and spelling, on the server: sends a scene to the LanguageTool server the owner chose and reads what
// comes back (lib/apps/grammar.ts). It runs only when a writer who turned it on presses "Check this scene": nothing
// here is called on a timer, on save or while someone types.
//
// What leaves the circle is the scene's text and the language setting, in one form request to the owner's
// LanguageTool server, and nothing else: no name, no book title, no account. The server is an address the owner
// typed, so it goes through the safe way to send (lib/server/outbound.ts); plain http is allowed only for
// *.railway.internal, which is how a LanguageTool service in the circle's own Railway project is reached.
//
// A long scene is cut into pieces (lib/apps/grammar.ts), because LanguageTool's public server takes 20,000
// characters at a time, and sent one piece after another so a small server isn't asked for everything at once.
//
// No "server-only" here, so the tests can reach it.

import { isLanguageToolAnswer, parseMatches, splitIntoChunks, type GrammarIssue } from "../apps/grammar"
import { AppProblem, appConfig, appFailed, appWorked, getApp, isAppOn, personalPrefs, type AppsDeps } from "./apps"
import { outboundFetch, OutboundError } from "./outbound"
import type { Fetcher } from "./word-lookup"

export const LANGUAGETOOL_PUBLIC = "https://api.languagetool.org"

// The most of a scene checked in one go, in pieces of CHUNK characters: about 20,000 words.
export const CHUNK = 15_000
export const MAX_CHARS = 120_000
export const MAX_ISSUES = 300

export const LANGUAGES = ["auto", "en-US", "en-GB", "en-CA", "en-AU", "fr", "de-DE", "es", "it", "nl", "pt-PT"] as const

/** The server's address as it's kept: its origin and any path of its own, without a trailing slash or the /v2/check on the end. */
export function languageToolBase(address: string): string {
  const url = new URL(address.trim())
  const path = url.pathname.replace(/\/+$/, "").replace(/\/v2(\/check)?$/, "")
  return `${url.origin}${path}`
}

export type Where = "private" | "public" | "other"

/** Where the scenes go, in the words the page uses: the circle's own LanguageTool on Railway's private network, LanguageTool's public server, or another server. */
export function whereIs(address: string): { where: Where; host: string } {
  const host = new URL(address).hostname.toLowerCase()
  if (host.endsWith(".railway.internal")) return { where: "private", host }
  if (host === "api.languagetool.org" || host === "languagetool.org" || host.endsWith(".languagetool.org")) return { where: "public", host }
  return { where: "other", host }
}

export interface Checked {
  issues: GrammarIssue[]
  // The language LanguageTool worked in, when it said.
  language: string | null
  // More was found than is shown.
  more: boolean
}

// The language LanguageTool says it worked in: the one it detected, else the one it was given.
function languageOf(json: unknown): string | null {
  const language = (json as { language?: { code?: unknown; detectedLanguage?: { code?: unknown } } }).language
  const code = language?.detectedLanguage?.code ?? language?.code
  return typeof code === "string" && code.length <= 20 ? code : null
}

const TOO_BUSY ="LanguageTool is busy right now. Wait a minute, then check again."

function failure(status: number): AppProblem {
  if (status === 429) return new AppProblem(TOO_BUSY, 429)
  if (status === 413) return new AppProblem("LanguageTool wouldn’t take a scene that long. Split it into shorter scenes.", 413)
  if (status >= 500) return new AppProblem("LanguageTool had a problem with that scene. Try again in a minute.", 502)
  return new AppProblem(`That address answered, but not like a LanguageTool server (it said ${status}). The circle’s owner can check the address in Settings, under Apps.`, 502)
}

/** Sends the text to LanguageTool in pieces and returns what it found. Throws an AppProblem, with words for the writer, when it can't. */
export async function checkWithLanguageTool(server: string, source: string, language: string, fetcher: Fetcher = outboundFetch): Promise<Checked> {
  if (source.length > MAX_CHARS) throw new AppProblem("That scene is too long to check in one go. Split it into shorter scenes, or check part of it.", 413)
  const issues: GrammarIssue[] = []
  let detected: string | null = null
  for (const chunk of splitIntoChunks(source, CHUNK)) {
    if (chunk.text.trim() === "") continue
    const form = new URLSearchParams({ text: chunk.text, language })
    // A language the server works out for itself can't tell English from British English, so say which to lean to.
    if (language === "auto") form.set("preferredVariants", "en-US,de-DE,pt-PT")
    let response
    try {
      response = await fetcher(`${languageToolBase(server)}/v2/check`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: form.toString(),
        allowRailwayInternal: true,
        timeoutMs: 30_000,
        maxBytes: 4 * 1024 * 1024,
      })
    } catch (error) {
      if (error instanceof OutboundError) throw new AppProblem("LanguageTool couldn’t be reached just now. The circle’s owner can check its address in Settings, under Apps.", 502)
      throw error
    }
    if (!response.ok) throw failure(response.status)
    let json: unknown
    try {
      json = response.json()
    } catch {
      throw failure(200)
    }
    if (!isLanguageToolAnswer(json)) throw failure(200)
    detected ??= languageOf(json)
    for (const issue of parseMatches(json, chunk.text.length)) issues.push({ ...issue, offset: issue.offset + chunk.offset })
  }
  issues.sort((left, right) => left.offset - right.offset)
  return { issues: issues.slice(0, MAX_ISSUES), language: detected, more: issues.length > MAX_ISSUES }
}

/** The owner's Test button: sends one short sentence with mistakes in it and says how the server answered. */
export async function testLanguageTool(server: string, fetcher: Fetcher = outboundFetch): Promise<string> {
  const host = new URL(server).hostname
  const found = await checkWithLanguageTool(server, "This are a test of the speling checker.", "en-US", fetcher)
  if (found.issues.length === 0) return `LanguageTool at ${host} answered, but it found nothing wrong in a sentence with mistakes in it. Check that the server has its language files.`
  return `LanguageTool at ${host} answered and found ${found.issues.length} ${found.issues.length === 1 ? "thing" : "things"} to fix in the test sentence.`
}

export interface SceneChecked extends Checked {
  // Where the scene went, so the page can say it.
  where: Where
  host: string
}

/**
 * A writer's "Check this scene": for a writer who turned it on, in a circle whose owner has, sends the text to the
 * owner's LanguageTool server. A server that can't be reached marks the app as needing attention (and tells the
 * owner, at most once a day); one that answers again clears it.
 */
export async function checkScene(deps: AppsDeps, userId: string, source: unknown, fetcher: Fetcher = outboundFetch): Promise<SceneChecked> {
  if (typeof source !== "string" || source.trim() === "") throw new AppProblem("There’s nothing on this page to check yet.", 400)
  if (!(await isAppOn(deps, "languagetool"))) throw new AppProblem("The circle’s owner hasn’t turned on Grammar and spelling.", 409)
  const prefs = await personalPrefs(deps, "languagetool", userId)
  if (!prefs?.enabled) throw new AppProblem("Turn on Grammar and spelling for yourself first. It’s in Settings, under Apps.", 409)
  const server = (await appConfig(deps, "languagetool"))?.server
  if (typeof server !== "string" || !server) throw new AppProblem("The circle’s owner hasn’t chosen a LanguageTool server yet.", 409)
  const chosen = prefs.values.language
  const language = typeof chosen === "string" && (LANGUAGES as readonly string[]).includes(chosen) ? chosen : "auto"
  const place = whereIs(server)
  try {
    const checked = await checkWithLanguageTool(server, source, language, fetcher)
    if ((await getApp(deps, "languagetool")).status === "error") await appWorked(deps, "languagetool")
    return { ...checked, ...place }
  } catch (error) {
    // The server not answering is the owner's to fix; a scene it didn't like is not.
    if (error instanceof AppProblem && error.status === 502) {
      await appFailed(deps, "languagetool", `LanguageTool at ${place.host} didn’t answer when a writer checked a scene. Check that the service is running, and that the address is right.`)
    }
    throw error
  }
}
