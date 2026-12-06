// What a new account gets in the circle's database: its profile, and one piece of news that it's here.
// Everyone with an account is in the circle, so there's no membership to add. Made when the owner sets
// the circle up, when someone joins from an invite link (lib/server/circle-access.ts), and by the first
// sign-in of an account the server made but couldn't finish (lib/server/cloud-dispatch.ts).

import { createId } from "../cloud/local-db"
import { buildNewUser } from "./profile"
import type { ActivityEvent, User } from "./types"

export function newMemberRecords(input: { id: string; handle: string; displayName: string; at: string }): { user: User; joined: ActivityEvent } {
  const user = buildNewUser({ id: input.id, handle: input.handle, displayName: input.displayName, createdAt: input.at })
  const joined: ActivityEvent = { id: createId("act"), actorId: user.id, kind: "joined", cheers: [], createdAt: user.createdAt }
  return { user, joined }
}
