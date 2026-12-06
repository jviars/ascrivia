// A writer's private calendar feed: GET /api/apps/calendar/feed/<token>.ics. No sign-in; the token in the address
// is the key (lib/server/feed-tokens.ts), and an address that doesn't work says nothing about why.

import { feedResponse } from "@/lib/server/feed-routes"

export const dynamic = "force-dynamic"

export const GET = (request: Request, { params }: { params: Promise<{ token: string }> }) => feedResponse("calendar", request, params)
