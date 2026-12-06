/* -------------------------------------------------------------------
   lib/project-io.ts
   -------------------------------------------------------------------
   Reads and writes ".quill" project archives. Projects live in the
   writer's account; a .quill file is a backup they can download or import.
   A .quill file is just a ZIP with:
     ├── project.json   (metadata, tree, settings, docs)
     └── assets/        (any images or binary blobs referenced in docs)
-------------------------------------------------------------------- */

import JSZip from "jszip"
import FileSaver from "file-saver"
import { readStoredDraft, withEmbeddedSnapshots, type StoredDraft } from "./draft-backup"
import { normalizeProject, type PageSnapshot, type QuillProject } from "./project-types"

const sanitizeProjectFileName = (value: string): string =>
  value.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim() || "Untitled Project"

// Each page's snapshots go inside the page in project.json, as .quill files have always had them.
export async function buildProjectZip(project: QuillProject, snapshots: PageSnapshot[] = []): Promise<Blob> {
  const zip = new JSZip()
  zip.file("project.json", JSON.stringify(withEmbeddedSnapshots(normalizeProject(project), snapshots), null, 2))
  return zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  })
}

// Downloads a .quill backup of the project, with its pages' snapshots.
export async function downloadProjectBackup(project: QuillProject, snapshots: PageSnapshot[] = []): Promise<void> {
  const blob = await buildProjectZip(project, snapshots)
  FileSaver.saveAs(blob, `${sanitizeProjectFileName(project.metadata.name)}.quill`)
}

// The project in a .quill file, and the snapshots its pages carried.
export async function loadProjectZip(file: File | Blob | ArrayBuffer | Uint8Array): Promise<StoredDraft> {
  try {
    const zip = await JSZip.loadAsync(file)
    const projectFile = zip.file("project.json")

    if (!projectFile) {
      throw new Error("Invalid .quill archive: missing project.json")
    }

    const projectStr = await projectFile.async("text")
    const draft = readStoredDraft(JSON.parse(projectStr))
    if (!draft) throw new Error("project.json isn't a project")
    return draft
  } catch (error) {
    console.error("Error loading project:", error)
    throw new Error(`Failed to load project: ${error instanceof Error ? error.message : "Unknown error"}`)
  }
}
