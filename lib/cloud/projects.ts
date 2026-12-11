// Projects belong to an account. This is the project service the editor talks to. It runs on the
// circle's server (app/api/cloud), and on the in-memory store in local-db.ts in tests; every call
// checks who is asking either way. Friends a project is shared
// with as co-writers may open and save it too (lib/collab/access.ts); only its owner may rename,
// trash, restore or give it a cover. How a project is kept, in pieces, is lib/cloud/project-storage.ts.

import { createSeriesService, removeFromSeries, restoreSeries, type SeriesApi, type SeriesPlace } from "./series"
import { writeAccess, type WriteAccess } from "../collab/access"
import { unexplainedWords } from "../community/stats"
import { mediaOwnerOf } from "../community/media"
import { purgeProjectAndShares } from "../community/removal"
import {
  createEmptyProject,
  trashedDocumentIds,
  type DocumentSnapshot,
  type PageSnapshot,
  type ProjectSettings,
  type AscriviaProject,
  type SnapshotSummary,
} from "../project-types"
import { createId, QUERY_LIMIT, type CloudDb } from "./local-db"
import {
  exportSnapshots,
  getSnapshot,
  isDocumentId,
  isStoredLayout,
  listSnapshots,
  loadProject,
  loadStoredProject,
  planSnapshots,
  ProjectStoreError,
  saveProjectChanges,
  storeNewProject,
  type ProjectRecord,
  type ProjectSummary,
  type StoredProject,
} from "./project-storage"

export { ProjectStoreError, type ProjectRecord, type ProjectStoreErrorCode, type ProjectSummary } from "./project-storage"

// A save from the editor: the project with just the pages that changed since baseRevision, and the
// id of every page it has now. A page saved before and missing from documentIds is deleted, with its
// snapshots.
export interface ProjectChanges {
  project: AscriviaProject
  documentIds: string[]
}

// What a save wrote, without the project: its fingerprint (lib/project-fingerprint.ts) is what the
// editor checks against what it sent, so "Saved" means the account holds exactly that.
export interface SaveReceipt {
  revision: number
  updatedAt: string
  fingerprint: string
}

// How a project comes in. keepIdentity keeps the project's own createdAt, for moving browser drafts
// into an account. Snapshots come along, from `snapshots` or from inside the project's pages. The rest
// is what a .ascrivia file (lib/project-io.ts) keeps beside the writing, so the project comes back as
// it was, in this circle or another: when its draft was marked complete, the words it held when it
// first came into an account, and the series it was in with that series' story bible.
export interface ImportOptions {
  keepIdentity?: boolean
  snapshots?: PageSnapshot[]
  draftCompleteAt?: string | null
  importedWords?: number
  series?: SeriesPlace | null
}

// Series and their shared story bible (lib/cloud/series.ts) are kept with the projects.
export interface ProjectStore extends SeriesApi {
  list(options?: { trashed?: boolean }): Promise<ProjectSummary[]>
  // The whole project, pages and all, and the newest snapshot of each page by its hash.
  get(projectId: string): Promise<ProjectRecord>
  create(name?: string): Promise<ProjectRecord>
  importProject(project: AscriviaProject, options?: ImportOptions): Promise<ProjectRecord>
  // Saves the whole project. Answers with the project it was sent. Kept for callers that send every
  // page; the editor uses saveChanges.
  save(projectId: string, project: AscriviaProject, options: { baseRevision: number }): Promise<ProjectRecord>
  // fromRoom: what the writing room holds, so the room hears it's saved (app/api/cloud).
  saveChanges(projectId: string, changes: ProjectChanges, options: { baseRevision: number; fromRoom?: boolean }): Promise<SaveReceipt>
  rename(projectId: string, name: string): Promise<ProjectSummary>
  trash(projectId: string): Promise<ProjectSummary>
  restore(projectId: string): Promise<ProjectSummary>
  // A project in the trash, gone for good: its pages, snapshots and shares too. Can't be undone.
  deleteForever(projectId: string): Promise<void>
  // A picture from the owner's own images (CommunityApi.saveImage), or null for the typeset cover.
  setCover(projectId: string, mediaId: string | null): Promise<ProjectSummary>
  // A page's snapshots, newest first, without their text; then one snapshot with it.
  listSnapshots(projectId: string, documentId: string): Promise<SnapshotSummary[]>
  getSnapshot(projectId: string, documentId: string, snapshotId: string): Promise<DocumentSnapshot | null>
  // Keeps snapshots of pages the project has. Answers with the ids it holds now (including ones that
  // only repeated a page's newest snapshot); the rest are of pages the account doesn't have yet.
  addSnapshots(projectId: string, snapshots: PageSnapshot[]): Promise<string[]>
  // Every snapshot of every page, for a .ascrivia file.
  exportSnapshots(projectId: string): Promise<PageSnapshot[]>
}

