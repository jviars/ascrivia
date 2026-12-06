// The "Stop these emails" link in every email from Email me: a signed address for one writer that works with one
// click and without signing in. GET shows a page with a button (and stops nothing, because mail scanners open every
// link); POST, from that button or from a mail app's own Unsubscribe, turns the app off for that writer only.

import { stopRoute } from "@/lib/server/email-stop-routes"

export const dynamic = "force-dynamic"

export const GET = (request: Request) => stopRoute(request, "email-notifications", "GET")
export const POST = (request: Request) => stopRoute(request, "email-notifications", "POST")
