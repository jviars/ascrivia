import "server-only"

// What the two "Stop these emails" routes share (app/api/apps/email-notifications/stop and
// app/api/apps/weekly-recap/stop): the page the link opens, and the button on it. The logic is
// lib/server/email-stop.ts, which the tests run without a web server.

import { notReady, TOO_MANY } from "./access-routes"
import { appsDeps } from "./apps-routes"
import { readStopToken, stopEmails, stopPage, type StoppableApp } from "./email-stop"
import { slidingWindow, visitorAddress } from "./rate-limit"

const perVisitor = slidingWindow(30, 60 * 1000)

const page = (html: string, status = 200) =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" } })

/**
 * GET shows the question, with a button, and stops nothing: mail scanners open every link in an email.
 * POST (the button, or a mail app's own Unsubscribe) stops it.
 */
export async function stopRoute(request: Request, appId: StoppableApp, method: "GET" | "POST"): Promise<Response> {
  const waiting = notReady()
  if (waiting) return waiting
  if (perVisitor(`stop-emails:${visitorAddress(request)}`)) return new Response(TOO_MANY, { status: 429, headers: { "content-type": "text/plain; charset=utf-8" } })
  try {
    const deps = appsDeps()
    const circle = (await deps.circleName?.()) ?? "your circle"
    const settingsHref = `/settings?tab=apps&app=${appId}`
    const token = new URL(request.url).searchParams.get("t")
    if (method === "GET") {
      const known = await readStopToken(deps.keyHex, appId, token)
      return known ? page(stopPage(appId, "ask", { circle, token: token ?? "", settingsHref })) : page(stopPage(appId, "invalid", { circle, settingsHref }), 400)
    }
    const stopped = await stopEmails(deps, deps.keyHex, appId, token)
    return stopped.ok ? page(stopPage(appId, "done", { circle, settingsHref })) : page(stopPage(appId, "invalid", { circle, settingsHref }), 400)
  } catch (error) {
    console.error("Stopping emails failed:", error)
    return new Response("Ascrivia is still starting. Try again in a moment.", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } })
  }
}
