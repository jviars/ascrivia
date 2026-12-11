/* -------------------------------------------------------------------
   lib/project-io.ts
   -------------------------------------------------------------------
   Reads and writes .ascrivia files: a whole project in one file, which
   can be imported into an account, in this circle or any other, and
   come back as it was. Projects live in the writer's account; the file
   is a copy they keep or carry. A .ascrivia file is a ZIP with:
     ├── ascrivia.json  what the file is (PROJECT_FILE_FORMAT, its version),
     │                  and what the account keeps beside the writing: when
     │                  the draft was marked complete, the words the project
     │                  held when it first came into an account, its cover's
     │                  size, and the series it's in with that series' story
     │                  bible
     ├── project.json   the project: its pages (each with its snapshots
     │                  inside it), binder, notes, research, story bible,
     │                  collections, settings, book design and writing record
     └── cover.jpg      the picture on its cover, when it has one (or .png,
                        .webp, as the picture is)
-------------------------------------------------------------------- */

import JSZip from "jszip"
import FileSaver from "file-saver"
import type { CommunityApi } from "./community/api"
import type { ProjectRecord, ProjectStore } from "./cloud/projects"
import type { SeriesPlace } from "./cloud/series"
import { readStoredDraft, withEmbeddedSnapshots } from "./draft-backup"
import { normalizeProject, type AscriviaProject, type PageSnapshot } from "./project-types"

/** What a project file's name ends in, and the only kind of file the import pickers take. */
export const PROJECT_FILE_EXTENSION = ".ascrivia"
export const PROJECT_FILE_FORMAT = "ascrivia-project"
// Goes up when a file holds something an older Ascrivia couldn't read back.
export const PROJECT_FILE_VERSION = 1

const MANIFEST = "ascrivia.json"
const PROJECT = "project.json"
const COVER_FILES: Record<string, string> = { "image/jpeg": "cover.jpg", "image/png": "cover.png", "image/webp": "cover.webp" }

export interface ProjectFileCover {
  blob: Blob
  width: number
  height: number
}

// Everything a .ascrivia file holds.
export interface ProjectFile {
  project: AscriviaProject
  snapshots: PageSnapshot[]
  draftCompleteAt: string | null
  // The words the project held when it first came into an account (ProjectRecord.importedWords).
  importedWords: number
  cover: ProjectFileCover | null
  series: SeriesPlace | null
}

interface Manifest {
  format: typeof PROJECT_FILE_FORMAT
  version: number
  exportedAt: string
  draftCompleteAt: string | null
  importedWords: number
  cover: { file: string; width: number; height: number } | null
  series: SeriesPlace | null
}

const sanitizeProjectFileName = (value: string): string =>
  value.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim() || "Untitled Project"

export const projectFileName = (name: string): string => `${sanitizeProjectFileName(name)}${PROJECT_FILE_EXTENSION}`

export async function buildProjectFile(file: ProjectFile): Promise<Blob> {
  const zip = new JSZip()
  const coverFile = file.cover ? (COVER_FILES[file.cover.blob.type] ?? COVER_FILES["image/jpeg"]) : null
  const manifest: Manifest = {
    format: PROJECT_FILE_FORMAT,
    version: PROJECT_FILE_VERSION,
    exportedAt: new Date().toISOString(),
    draftCompleteAt: file.draftCompleteAt,
    importedWords: file.importedWords,
    cover: file.cover && coverFile ? { file: coverFile, width: file.cover.width, height: file.cover.height } : null,
    series: file.series,
  }
  zip.file(MANIFEST, JSON.stringify(manifest, null, 2))
  // Each page's snapshots go inside the page, so project.json alone is the project with its history.
  zip.file(PROJECT, JSON.stringify(withEmbeddedSnapshots(normalizeProject(file.project), file.snapshots), null, 2))
  if (file.cover && coverFile) zip.file(coverFile, new Uint8Array(await file.cover.blob.arrayBuffer()))
  return zip.generateAsync({
    type: "blob",
    mimeType: "application/zip",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  })
}

const NOT_A_PROJECT = "That isn't an Ascrivia project file."

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)

const readManifest = (value: unknown): Manifest => {
  if (!isObject(value) || value.format !== PROJECT_FILE_FORMAT || typeof value.version !== "number") throw new Error(NOT_A_PROJECT)
  if (value.version > PROJECT_FILE_VERSION) throw new Error("That file was made by a newer Ascrivia. Ask the circle's owner to update, then try again.")
  const cover = isObject(value.cover) && typeof value.cover.file === "string" && Object.values(COVER_FILES).includes(value.cover.file) ? value.cover : null
  const series = isObject(value.series) && typeof value.series.name === "string" ? (value.series as unknown as SeriesPlace) : null
  return {
    format: PROJECT_FILE_FORMAT,
    version: value.version,
    exportedAt: typeof value.exportedAt === "string" ? value.exportedAt : "",
    draftCompleteAt: typeof value.draftCompleteAt === "string" ? value.draftCompleteAt : null,
    importedWords: typeof value.importedWords === "number" && Number.isFinite(value.importedWords) ? Math.max(0, value.importedWords) : 0,
    cover: cover ? { file: String(cover.file), width: Number(cover.width) || 0, height: Number(cover.height) || 0 } : null,
    series,
  }
}

const parseJson = async (zip: JSZip, name: string): Promise<unknown> => {
  const entry = zip.file(name)
  if (!entry) throw new Error(NOT_A_PROJECT)
  try {
    return JSON.parse(await entry.async("text"))
  } catch {
    throw new Error(NOT_A_PROJECT)
  }
}