// Pages in the binder's Trash don't count (lib/binder-trash.ts).
export const countProjectWords = (project: Pick<AscriviaProject, "documents"> & { settings?: Pick<ProjectSettings, "binderTrash"> }): number => {
  const trashed = trashedDocumentIds(project.settings)
  return Object.entries(project.documents || {}).reduce((total, [id, document]) => total + (trashed.has(id) ? 0 : document?.wordCount || 0), 0)
}

export const summarizeProject = (record: Pick<ProjectRecord, "id" | "ownerId" | "revision" | "createdAt" | "updatedAt" | "deletedAt" | "draftCompleteAt" | "coverMediaId"> & {
  project: Pick<AscriviaProject, "metadata" | "documents"> | StoredProject["project"]
}): ProjectSummary => ({
  id: record.id,
  ownerId: record.ownerId,
  name: record.project.metadata.name,
  wordCount: countProjectWords(record.project as Pick<AscriviaProject, "documents" | "settings">),
  revision: record.revision,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  deletedAt: record.deletedAt,
  draftCompleteAt: record.draftCompleteAt,
  coverMediaId: record.coverMediaId ?? null,
})

// Project names show up in lists, notifications and share invitations.
const MAX_PROJECT_NAME = 200
const projectName = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, MAX_PROJECT_NAME) : "") || "Untitled Project"
// Snapshots added in one call; the editor sends them a few at a time.
const MAX_SNAPSHOTS_PER_CALL = 500
// How many projects an account can make in a day, and hold in all (the trash counts until it's
// emptied), so a script can't fill Ascrivia's storage.
const NEW_PROJECTS_PER_DAY = 40
const MAX_PROJECTS = 300

// The parts every screen reads. A save missing them would leave the project unopenable, and its
// owner's project list unable to load, so it's refused instead.
const assertProjectShape = (value: unknown): AscriviaProject => {
  const project = value as Partial<AscriviaProject> | null
  const ok =
    Boolean(project) &&
    typeof project === "object" &&
    typeof project?.metadata?.name === "string" &&
    Boolean(project?.documents) &&
    typeof project?.documents === "object" &&
    !Array.isArray(project?.documents) &&
    Array.isArray(project?.treeStructure) &&
    // Every reader of a project counts on its settings being there.
    Boolean(project?.settings) &&
    typeof project?.settings === "object" &&
    !Array.isArray(project?.settings)
  if (!ok) throw new ProjectStoreError("invalid", "That project is missing parts it needs, so it wasn't saved.")
  return value as AscriviaProject
}

const conflict = () =>
  new ProjectStoreError("conflict", "This project was changed somewhere else. Reload it to see the newer version; your changes are kept on this device.")

// Words an imported project says it held when it first came in are taken as they are, up to this.
const MAX_IMPORTED_WORDS = 10_000_000

// A moment from an imported file, when it's a real one that has already passed.
const pastMoment = (value: unknown): string | null => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN
  return Number.isFinite(time) && time <= Date.now() ? new Date(time).toISOString() : null
}

