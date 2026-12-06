// Where writing rooms keep what's typed in them, so a restart or a redeploy loses nothing: the
// circle's Postgres (supabase/migrations/0009_collab_rooms.sql), or memory for tests and for a server
// with no database. A room is a snapshot of its whole document plus the edits made since, in order;
// every so often the room folds those edits into a new snapshot (compaction).
//
// During a deploy Railway runs the old server and the new one side by side for a moment, and both may
// hold the same room. Edits from both are simply added (Yjs edits merge in any order). Compaction is
// the careful part: it takes a lock, folds in whatever the other server stored that this one hasn't
// seen (its edits, or a snapshot it wrote), and deletes only the edits it read, so neither server's
// writing is ever thrown away.

import postgres, { type Sql } from "postgres"
import * as Y from "yjs"

// What a room's copy has seen of the store: the stored edits it read or wrote, and the snapshot it
// last read or wrote. Anything else in the store came from another server.
export interface RoomSeen {
  updateIds: number[]
  snapshotVersion: number
}

export interface StoredRoom extends RoomSeen {
  seeded: boolean
  savedRevision: number
  // The whole document: the snapshot (when there is one), then each edit stored since, in order.
  updates: Uint8Array[]
}

export interface RoomStore {
  load(room: string): Promise<StoredRoom>
  // Stores one edit (or several merged into one) and says which it is.
  append(room: string, update: Uint8Array): Promise<number>
  // Replaces the room's stored edits with one snapshot of `state`. Returns the new snapshot's version
  // and anything another server had stored that `state` lacks (already in the new snapshot).
  compact(room: string, state: Uint8Array, seen: RoomSeen): Promise<{ snapshotVersion: number; foreign: Uint8Array[] }>
  // Whether the room has been filled from a saved project, and the newest revision saved to the
  // account. Neither ever goes back.
  writeMeta(room: string, seeded: boolean, savedRevision: number): Promise<void>
  // Erases everything stored for these rooms.
  forget(rooms: string[]): Promise<void>
  // Lets go of the database connection, if there is one.
  close(): Promise<void>
}

const EMPTY: StoredRoom = { seeded: false, savedRevision: 0, updates: [], updateIds: [], snapshotVersion: 0 }

const copy = (bytes: Uint8Array) => new Uint8Array(bytes)

// Folds what another server stored into this one's snapshot, this server's own copy first.
const mergeInto = (state: Uint8Array, foreign: Uint8Array[]) => (foreign.length > 0 ? Y.mergeUpdates([state, ...foreign]) : state)

/* ---------- memory ------------------------------------------------------------------------------ */

interface MemoryRoom {
  seeded: boolean
  savedRevision: number
  snapshot: Uint8Array | null
  snapshotVersion: number
  updates: { id: number; data: Uint8Array }[]
}

// Kept in this process only: for the tests (which restart rooms against the same store), and for a
// server running without a database.
export function memoryRoomStore(): RoomStore {
  const rooms = new Map<string, MemoryRoom>()
  let nextId = 1
  const roomOf = (room: string): MemoryRoom => {
    let found = rooms.get(room)
    if (!found) {
      found = { seeded: false, savedRevision: 0, snapshot: null, snapshotVersion: 0, updates: [] }
      rooms.set(room, found)
    }
    return found
  }
  return {
    async load(room) {
      const found = rooms.get(room)
      if (!found) return { ...EMPTY, updates: [], updateIds: [] }
      return {
        seeded: found.seeded,
        savedRevision: found.savedRevision,
        updates: [...(found.snapshot ? [copy(found.snapshot)] : []), ...found.updates.map((row) => copy(row.data))],
        updateIds: found.updates.map((row) => row.id),
        snapshotVersion: found.snapshotVersion,
      }
    },
    async append(room, update) {
      const id = nextId++
      roomOf(room).updates.push({ id, data: copy(update) })
      return id
    },
    async compact(room, state, seen) {
      const found = roomOf(room)
      const known = new Set(seen.updateIds)
      const foreign = [
        ...(found.snapshot && found.snapshotVersion !== seen.snapshotVersion ? [copy(found.snapshot)] : []),
        ...found.updates.filter((row) => !known.has(row.id)).map((row) => copy(row.data)),
      ]
      found.snapshot = copy(mergeInto(state, foreign))
      found.snapshotVersion += 1
      found.updates = []
      return { snapshotVersion: found.snapshotVersion, foreign }
    },
    async writeMeta(room, seeded, savedRevision) {
      const found = roomOf(room)
      found.seeded = found.seeded || seeded
      found.savedRevision = Math.max(found.savedRevision, savedRevision)
    },
    async forget(list) {
      for (const room of list) rooms.delete(room)
    },
    async close() {},
  }
}

/* ---------- Postgres ---------------------------------------------------------------------------- */

// No TLS on a private network (this machine, a docker compose service name, Railway's
// *.railway.internal); anything else, a hosted database, requires it. As scripts/migrate.mjs decides.
const needsTls = (url: string) => {
  const host = new URL(url).hostname
  const local = !host.includes(".") || host === "127.0.0.1" || host === "localhost" || host.endsWith(".railway.internal") || /sslmode=disable/.test(url)
  return !local
}