// What a .ascrivia file holds.
export async function loadProjectFile(input: File | Blob | ArrayBuffer | Uint8Array): Promise<ProjectFile> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(input)
  } catch {
    throw new Error(NOT_A_PROJECT)
  }
  const manifest = readManifest(await parseJson(zip, MANIFEST))
  const draft = readStoredDraft(await parseJson(zip, PROJECT))
  if (!draft) throw new Error(NOT_A_PROJECT)
  const coverEntry = manifest.cover ? zip.file(manifest.cover.file) : null
  const coverType = Object.entries(COVER_FILES).find(([, name]) => name === manifest.cover?.file)?.[0] ?? "image/jpeg"
  const cover =
    manifest.cover && coverEntry
      ? { blob: new Blob([await coverEntry.async("arraybuffer")], { type: coverType }), width: manifest.cover.width, height: manifest.cover.height }
      : null
  return {
    project: draft.project,
    snapshots: draft.snapshots,
    draftCompleteAt: manifest.draftCompleteAt,
    importedWords: manifest.importedWords,
    cover,
    series: manifest.series,
  }
}

/* ---------- between a file and the account -------------------------------------------------------
   Ascrivia's services are passed in (from lib/cloud/client.ts) so this file stays usable outside
   the browser, where the tests run it. */

export interface ProjectFileServices {
  projects: Pick<ProjectStore, "exportSnapshots" | "getSeriesFor" | "importProject" | "setCover">
  community: Pick<CommunityApi, "getImage" | "saveImage">
}

// What the account's record of a project holds besides the writing.
export type ProjectFileRecord = Pick<ProjectRecord, "draftCompleteAt" | "importedWords" | "coverMediaId">

// The parts of a project kept apart from its writing, which a file can go without if they can't be
// read or put back just then.
export type ProjectFilePart = "snapshots" | "cover" | "series"

const imageSize = async (blob: Blob): Promise<{ width: number; height: number }> => {
  try {
    const bitmap = await createImageBitmap(blob)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size
  } catch {
    return { width: 0, height: 0 }
  }
}

// Gathers what a .ascrivia file of a project holds. `project` is the one to keep, which in the editor
// holds changes not saved yet, and `pending` the snapshots not sent yet. Also answers with the parts
// the file goes without because they couldn't be read just now.
export async function collectProjectFile(
  services: ProjectFileServices,
  projectId: string,
  project: AscriviaProject,
  record: ProjectFileRecord,
  pending: PageSnapshot[] = [],
): Promise<{ file: ProjectFile; missing: ProjectFilePart[] }> {
  const missing: ProjectFilePart[] = []
  const [snapshots, series, coverBlob] = await Promise.all([
    services.projects.exportSnapshots(projectId).catch((error: unknown) => {
      console.error("Couldn't read the snapshots for a .ascrivia file:", error)
      missing.push("snapshots")
      return [] as PageSnapshot[]
    }),
    services.projects.getSeriesFor(projectId).catch((error: unknown) => {
      console.error("Couldn't read the series for a .ascrivia file:", error)
      missing.push("series")
      return null
    }),
    record.coverMediaId
      ? services.community.getImage(record.coverMediaId).then(
          (blob) => {
            if (!blob) missing.push("cover")
            return blob
          },
          (error: unknown) => {
            console.error("Couldn't read the cover for a .ascrivia file:", error)
            missing.push("cover")
            return null
          },
        )
      : null,
  ])
  const file: ProjectFile = {
    project,
    snapshots: [...snapshots, ...pending],
    draftCompleteAt: record.draftCompleteAt ?? null,
    importedWords: record.importedWords ?? 0,
    cover: coverBlob ? { blob: coverBlob, ...(await imageSize(coverBlob)) } : null,
    series: series ? { id: series.id, name: series.name, position: Math.max(0, series.projectIds.indexOf(projectId)), entities: series.entities } : null,
  }
  return { file, missing }
}

// Downloads a project as a .ascrivia file (see collectProjectFile). Answers with the parts it went
// without.
export async function downloadProjectFile(
  services: ProjectFileServices,
  projectId: string,
  project: AscriviaProject,
  record: ProjectFileRecord,
  pending: PageSnapshot[] = [],
): Promise<ProjectFilePart[]> {
  const { file, missing } = await collectProjectFile(services, projectId, project, record, pending)
  FileSaver.saveAs(await buildProjectFile(file), projectFileName(project.metadata.name))
  return missing
}

// Brings a .ascrivia file into the account as a new project, as it was: its pages and their history,
// whether the draft was complete, the series it was in with that series' story bible, and its cover.
// Answers with the new project, and the parts that couldn't be put back.
export async function importProjectFile(
  services: ProjectFileServices,
  input: File | Blob | ArrayBuffer | Uint8Array,
): Promise<{ record: ProjectRecord; missing: ProjectFilePart[] }> {
  const file = await loadProjectFile(input)
  const record = await services.projects.importProject(file.project, {
    snapshots: file.snapshots,
    draftCompleteAt: file.draftCompleteAt,
    importedWords: file.importedWords,
    series: file.series,
  })
  const missing: ProjectFilePart[] = []
  if (file.cover) {
    try {
      const size = file.cover.width > 0 && file.cover.height > 0 ? file.cover : await imageSize(file.cover.blob)
      const mediaId = await services.community.saveImage(file.cover.blob, { width: size.width, height: size.height }, "cover")
      if (!mediaId) throw new Error("The cover wasn't kept.")
      await services.projects.setCover(record.id, mediaId)
      record.coverMediaId = mediaId
    } catch (error) {
      console.error("Couldn't put back the cover of an imported project:", error)
      missing.push("cover")
    }
  }
  return { record, missing }
}

// "its snapshots, its cover and its series", for a notice about what a file went without.
export const describeParts = (parts: ProjectFilePart[]): string => {
  const names = parts.map((part) => `its ${part}`)
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
}
