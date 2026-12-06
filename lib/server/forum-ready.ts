import "server-only"

import type { CloudDb } from "@/lib/cloud/local-db"
import { ensureForum } from "@/lib/community/forum-setup"

// Readies the database for groups with threads once per server instance (lib/community/forum-setup.ts).
// After the first time it's one small read; a failure is retried on the next request.
let forumReady: Promise<void> | null = null

export const readyForum = (db: CloudDb): Promise<void> => {
  forumReady ??= ensureForum(db).catch((error: unknown) => {
    forumReady = null
    throw error
  })
  return forumReady
}
