// Brings a Scrivener project into Ascrivia: the binder becomes the binder, each text document a
// scene with its synopsis and notes, and status and labels carry over. The manuscript (Draft)
// folder becomes the manuscript; other top-level folders become notes, and the Research folder
// research, so neither is ever shared or published. Works with Scrivener 3 and Scrivener 2
// projects, from a .zip of the .scriv folder or from the folder itself.

import JSZip from "jszip"
import { createEmptyProject, normalizeProject, type DocumentData, type AscriviaProject, type SectionType, type TreeNode } from "./project-types"
import { rtfToHtml, rtfToPlainText } from "./rtf"
import { childElement, childElements, childText, parseXml, type XmlElement } from "./simple-xml"
import { computeWordCountFromHtml } from "./snapshot-utils"

export interface ScrivenerFiles {
  // Every file's path, with "/" between folders.
  paths: string[]
  readText(path: string): Promise<string | null>
}

export interface ScrivenerImport {
  project: AscriviaProject
  documentCount: number
  wordCount: number
  // Binder items Ascrivia can't hold yet, such as PDFs, images and web pages in Research.
  skipped: { title: string; type: string }[]
}

export class ScrivenerImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ScrivenerImportError"
  }
}

const ignoredPath = (path: string) => path.startsWith("__MACOSX/") || path.split("/").some((part) => part === ".DS_Store")

export async function scrivenerFilesFromZip(data: Blob | ArrayBuffer | Uint8Array): Promise<ScrivenerFiles> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(data)
  } catch {
    throw new ScrivenerImportError("That file isn't a .zip. In Finder, right-click the .scriv project and choose Compress, then pick the .zip.")
  }
  const paths = Object.values(zip.files)
    .filter((entry) => !entry.dir && !ignoredPath(entry.name))
    .map((entry) => entry.name)
  return {
    paths,
    async readText(path) {
      const entry = zip.file(path)
      return entry ? entry.async("string") : null
    },
  }
}

// From <input type="file" webkitdirectory>, where each File knows its path inside the folder.
export function scrivenerFilesFromFolder(files: File[]): ScrivenerFiles {
  const byPath = new Map<string, File>()
  for (const file of files) {
    const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    if (!ignoredPath(path)) byPath.set(path, file)
  }
  return {
    paths: Array.from(byPath.keys()),
    async readText(path) {
      const file = byPath.get(path)
      return file ? file.text() : null
    },
  }
}

type Section = "manuscript" | "notes" | "research" | "front-matter" | "back-matter"

const SECTION_TYPES: Record<Section, { folder: SectionType; document: SectionType }> = {
  manuscript: { folder: "chapter", document: "scene" },
  notes: { folder: "notes", document: "notes" },
  research: { folder: "research", document: "research" },
  "front-matter": { folder: "front-matter", document: "front-matter" },
  "back-matter": { folder: "back-matter", document: "back-matter" },
}

const TEXT_TYPES = new Set(["Text", "Folder", "DraftFolder", "ResearchFolder", "Root"])

// Scrivener's status names, matched to Ascrivia's four.
export const statusFromScrivener = (title: string): string | null => {
  if (/final|done|complete/i.test(title)) return "final"
  if (/revis|second draft|edited/i.test(title)) return "revised"
  if (/draft/i.test(title)) return "draft"
  if (/to ?do|idea|outline|plan/i.test(title)) return "to-do"
  return null
}

const idMap = (settings: XmlElement | null, listName: string, itemName: string) => {
  const map = new Map<string, string>()
  for (const item of childElements(childElement(settings, listName), itemName)) {
    const id = item.attributes.ID
    if (id !== undefined) map.set(id, item.text.trim())
  }
  return map
}