const bytes = (data: Uint8Array) => Buffer.from(data.buffer, data.byteOffset, data.byteLength)

// The rooms' tables in the circle's Postgres (ascrivia_private, out of reach of anything but the
// server). A small pool of its own: rooms write a little and often, and never hold a connection long.
export function postgresRoomStore(url: string): RoomStore {
  const sql: Sql = postgres(url, {
    max: 3,
    prepare: false,
    ssl: needsTls(url) ? "require" : false,
    idle_timeout: 60,
    connect_timeout: 10,
    onnotice: () => {},
  })
  // A list goes as one JSON parameter, read back with jsonb_array_elements_text.
  const jsonList = (values: (string | number)[]) => sql.json(values.map(String))
  return {
    async load(room) {
      // One consistent view, so a compaction on another server can't fall between the two reads.
      return sql.begin("isolation level repeatable read read only", async (tx) => {
        const [meta] = await tx<{ seeded: boolean; saved_revision: number; snapshot: Buffer | null; snapshot_version: number }[]>`
          select seeded, saved_revision, snapshot, snapshot_version
          from ascrivia_private.collab_rooms where project_id = ${room}`
        if (!meta) return { ...EMPTY, updates: [], updateIds: [] }
        const rows = await tx<{ id: string; data: Buffer }[]>`
          select id, data from ascrivia_private.collab_room_updates where project_id = ${room} order by id`
        return {
          seeded: meta.seeded,
          savedRevision: Number(meta.saved_revision),
          updates: [...(meta.snapshot ? [meta.snapshot] : []), ...rows.map((row) => row.data)],
          updateIds: rows.map((row) => Number(row.id)),
          snapshotVersion: meta.snapshot_version,
        }
      })
    },

    async append(room, update) {
      const [row] = await sql<{ id: string }[]>`
        with room as (
          insert into ascrivia_private.collab_rooms (project_id) values (${room}) on conflict (project_id) do nothing
        )
        insert into ascrivia_private.collab_room_updates (project_id, data) values (${room}, ${bytes(update)})
        returning id`
      return Number(row.id)
    },

    async compact(room, state, seen) {
      return sql.begin(async (tx) => {
        // One compaction of a room at a time, across every server sharing the database.
        await tx`select pg_advisory_xact_lock(hashtextextended(${`collab:${room}`}, 0))`
        await tx`insert into ascrivia_private.collab_rooms (project_id) values (${room}) on conflict (project_id) do nothing`
        const [meta] = await tx<{ snapshot_version: number }[]>`
          select snapshot_version from ascrivia_private.collab_rooms where project_id = ${room} for update`
        const foreign: Uint8Array[] = []
        // Another server wrote a snapshot since this one last read or wrote it: keep what's in it.
        if (meta.snapshot_version !== seen.snapshotVersion) {
          const [stored] = await tx<{ snapshot: Buffer | null }[]>`
            select snapshot from ascrivia_private.collab_rooms where project_id = ${room}`
          if (stored?.snapshot) foreign.push(stored.snapshot)
        }
        const ids = (await tx<{ id: string }[]>`
          select id from ascrivia_private.collab_room_updates where project_id = ${room} order by id`).map((row) => Number(row.id))
        const known = new Set(seen.updateIds)
        const unknown = ids.filter((id) => !known.has(id))
        if (unknown.length > 0) {
          const rows = await tx<{ data: Buffer }[]>`
            select data from ascrivia_private.collab_room_updates
            where id in (select value::bigint from jsonb_array_elements_text(${jsonList(unknown)})) order by id`
          foreign.push(...rows.map((row) => row.data))
        }
        const snapshotVersion = meta.snapshot_version + 1
        await tx`
          update ascrivia_private.collab_rooms
          set snapshot = ${bytes(mergeInto(state, foreign))}, snapshot_version = ${snapshotVersion}, updated_at = now()
          where project_id = ${room}`
        // Exactly the edits read above. One another server stores meanwhile stays for the next time.
        if (ids.length > 0) {
          await tx`
            delete from ascrivia_private.collab_room_updates
            where id in (select value::bigint from jsonb_array_elements_text(${jsonList(ids)}))`
        }
        return { snapshotVersion, foreign }
      })
    },

    async writeMeta(room, seeded, savedRevision) {
      await sql`
        insert into ascrivia_private.collab_rooms (project_id, seeded, saved_revision) values (${room}, ${seeded}, ${savedRevision})
        on conflict (project_id) do update set
          seeded = collab_rooms.seeded or excluded.seeded,
          saved_revision = greatest(collab_rooms.saved_revision, excluded.saved_revision),
          updated_at = now()`
    },

    async forget(list) {
      if (list.length === 0) return
      // Their stored edits go with them (on delete cascade).
      await sql`
        delete from ascrivia_private.collab_rooms
        where project_id in (select value from jsonb_array_elements_text(${jsonList(list)}))`
    },

    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}
