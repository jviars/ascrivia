import "server-only"

// The one place the server's routes get their database. Each call is one request's view of it:
// `changed` collects the collections the request wrote, so the response can tell open pages what to
// reload (lib/server/cloud-dispatch.ts). The connections behind it are shared by every request
// (lib/server/postgres.ts).

import type { CloudCollection, CloudDb } from "@/lib/cloud/local-db"
import { createPostgresDb } from "@/lib/cloud/postgres-db"
import { recoverFromBackup, serverFileStore } from "./file-storage"
import { sharedSql } from "./postgres"

export interface ServerDb extends CloudDb {
  readonly changed: ReadonlySet<CloudCollection>
}

// Whether this server has a database to keep writing in (the Railway template and docker compose set
// DATABASE_URL).
export const serverDbConfigured = () => Boolean(process.env.DATABASE_URL?.trim())

// The circle's Postgres, read and written directly, with files' bytes in the circle's bucket when it has
// one (lib/server/files.ts). Throws when DATABASE_URL isn't set, which routes answer as the server not
// being ready.
export function getServerDb(): ServerDb {
  return createPostgresDb(sharedSql(), { files: serverFileStore, recover: recoverFromBackup })
}
