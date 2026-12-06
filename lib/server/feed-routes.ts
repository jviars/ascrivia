import "server-only"

// The routes of the Calendar feed and the Shelf feed, written once for both (the files under
// app/api/apps/calendar and app/api/apps/rss are a line each). The logic is lib/server/feed-service.ts.
//
//   GET    /api/apps/<app>/feed/<token>.<kind>   the feed itself. No sign-in: the token is the key.
//   GET    /api/apps/<app>/address               the signed-in writer's own address, if they have one.
//   POST   /api/apps/<app>/address               makes their address ({ renew: true } replaces it with a new one).
//   DELETE /api/apps/<app>/address               stops their address.

import { siteUrl } from "../site-address"
import { BAD_REQUEST, notReady, readBody, refuse, reply, requireMember, STARTING, TOO_MANY } from "./access-routes"
import { appsDeps } from "./apps-routes"
import { revokeFeedAddress, type FeedApp } from "./feed-tokens"
import { makeMyFeed, readMyFeed, serveFeed } from "./feed-service"
import { slidingWindow, visitorAddress } from "./rate-limit"

const plain = (status: number, text: string) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } })

/** The feed for the token in the address. Every way of not getting one is the same plain 404. */
export async function feedResponse(appId: FeedApp, request: Request, params: Promise<{ token: string }>): Promise<Response> {
  const waiting = notReady()
  if (waiting) return plain(503, "Ascrivia is still starting. Try again in a moment.")
  try {
    const { token } = await params
    const answer = await serveFeed(appsDeps(), appId, { token, origin: siteUrl(request), visitor: visitorAddress(request) })
    if (answer.status === 429) return plain(429, "Too many tries. Wait a little while, then try again.")
    if (answer.status !== 200) return plain(404, "Not found")
    // A calendar app or feed reader looks again on its own; a few minutes old is fine, and a copy is for that one reader only.
    return new Response(answer.body, { headers: { "content-type": answer.contentType, "cache-control": "private, max-age=300" } })
  } catch (error) {
    console.error("A feed couldn't be made:", error)
    return plain(503, "Ascrivia is still starting. Try again in a moment.")
  }
}

const perWriter = slidingWindow(30, 60 * 60 * 1000)

/** GET, POST and DELETE for a writer's own address. */
export function addressRoutes(appId: FeedApp) {
  const guarded = async (request: Request, run: (userId: string) => Promise<Response>): Promise<Response> => {
    const waiting = notReady()
    if (waiting) return waiting
    try {
      const who = await requireMember(request)
      if (who instanceof Response) return who
      return await run(who.userId)
    } catch (error) {
      console.error("A feed address couldn't be read or changed:", error)
      return refuse(503, STARTING)
    }
  }
  return {
    GET: (request: Request) =>
      guarded(request, async (userId) => {
        const mine = await readMyFeed(appsDeps(), appId, userId)
        return mine.ok ? reply({ feed: mine.feed }) : refuse(mine.status, mine.message)
      }),
    POST: (request: Request) =>
      guarded(request, async (userId) => {
        const body = await readBody(request)
        if (!body) return refuse(400, BAD_REQUEST)
        if (perWriter(`feed-address:${appId}:${userId}`)) return refuse(429, TOO_MANY)
        const made = await makeMyFeed(appsDeps(), appId, userId, { renew: body.renew === true })
        return made.ok ? reply({ feed: made.feed }) : refuse(made.status, made.message)
      }),
    DELETE: (request: Request) =>
      guarded(request, async (userId) => {
        await revokeFeedAddress(appsDeps(), appId, userId)
        return reply({ feed: null })
      }),
  }
}
