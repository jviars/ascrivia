// Calendar feed, on the server. There is nothing for the owner to set up: turning it on makes it available, and each
// writer turns it on for themselves and gets a private address of their own (lib/server/feed-tokens.ts). The feed
// itself is app/api/apps/calendar/feed/<token>.ics, built by lib/server/feed-service.ts.

import { revokeAllFeedAddresses, revokeFeedAddress } from "../feed-tokens"
import type { ServerApp } from "./types"

// An address is the key to the feed, so one that leaked must not come back to life with the switch: turning the app
// off (a writer's own, or the owner's for everyone) ends the addresses for good, and turning it on makes new ones.
const app: ServerApp = {
  ready: true,
  afterOff: (context) => revokeAllFeedAddresses(context, "calendar"),
  afterOffPersonal: (context) => revokeFeedAddress(context, "calendar", context.userId),
}

export default app
