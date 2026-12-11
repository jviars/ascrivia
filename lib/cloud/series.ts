// Books gathered into a series, sharing one story bible. A series belongs to one writer and lists
// their books in reading order; its characters, places and items show in every one of those books'
// story bibles beside the book's own, and @-tags in any of them reach the same sheet. The series bible is
// kept apart from the books, so saving a book never touches it and co-writers never overwrite it: the
// owner changes it, and co-writers and editors of a book in the series read it.
//
// A book is in at most one series. Deleting a project for good takes it out of its series
// (lib/cloud/projects.ts).

import { loadProjectListing, writeAccess } from "../collab/access"
import { normalizeEntities, type StoryEntity } from "../project-types"
import { createId, type CloudDb, type CloudRecord } from "./local-db"
import type { ProjectRecord } from "./project-storage"

export interface Series extends CloudRecord {
  ownerId: string
  name: string
  // The books, in reading order.
  projectIds: string[]
  entities: Record<string, StoryEntity>
  revision: number
  createdAt: string
  updatedAt: string
}

export interface SeriesView {
  id: string
  name: string
  projectIds: string[]
  entities: Record<string, StoryEntity>
  revision: number
  // The owner's books in it, in order, with their names. null for co-writers and editors, who see the
  // bible but not the owner's other projects.
  books: { id: string; name: string; trashed: boolean }[] | null
  // The owner.
  canEdit: boolean
}

export interface SeriesInput {
  id?: string
  name: string
  projectIds: string[]
}

// The series a book is in, as a .ascrivia file keeps it (lib/project-io.ts): enough to put the book
// back in its series when it's imported, here or in another circle, with the series' story bible.
export interface SeriesPlace {
  id: string
  name: string
  // The book's place among the series' books, from 0.
  position: number
  entities: Record<string, StoryEntity>
}

export interface SeriesApi {
  // The signed-in writer's own series.
  listSeries(): Promise<SeriesView[]>
  // The series a project is in, for its owner, co-writers and editors; null when it isn't in one.
  getSeriesFor(projectId: string): Promise<SeriesView | null>
  // Makes a series, or renames it and sets its books and their order.
  saveSeries(input: SeriesInput): Promise<SeriesView>
  // The series goes, with its bible; the books stay as they are.
  deleteSeries(seriesId: string): Promise<void>
  // Adds or changes one sheet in the series bible, or takes one out.
  saveSeriesEntity(seriesId: string, entity: StoryEntity): Promise<SeriesView>
  deleteSeriesEntity(seriesId: string, entityId: string): Promise<SeriesView>
}

export const SERIES_METHODS = ["listSeries", "getSeriesFor", "saveSeries", "deleteSeries", "saveSeriesEntity", "deleteSeriesEntity"] as const

const MAX_SERIES = 50
const MAX_BOOKS = 40
const MAX_ENTITIES = 600
const NAME_MAX = 80

type Fail = (code: "not-found" | "forbidden" | "invalid" | "conflict", message: string) => Error

const now = () => new Date().toISOString()