const asSnapshots = (value: unknown): PageSnapshot[] => {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new ProjectStoreError("invalid", "Those snapshots couldn't be read.")
  return value as PageSnapshot[]
}

export interface ProjectStoreOptions {
  // Has the writing room of a project deleted for good forget it too (server/rooms).
  forgetRooms?: (projectIds: string[]) => void
}

export function createLocalProjectStore(db: CloudDb, getActorId: () => string | null, options: ProjectStoreOptions = {}): ProjectStore {
  const requireActor = (): string => {
    const actorId = getActorId()
    if (!actorId) throw new ProjectStoreError("signed-out", "Sign in to open your projects.")
    return actorId
  }

  const requireId = (projectId: unknown): string => {
    if (typeof projectId !== "string" || !projectId) throw new ProjectStoreError("not-found", "That project could not be found.")
    return projectId
  }

  // The owner, or a co-writer: the project's record as it's kept (no pages read), rewritten first if
  // it's from before PROJECT_LAYOUT, and which of the two is asking.
  const loadAccess = async (projectId: unknown): Promise<{ record: StoredProject; role: WriteAccess }> => {
    const actorId = requireActor()
    const record = await loadStoredProject(db, requireId(projectId))
    if (!record) throw new ProjectStoreError("not-found", "That project could not be found.")
    const role = await writeAccess(db, record as unknown as ProjectRecord, actorId)
    if (!role) throw new ProjectStoreError("forbidden", "That project belongs to another account.")
    return { record, role }
  }

  // For reading and changing the writing: opening, saving, history, backups.
  const loadWritable = async (projectId: unknown): Promise<StoredProject> => (await loadAccess(projectId)).record

  // The owner only. Changing these fields doesn't need the project rewritten, so any record will do.
  const loadOwned = async (projectId: unknown): Promise<ProjectRecord> => {
    const actorId = requireActor()
    const record = (await db.query<ProjectRecord>("projects", { where: { id: requireId(projectId) }, limit: 1, listing: true }))[0] ?? null
    if (!record) throw new ProjectStoreError("not-found", "That project could not be found.")
    if (record.ownerId !== actorId) throw new ProjectStoreError("forbidden", "That project belongs to another account.")
    return record
  }

  // An account's projects as listings: names, word counts and dates, without their writing.
  const ownedListings = (ownerId: string) => db.query<ProjectRecord>("projects", { where: { ownerId }, limit: QUERY_LIMIT, listing: true })

  // Sets fields on the owner's project that saves from the editor don't carry, without touching its
  // revision, so an open editor keeps saving and nothing it saves is lost.
  const setFields = async (projectId: unknown, patch: Partial<ProjectRecord>): Promise<ProjectSummary> => {
    const record = await loadOwned(projectId)
    if (!(await db.commit({ collection: "projects", id: record.id, patch }))) throw new ProjectStoreError("not-found", "That project could not be found.")
    return summarizeProject({ ...record, ...patch })
  }

  const insert = async (
    ownerId: string,
    project: AscriviaProject,
    options: { importedWords?: number; draftCompleteAt?: string | null; snapshots?: PageSnapshot[] } = {},
  ): Promise<ProjectRecord> => {
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString()
    const [today, held] = await Promise.all([db.count("projects", { ownerId, createdAt: { gte: dayAgo } }), db.count("projects", { ownerId })])
    if (today >= NEW_PROJECTS_PER_DAY) throw new ProjectStoreError("invalid", "That's a lot of new projects for one day. Try again tomorrow.")
    if (held >= MAX_PROJECTS) {
      throw new ProjectStoreError("invalid", `An account can hold ${MAX_PROJECTS} projects. Empty some from the trash to make room.`)
    }
    const now = new Date().toISOString()
    const base = {
      id: createId("prj"),
      ownerId,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      draftCompleteAt: options.draftCompleteAt ?? null,
      importedWords: options.importedWords ?? 0,
    }
    const stored = await storeNewProject(db, base, project, options.snapshots ?? [])
    if (!stored) throw new ProjectStoreError("conflict", "Couldn't make that project. Try again.")
    const whole = await loadProject(db, base.id)
    if (!whole) throw new ProjectStoreError("not-found", "That project could not be found.")
    return whole
  }

  const commitChanges = async (projectId: unknown, changes: { project: unknown; documentIds: unknown }, baseRevision: unknown) => {
    const { record, role } = await loadAccess(projectId)
    const project = assertProjectShape(changes?.project)
    if (typeof baseRevision !== "number") throw new ProjectStoreError("invalid", "That save didn't say which version it started from.")
    // An editor, or a co-writer the owner asked to suggest, changes the writing but never removes a
    // page, renames the book or changes who suggests, whatever their browser sends.
    const before = record.project
    if (role === "editor" || (role === "co-writer" && before.settings?.suggestOnly?.includes(requireActor()))) {
      const kept = new Set(Array.isArray(changes.documentIds) ? changes.documentIds : [])
      const sameSuggesters = JSON.stringify(project.settings.suggestOnly ?? []) === JSON.stringify(before.settings?.suggestOnly ?? [])
      if (Object.keys(before.documents).some((id) => !kept.has(id)) || project.metadata.name !== before.metadata.name || !sameSuggesters) {
        throw new ProjectStoreError("forbidden", "You can suggest changes to this book, but not remove pages, rename it or change who suggests.")
      }
    }
    const outcome = await saveProjectChanges(db, record, { project, documentIds: changes.documentIds as string[] }, baseRevision)
    if (outcome.ok) return outcome
    if (outcome.reason === "conflict") throw conflict()
    throw new ProjectStoreError("incomplete", "The account doesn't have every page this save expects. Saving the whole project instead.")
  }

  return {
    ...createSeriesService(db, requireActor, (code, message) => new ProjectStoreError(code, message)),

    async list(options) {
      const actorId = requireActor()
      const records = await ownedListings(actorId)
      return records
        .filter((record) => Boolean(record.deletedAt) === Boolean(options?.trashed))
        .map(summarizeProject)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    },

    async get(projectId) {
      const { record, role } = await loadAccess(projectId)
      const whole = await loadProject(db, record.id)
      if (!whole) throw new ProjectStoreError("not-found", "That project could not be found.")
      return { ...whole, role }
    },

    async create(name) {
      const actorId = requireActor()
      return insert(actorId, createEmptyProject(projectName(name)))
    },

    async importProject(project, options) {
      const actorId = requireActor()
      assertProjectShape(project)
      const imported: AscriviaProject = { ...project, metadata: { ...project.metadata, name: projectName(project.metadata.name) } }
      if (!options?.keepIdentity) {
        // A second import of the same file becomes its own project rather than sharing an identity.
        const owned = await ownedListings(actorId)
        const taken = new Set(owned.map((record) => record.project.metadata.createdAt))
        if (taken.has(imported.metadata.createdAt)) {
          let stamp = Date.now()
          while (taken.has(new Date(stamp).toISOString())) stamp += 1
          imported.metadata.createdAt = new Date(stamp).toISOString()
        }
      }
      const snapshots = asSnapshots(options?.snapshots)
      const words = options?.importedWords
      const record = await insert(actorId, imported, {
        importedWords:
          typeof words === "number" && Number.isFinite(words) && words >= 0 ? Math.min(Math.round(words), MAX_IMPORTED_WORDS) : unexplainedWords(imported),
        draftCompleteAt: pastMoment(options?.draftCompleteAt),
        snapshots,
      })
      if (options?.series) await restoreSeries(db, actorId, record.id, options.series)
      return record
    },

    async save(projectId, project, options) {
      const shaped = assertProjectShape(project)
      const outcome = await commitChanges(projectId, { project: shaped, documentIds: Object.keys(shaped.documents) }, options?.baseRevision)
      const { layout: _layout, snapshotHeads: _heads, ...rest } = outcome.record
      return { ...rest, project: shaped }
    },

    async saveChanges(projectId, changes, options) {
      const outcome = await commitChanges(projectId, changes ?? { project: null, documentIds: null }, options?.baseRevision)
      return { revision: outcome.record.revision, updatedAt: outcome.record.updatedAt, fingerprint: outcome.fingerprint }
    },

    async rename(projectId, name) {
      const nextName = projectName(name)
      // The name is part of the project, so this is a save: it takes the next revision.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const owned = await loadOwned(projectId)
        const record = isStoredLayout(owned) ? (owned as unknown as StoredProject) : await loadWritable(projectId)
        const project = { ...record.project, metadata: { ...record.project.metadata, name: nextName } }
        const updatedAt = new Date().toISOString()
        const patch = { project, revision: record.revision + 1, updatedAt }
        if (await db.commit({ collection: "projects", id: record.id, patch, ifRevision: record.revision })) {
          return summarizeProject({ ...record, ...patch })
        }
      }
      throw new ProjectStoreError("conflict", "This project is being saved right now. Try the new name again in a moment.")
    },

    trash: (projectId) => setFields(projectId, { deletedAt: new Date().toISOString() }),

    restore: (projectId) => setFields(projectId, { deletedAt: null }),

    async deleteForever(projectId) {
      const record = await loadOwned(projectId)
      if (!record.deletedAt) throw new ProjectStoreError("invalid", "Move the project to the trash first.")
      await purgeProjectAndShares(db, record.id)
      await removeFromSeries(db, record.ownerId, record.id)
      options.forgetRooms?.([record.id])
    },

    async setCover(projectId, mediaId) {
      const actorId = requireActor()
      if (mediaId !== null) {
        if ((await mediaOwnerOf(db, mediaId)) !== actorId) throw new ProjectStoreError("invalid", "That image could not be found.")
      }
      return setFields(projectId, { coverMediaId: mediaId })
    },

    // Every snapshot a page keeps shows in its history (how many it keeps is
    // lib/cloud/project-storage.ts), and backups carry every one.
    async listSnapshots(projectId, documentId) {
      const record = await loadWritable(projectId)
      if (!isDocumentId(documentId)) return []
      return listSnapshots(db, record.id, documentId)
    },

    async getSnapshot(projectId, documentId, snapshotId) {
      const record = await loadWritable(projectId)
      if (typeof documentId !== "string" || typeof snapshotId !== "string") return null
      return getSnapshot(db, record.id, documentId, snapshotId)
    },

    async addSnapshots(projectId, snapshots) {
      const entries = asSnapshots(snapshots)
      if (entries.length > MAX_SNAPSHOTS_PER_CALL) throw new ProjectStoreError("invalid", `Send at most ${MAX_SNAPSHOTS_PER_CALL} snapshots at a time.`)
      if (entries.length === 0) return []
      // The newest heads go on top of the record as it is when they're written; a save in between
      // keeps its pages, since only snapshotHeads is set.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const record = await loadWritable(projectId)
        const plan = await planSnapshots(db, record.id, record.project, entries)
        if (plan.writes.length === 0) return plan.stored
        const heads = { ...(record.snapshotHeads ?? {}), ...plan.heads }
        if (await db.commit({ collection: "projects", id: record.id, patch: { snapshotHeads: heads }, ifRevision: record.revision }, plan.writes)) {
          return plan.stored
        }
      }
      throw new ProjectStoreError("conflict", "This project is being saved right now. Its snapshots will be kept on the next try.")
    },

    async exportSnapshots(projectId) {
      const record = await loadWritable(projectId)
      return exportSnapshots(db, record.id)
    },
  }
}