export async function importScrivener(files: ScrivenerFiles): Promise<ScrivenerImport> {
  const binderPath = files.paths
    .filter((path) => path.toLowerCase().endsWith(".scrivx"))
    .sort((left, right) => left.split("/").length - right.split("/").length)[0]
  if (!binderPath) {
    throw new ScrivenerImportError("That isn't a Scrivener project: there's no .scrivx file inside. Choose the .scriv project, compressed as a .zip.")
  }
  const base = binderPath.includes("/") ? binderPath.slice(0, binderPath.lastIndexOf("/") + 1) : ""
  const binderXml = await files.readText(binderPath)
  if (!binderXml) throw new ScrivenerImportError("The project's binder couldn't be read.")
  const document = parseXml(binderXml)
  const projectElement = childElement(document, "ScrivenerProject")
  const binder = childElement(projectElement, "Binder")
  if (!binder) throw new ScrivenerImportError("The project's binder is empty or damaged.")

  const folderName = base.replace(/\/$/, "").split("/").pop() ?? ""
  const name =
    (folderName.toLowerCase().endsWith(".scriv") ? folderName.slice(0, -6) : "") ||
    binderPath.split("/").pop()?.replace(/\.scrivx$/i, "") ||
    "Scrivener Project"

  const statuses = idMap(childElement(projectElement, "StatusSettings"), "StatusItems", "Status")
  const labels = idMap(childElement(projectElement, "LabelSettings"), "Labels", "Label")
  const pathSet = new Set(files.paths)
  const readIfPresent = async (path: string) => (pathSet.has(path) ? files.readText(path) : null)

  // Scrivener 3 keeps each item in Files/Data/<UUID>/; Scrivener 2 in Files/Docs/<ID>.rtf.
  const readItem = async (item: XmlElement) => {
    const uuid = item.attributes.UUID
    const legacyId = item.attributes.ID
    if (uuid) {
      const folder = `${base}Files/Data/${uuid}/`
      return {
        content: await readIfPresent(`${folder}content.rtf`),
        synopsis: await readIfPresent(`${folder}synopsis.txt`),
        notes: await readIfPresent(`${folder}notes.rtf`),
      }
    }
    if (legacyId) {
      const prefix = `${base}Files/Docs/${legacyId}`
      return {
        content: await readIfPresent(`${prefix}.rtf`),
        synopsis: await readIfPresent(`${prefix}_synopsis.txt`),
        notes: await readIfPresent(`${prefix}_notes.rtf`),
      }
    }
    return { content: null, synopsis: null, notes: null }
  }

  const documents: Record<string, Partial<DocumentData>> = {}
  const skipped: ScrivenerImport["skipped"] = []
  let serial = 0
  const stamp = Date.now().toString(36)
  const nextId = (prefix: string) => `${prefix}-scr-${stamp}-${(serial += 1)}`
  let wordCount = 0

  const makeDocument = async (item: XmlElement, title: string, section: Section, includeInCompile: boolean): Promise<TreeNode | null> => {
    const parts = await readItem(item)
    const content = parts.content ? rtfToHtml(parts.content) : ""
    const metadata = childElement(item, "MetaData")
    const status = statusFromScrivener(statuses.get(childText(metadata, "StatusID")) ?? "")
    const labelTitle = labels.get(childText(metadata, "LabelID")) ?? ""
    const label = labelTitle && !/^no label$/i.test(labelTitle) ? labelTitle.slice(0, 60) : null
    const id = nextId("doc")
    const words = computeWordCountFromHtml(content)
    wordCount += words
    documents[id] = {
      content,
      synopsis: (parts.synopsis ?? "").trim(),
      notes: parts.notes ? rtfToPlainText(parts.notes) : "",
      wordCount: words,
      metadata: { ...(status ? { status } : {}), ...(label ? { label } : {}) },
    }
    return { id, label: title, type: "document", sectionType: SECTION_TYPES[section].document, includeInCompile }
  }

  const convert = async (item: XmlElement, section: Section): Promise<TreeNode | null> => {
    const type = item.attributes.Type ?? "Text"
    const title = childText(item, "Title") || "Untitled"
    if (type === "TrashFolder") return null
    if (!TEXT_TYPES.has(type)) {
      skipped.push({ title, type })
      return null
    }
    const metadata = childElement(item, "MetaData")
    const includeInCompile = section === "manuscript" ? !/^no$/i.test(childText(metadata, "IncludeInCompile") || "Yes") : false
    const children = childElements(childElement(item, "Children"), "BinderItem")
    const isFolder = type !== "Text" || children.length > 0

    if (!isFolder) return makeDocument(item, title, section, includeInCompile)

    const nodes: TreeNode[] = []
    // A folder (or a document with documents under it) can hold its own text in Scrivener; it
    // becomes the folder's first document.
    if (type === "Text" || type === "Folder" || type === "DraftFolder") {
      const own = await readItem(item)
      if (own.content && rtfToPlainText(own.content).trim()) {
        const node = await makeDocument(item, title, section, includeInCompile)
        if (node) nodes.push(node)
      }
    }
    for (const child of children) {
      const node = await convert(child, section)
      if (node) nodes.push(node)
    }
    return {
      id: nextId("folder"),
      label: title,
      type: "folder",
      sectionType: SECTION_TYPES[section].folder,
      includeInCompile,
      children: nodes,
    }
  }

  const top: TreeNode[] = []
  for (const item of childElements(binder, "BinderItem")) {
    const type = item.attributes.Type ?? ""
    const title = childText(item, "Title")
    const section: Section =
      type === "DraftFolder"
        ? "manuscript"
        : type === "ResearchFolder"
          ? "research"
          : /front\s*matter/i.test(title)
            ? "front-matter"
            : /back\s*matter/i.test(title)
              ? "back-matter"
              : "notes"
    const node = await convert(item, section)
    if (node) top.push(node)
  }

  // Ascrivia keeps the manuscript first.
  top.sort((left, right) => Number(left.sectionType !== "chapter") - Number(right.sectionType !== "chapter"))
  if (Object.keys(documents).length === 0) {
    throw new ScrivenerImportError("That Scrivener project has no text documents to bring in.")
  }

  const empty = createEmptyProject(name)
  const project = normalizeProject({
    ...empty,
    treeStructure: [{ id: "root", label: name, type: "folder", sectionType: "chapter", includeInCompile: true, children: top }],
    documents,
  })
  return { project, documentCount: Object.keys(documents).length, wordCount, skipped }
}
