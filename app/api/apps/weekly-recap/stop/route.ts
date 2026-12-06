// The "Stop the Sunday recap" link in every recap email: a signed address for one writer that works with one click
// and without signing in. GET shows a page with a button (and stops nothing, because mail scanners open every
// link); POST, from that button or from a mail app's own Unsubscribe, turns the recap off for that writer only.

import { stopRoute } from "@/lib/server/email-stop-routes"

export const dynamic = "force-dynamic"

export const GET = (request: Request) => stopRoute(request, "weekly-recap", "GET")
export const POST = (request: Request) => stopRoute(request, "weekly-recap", "POST")