export function createSeriesService(db: CloudDb, requireActor: () => string, fail: Fail): SeriesApi {
  const loadOwned = async (actorId: string, seriesId: unknown): Promise<Series> => {
    const series = typeof seriesId === "string" && seriesId ? await db.get<Series>("series", seriesId) : null
    if (!series || series.ownerId !== actorId) throw fail("not-found", "That series could not be found.")
    return series
  }

  const viewOf = async (series: Series, actorId: string): Promise<SeriesView> => {
    const owner = series.ownerId === actorId
    let books: SeriesView["books"] = null
    if (owner && series.projectIds.length > 0) {
      const listings = await db.query<ProjectRecord>("projects", { where: { id: { in: series.projectIds } }, limit: MAX_BOOKS, listing: true })
      const byId = new Map(listings.map((record) => [record.id, record]))
      books = series.projectIds
        .map((id) => byId.get(id))
        .filter((record): record is ProjectRecord => Boolean(record))
        .map((record) => ({ id: record.id, name: record.project.metadata.name, trashed: Boolean(record.deletedAt) }))
    } else if (owner) {
      books = []
    }
    return {
      id: series.id,
      name: series.name,
      projectIds: series.projectIds,
      entities: series.entities,
      revision: series.revision,
      books,
      canEdit: owner,
    }
  }

  // Changes the bible only if nobody changed it in between, trying again a few times.
  const changeEntities = async (actorId: string, seriesId: string, change: (entities: Record<string, StoryEntity>) => Record<string, StoryEntity>) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const current = await loadOwned(actorId, seriesId)
      const entities = change(current.entities)
      const at = now()
      const written = await db.commit({ collection: "series", id: current.id, patch: { entities, revision: current.revision + 1, updatedAt: at }, ifRevision: current.revision })
      if (written) return viewOf({ ...current, entities, revision: current.revision + 1, updatedAt: at }, actorId)
    }
    throw fail("conflict", "The series bible changed just now somewhere else. Try again.")
  }

  return {
    async listSeries() {
      const actorId = requireActor()
      const mine = await db.find<Series>("series", { ownerId: actorId })
      return Promise.all(mine.sort((left, right) => left.name.localeCompare(right.name)).map((series) => viewOf(series, actorId)))
    },

    async getSeriesFor(projectId) {
      const actorId = requireActor()
      const listing = typeof projectId === "string" && projectId ? await loadProjectListing(db, projectId) : null
      if (!listing) throw fail("not-found", "That project could not be found.")
      if (!(await writeAccess(db, listing, actorId))) throw fail("forbidden", "That project belongs to another account.")
      const series = (await db.query<Series>("series", { where: { ownerId: listing.ownerId, projectIds: { has: listing.id } }, limit: 1 }))[0] ?? null
      return series ? viewOf(series, actorId) : null
    },

    async saveSeries(input) {
      const actorId = requireActor()
      const name = typeof input?.name === "string" ? input.name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : ""
      if (!name) throw fail("invalid", "Give the series a name.")
      const ids = Array.from(new Set((Array.isArray(input.projectIds) ? input.projectIds : []).filter((id): id is string => typeof id === "string" && id.length > 0)))
      if (ids.length > MAX_BOOKS) throw fail("invalid", `A series holds ${MAX_BOOKS} books.`)
      const existing = input.id ? await loadOwned(actorId, input.id) : null
      if (!existing && (await db.count("series", { ownerId: actorId })) >= MAX_SERIES) throw fail("invalid", `An account holds ${MAX_SERIES} series.`)

      if (ids.length > 0) {
        const listings = await db.query<ProjectRecord>("projects", { where: { id: { in: ids } }, limit: MAX_BOOKS, listing: true })
        const mine = new Map(listings.filter((record) => record.ownerId === actorId).map((record) => [record.id, record]))
        const missing = ids.find((id) => !mine.has(id))
        if (missing) throw fail("invalid", "A series can only hold your own books.")
        // A book is in one series at a time.
        for (const id of ids) {
          const other = (await db.query<Series>("series", { where: { ownerId: actorId, projectIds: { has: id } }, limit: 2 })).find((series) => series.id !== existing?.id)
          if (other) throw fail("invalid", `“${mine.get(id)?.project.metadata.name ?? "That book"}” is already in the series “${other.name}”.`)
        }
      }

      const at = now()
      const series: Series = {
        id: existing?.id ?? createId("ser"),
        ownerId: actorId,
        name,
        projectIds: ids,
        entities: existing?.entities ?? {},
        revision: (existing?.revision ?? 0) + 1,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      }
      await db.put("series", series)
      return viewOf(series, actorId)
    },

    async deleteSeries(seriesId) {
      const actorId = requireActor()
      const series = await loadOwned(actorId, seriesId)
      await db.delete("series", series.id)
    },

    async saveSeriesEntity(seriesId, entity) {
      const actorId = requireActor()
      const id = typeof entity?.id === "string" ? entity.id.trim() : ""
      const normalized = id ? normalizeEntities({ [id]: entity })[id] : undefined
      if (!normalized) throw fail("invalid", "A story bible sheet needs a name.")
      return changeEntities(actorId, String(seriesId), (entities) => {
        if (!entities[normalized.id] && Object.keys(entities).length >= MAX_ENTITIES) throw fail("invalid", `A series bible holds ${MAX_ENTITIES} sheets.`)
        return { ...entities, [normalized.id]: { ...normalized, updatedAt: now() } }
      })
    },

    async deleteSeriesEntity(seriesId, entityId) {
      const actorId = requireActor()
      return changeEntities(actorId, String(seriesId), (entities) => {
        const next = { ...entities }
        delete next[String(entityId)]
        return next
      })
    },
  }
}

// A book imported from a .ascrivia file goes back into its series, at its old place: the same series
// when the writer still has it, else one of theirs with the same name (a series' books brought into a
// new circle one by one gather in the series the first of them made), else a new one. The series'
// story bible comes with it: a new series takes the file's, and one it joins gains the sheets it
// didn't have.
export async function restoreSeries(db: CloudDb, ownerId: string, projectId: string, place: unknown): Promise<void> {
  if (!place || typeof place !== "object") return
  const saved = place as Partial<SeriesPlace>
  const name = typeof saved.name === "string" ? saved.name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : ""
  if (!name) return
  const position = typeof saved.position === "number" && Number.isFinite(saved.position) ? Math.max(0, Math.floor(saved.position)) : Number.MAX_SAFE_INTEGER
  const entities = Object.fromEntries(Object.entries(normalizeEntities(saved.entities)).slice(0, MAX_ENTITIES))

  const find = async (): Promise<Series | null> => {
    const byId = typeof saved.id === "string" && saved.id ? await db.get<Series>("series", saved.id) : null
    if (byId?.ownerId === ownerId) return byId
    const owned = await db.query<Series>("series", { where: { ownerId }, limit: MAX_SERIES })
    return owned.find((series) => series.name.toLowerCase() === name.toLowerCase()) ?? null
  }

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const existing = await find()
    if (!existing) break
    if (existing.projectIds.includes(projectId) || existing.projectIds.length >= MAX_BOOKS) return
    const at = Math.min(position, existing.projectIds.length)
    const projectIds = [...existing.projectIds.slice(0, at), projectId, ...existing.projectIds.slice(at)]
    const merged = { ...existing.entities }
    for (const [id, entity] of Object.entries(entities)) {
      if (!merged[id] && Object.keys(merged).length < MAX_ENTITIES) merged[id] = entity
    }
    const patch = { projectIds, entities: merged, revision: existing.revision + 1, updatedAt: now() }
    if (await db.commit({ collection: "series", id: existing.id, patch, ifRevision: existing.revision })) return
  }
  if (await find()) return

  if ((await db.count("series", { ownerId })) >= MAX_SERIES) return
  const at = now()
  await db.put("series", { id: createId("ser"), ownerId, name, projectIds: [projectId], entities, revision: 1, createdAt: at, updatedAt: at } satisfies Series)
}

// A project gone for good leaves its series.
export async function removeFromSeries(db: CloudDb, ownerId: string, projectId: string) {
  const series = await db.query<Series>("series", { where: { ownerId, projectIds: { has: projectId } }, limit: 5 })
  for (const entry of series) {
    await db.put("series", { ...entry, projectIds: entry.projectIds.filter((id) => id !== projectId), revision: entry.revision + 1, updatedAt: now() } satisfies Series)
  }
}
