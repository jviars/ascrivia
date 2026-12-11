import { normalizeBookDesign, type BookDesign } from "./book-design"

export type SectionType = "front-matter" | "chapter" | "scene" | "back-matter" | "notes" | "research"

export const SECTION_TYPE_LABELS: Record<SectionType, string> = {
  "front-matter": "Front Matter",
  chapter: "Chapter",
  scene: "Scene",
  "back-matter": "Back Matter",
  notes: "Notes",
  research: "Research",
}

export const SECTION_TYPE_VALUES: SectionType[] = [
  "front-matter",
  "chapter",
  "scene",
  "back-matter",
  "notes",
  "research",
]

export type MetadataFieldType = "text" | "long-text" | "number" | "date" | "select" | "multi-select" | "boolean"

export type MetadataValue = string | number | boolean | string[] | null

export interface MetadataFieldDefinition {
  id: string
  name: string
  type: MetadataFieldType
  options?: string[]
  defaultValue?: MetadataValue
  placeholder?: string
}

export interface MetadataTemplate {
  id: string
  name: string
  sectionTypes?: SectionType[]
  fieldDefaults: Record<string, MetadataValue>
}

export type CompileOutputFormat = "docx" | "markdown" | "html" | "txt" | "pdf" | "epub"
export const COMPILE_OUTPUT_FORMATS: CompileOutputFormat[] = ["docx", "markdown", "html", "txt", "pdf", "epub"]
export const COMPILE_FORMAT_LABELS: Record<CompileOutputFormat, string> = {
  docx: "Word (.docx)",
  pdf: "PDF",
  epub: "EPUB ebook",
  markdown: "Markdown",
  html: "Web page (HTML)",
  txt: "Plain text",
}

export type StoryEntityType = "character" | "location" | "item"
export const STORY_ENTITY_TYPE_VALUES: StoryEntityType[] = ["character", "location", "item"]
export const STORY_ENTITY_TYPE_LABELS: Record<StoryEntityType, string> = {
  character: "Character",
  location: "Location",
  item: "Item",
}
export type CompileSeparator = "none" | "line" | "page-break"
export type LayoutBreak = "inherit" | CompileSeparator
export type TitleAlign = "left" | "center"
export type CompileHeadingMode = "project-hierarchy" | "flat"
// "draft": one page of a frozen draft of the whole manuscript (FrozenDraft), kept while the draft is.
export type SnapshotTrigger = "manual" | "manual-save" | "interval" | "before-restore" | "draft"
export type ResearchItemType = "pdf" | "image" | "link" | "note"

export interface SnapshotSettings {
  enabled: boolean
  autoOnManualSave: boolean
  autoOnInterval: boolean
  intervalMinutes: number
  maxSnapshotsPerDocument: number
  autoBeforeRestore: boolean
}

export interface TargetsSettings {
  sessionWordTarget: number
  projectWordTarget: number
  // The day the writer means to reach projectWordTarget by (YYYY-MM-DD), for pacing (lib/pacing.ts).
  deadline?: string
  defaultDocumentWordTarget: number
  dailyWordHistory: Record<string, number>
  // How each day's words arrived; see lib/writing-record.ts. Days from before it existed are absent.
  writingRecord: Record<string, WritingDay>
  // Words each co-writer added by day, in projects written together (lib/collab). The project's
  // owner is credited with the rest of dailyWordHistory. Absent until someone else writes in it.
  wordsByWriter?: Record<string, Record<string, number>>
  // Of those, the words each co-writer typed (writingRecord's typed, split the same way), so keepsakes
  // count only typing for every writer. The owner is credited with the rest of writingRecord's typed.
  typedByWriter?: Record<string, Record<string, number>>
}

export interface WritingDay {
  // Words added by typing, and by pasting, dropping, restoring or importing.
  typed: number
  broughtIn: number
  // Sittings begun, and minutes in which words were added.
  sessions: number
  minutes: number
}

export interface DocumentSnapshot {
  id: string
  createdAt: string
  note?: string
  contentHash: string
  content: string
  wordCount: number
  trigger: SnapshotTrigger
}

// A snapshot without its text, for listing a page's history.
export type SnapshotSummary = Omit<DocumentSnapshot, "content">

// A snapshot of one page. Snapshots are kept apart from the project (lib/cloud/project-storage.ts), so
// saving a page never carries its history along.
export interface PageSnapshot {
  documentId: string
  snapshot: DocumentSnapshot
}

export interface DocumentComment {
  id: string
  text: string
  quote?: string
  resolved: boolean
  createdAt: string
  updatedAt: string
}

export interface DocumentBookmark {
  id: string
  name: string
  snippet: string
  from: number
  to: number
  createdAt: string
}

export interface SectionLayout {
  sectionType: SectionType
  includeTitle: boolean
  includeText: boolean
  titleFormat: string
  titleAlign: TitleAlign
  titleUppercase: boolean
  breakBefore: LayoutBreak
}

export interface ResearchItem {
  type: ResearchItemType
  sourcePath?: string
  sourceUrl?: string
  sourceName?: string
  indexedText?: string
  importedAt?: string
}

export interface CompilePreset {
  id: string
  name: string
  description?: string
  outputFormat: CompileOutputFormat
  includeFrontMatter: boolean
  includeBackMatter: boolean
  includeResearch: boolean
  includeNotes: boolean
  includeSynopsis: boolean
  headingMode: CompileHeadingMode
  nodeSeparator: CompileSeparator
  sectionLayouts: SectionLayout[]
}

export interface ProjectSettings {
  theme: string
  fontSize: string
  snapshotSettings: SnapshotSettings
  targetsSettings: TargetsSettings
  metadataFields: MetadataFieldDefinition[]
  metadataTemplates: MetadataTemplate[]
  compilePresets: CompilePreset[]
  defaultCompilePresetId: string
  // How the finished book looks (lib/book-design.ts). Missing until the writer first designs it.
  bookDesign?: BookDesign
  // Frozen drafts of the whole manuscript (Plus), newest last.
  drafts?: FrozenDraft[]
  // Co-writers the owner asked to suggest changes rather than make them (components/collab/suggestions.tsx).
  suggestOnly?: string[]
  // Where the finished book is going, chosen in Publish mode and remembered for next time.
  publishPath?: PublishPath
  // What goes out with the manuscript to agents, magazines and contests (Plus; components/publish).
  submissionPackage?: SubmissionPackage
  // Binder items deleted in the last BINDER_TRASH_DAYS, out of the tree but with their pages kept, so
  // they can be put back (lib/binder-trash.ts). Missing when the Trash is empty.
  binderTrash?: BinderTrashEntry[]
  // Notes writers leave themselves for the next time they open the project ("next: the fight in the
  // barn"), shown when they do. Each writer's own, by account id, so a co-writer's isn't shown as theirs.
  nextTimeNotes?: Record<string, NextTimeNote>
}

// When a scene happens in the story: its day (1 is the story's first; 0 or less before it starts, as a
// flashback might be), the time that day ("HH:MM", or "" for some time that day), and what the writer
// calls that moment, if anything ("Midsummer's Eve").
export interface StoryTime {
  day: number
  time: string
  label: string
}

export const normalizeStoryTime = (value: unknown): StoryTime | undefined => {
  if (!isRecord(value)) return undefined
  const day = typeof value.day === "number" && Number.isFinite(value.day) ? Math.max(-100_000, Math.min(100_000, Math.round(value.day))) : null
  if (day === null) return undefined
  const time = typeof value.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.time) ? value.time : ""
  const label = typeof value.label === "string" ? value.label.replace(/\s+/g, " ").trim().slice(0, 80) : ""
  return { day, time, label }
}

export interface NextTimeNote {
  text: string
  at: string
}

export const NEXT_TIME_NOTE_MAX = 500

const normalizeNextTimeNotes = (value: unknown): Record<string, NextTimeNote> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const notes: Record<string, NextTimeNote> = {}
  for (const [who, note] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
    if (!who || who.length > 80 || !note || typeof note !== "object") continue
    const { text, at } = note as Record<string, unknown>
    const clean = typeof text === "string" ? text.trim().slice(0, NEXT_TIME_NOTE_MAX) : ""
    if (clean) notes[who] = { text: clean, at: typeof at === "string" ? at : "" }
  }
  return notes
}

// A binder item in the Trash: the item with everything in it, when it was deleted, and where it was
// (its folder, or null at the top, and its place there), so putting it back puts it where it was.
export interface BinderTrashEntry {
  node: TreeNode
  trashedAt: string
  parentId: string | null
  index: number
}

// How long deleted binder items wait in the Trash before they're gone for good.
export const BINDER_TRASH_DAYS = 30

// Here on Ascrivia (the Library), to agents, magazines or contests, published by the writer themselves,
// or just a file.
export type PublishPath = "library" | "submit" | "self" | "file"
export const PUBLISH_PATHS: PublishPath[] = ["library", "submit", "self", "file"]

// The pieces a submission asks for besides the manuscript, kept with the book. The writer's contact
// details aren't here: they stay on the writer's own device (lib/submission-manuscript.ts).
export interface SubmissionPackage {
  // A word or two of the title for the manuscript's page headers ("Surname / LANTERN / 2").
  headerTitle: string
  query: string
  synopsisShort: string
  synopsisLong: string
  bio: string
  comps: string
  updatedAt: string
}

export const SUBMISSION_PACKAGE_PIECES = ["query", "synopsisShort", "synopsisLong", "bio", "comps"] as const
export type SubmissionPackagePiece = (typeof SUBMISSION_PACKAGE_PIECES)[number]
const SUBMISSION_PIECE_MAX = 40_000

// The whole manuscript as it stood at one moment ("Draft 2"), kept as a snapshot of each page. The
// pages' snapshots are kept as long as the draft is, whatever the history's length and limits.
export interface FrozenDraft {
  id: string
  name: string
  createdAt: string
  // Each page's snapshot, its words and its text hash then, so changes since can be counted without
  // reading every page back.
  pages: Record<string, { snapshotId: string; words: number; hash: string }>
  // The pages in binder order, and their titles, when it was frozen.
  order: string[]
  titles: Record<string, string>
  wordCount: number
}

export const MAX_FROZEN_DRAFTS = 24

// A fact about a character, place or item that should stay true: "Eyes: green", "Born: 1842". The
// series continuity check looks for sentences that say otherwise (lib/series-continuity.ts).
export interface StoryFact {
  label: string
  value: string
}

export const STORY_FACTS_MAX = 24
export const STORY_FACT_LABEL_MAX = 40
export const STORY_FACT_VALUE_MAX = 200

export interface StoryEntity {
  id: string
  type: StoryEntityType
  name: string
  aliases: string[]
  summary: string
  notes: string
  facts?: StoryFact[]
  color?: string
  createdAt: string
  updatedAt: string
}

export type CollectionKind = "manual" | "search"

export interface CollectionSearch {
  query: string
}

export interface Collection {
  id: string
  name: string
  kind: CollectionKind
  documentIds: string[]
  search?: CollectionSearch
  createdAt: string
  updatedAt: string
}

export interface AscriviaProject {
  metadata: {
    name: string
    version: string
    createdAt: string
    lastModified: string
  }
  settings: ProjectSettings
  treeStructure: TreeNode[]
  documents: Record<string, DocumentData>
  entities: Record<string, StoryEntity>
  collections: Collection[]
}

export interface TreeNode {
  id: string
  label: string
  type: "folder" | "document"
  sectionType?: SectionType
  includeInCompile?: boolean
  metadataTemplateId?: string | null
  children?: TreeNode[]
}

export interface DocumentData {
  content: string
  synopsis: string
  notes: string
  wordTarget: number
  research?: ResearchItem
  // When the scene happens in the story, for the timeline (components/story-timeline.tsx). Missing until placed.
  storyTime?: StoryTime
  comments: DocumentComment[]
  bookmarks: DocumentBookmark[]
  status: string
  label: string
  keywords?: string
  metadata: Record<string, MetadataValue>
  wordCount: number
  createdAt: string
  lastModified: string
}

export type NodeType = "file" | "folder"

export interface FileNode {
  id: string
  name: string
  type: NodeType
  sectionType?: SectionType
  includeInCompile?: boolean
  metadataTemplateId?: string | null
  children?: FileNode[]
  parentId: string | null
}

const DEFAULT_METADATA_FIELDS: MetadataFieldDefinition[] = [
  {
    id: "status",
    name: "Status",
    type: "select",
    options: ["to-do", "draft", "revised", "final"],
    defaultValue: "to-do",
  },
  {
    id: "label",
    name: "Label",
    type: "text",
    defaultValue: "none",
    placeholder: "e.g. Act I, POV, Color",
  },
  {
    id: "keywords",
    name: "Keywords",
    type: "text",
    defaultValue: "",
    placeholder: "Comma-separated tags",
  },
]

const DEFAULT_METADATA_TEMPLATES: MetadataTemplate[] = [
  {
    id: "template-scene",
    name: "Scene Default",
    sectionTypes: ["scene", "chapter"],
    fieldDefaults: {
      status: "to-do",
      label: "none",
      keywords: "",
    },
  },
  {
    id: "template-front",
    name: "Front Matter",
    sectionTypes: ["front-matter"],
    fieldDefaults: {
      status: "draft",
      label: "none",
      keywords: "front-matter",
    },
  },
  {
    id: "template-back",
    name: "Back Matter",
    sectionTypes: ["back-matter"],
    fieldDefaults: {
      status: "draft",
      label: "none",
      keywords: "back-matter",
    },
  },
  {
    id: "template-research",
    name: "Research",
    sectionTypes: ["research", "notes"],
    fieldDefaults: {
      status: "draft",
      label: "reference",
      keywords: "research",
    },
  },
]

export const getDefaultSectionLayout = (sectionType: SectionType): SectionLayout => ({
  sectionType,
  includeTitle: true,
  includeText: true,
  titleFormat: "<$title>",
  titleAlign: "left",
  titleUppercase: false,
  breakBefore: "inherit",
})

export const getDefaultSectionLayouts = (): SectionLayout[] => SECTION_TYPE_VALUES.map(getDefaultSectionLayout)

const withDefaultLayouts = (preset: Omit<CompilePreset, "sectionLayouts">): CompilePreset => ({
  ...preset,
  sectionLayouts: getDefaultSectionLayouts(),
})

const DEFAULT_COMPILE_PRESETS: CompilePreset[] = [
  withDefaultLayouts({
    id: "preset-manuscript-docx",
    name: "Manuscript DOCX",
    description: "Standard manuscript compile with headings and body text.",
    outputFormat: "docx",
    includeFrontMatter: true,
    includeBackMatter: true,
    includeResearch: false,
    includeNotes: false,
    includeSynopsis: false,
    headingMode: "project-hierarchy",
    nodeSeparator: "line",
  }),
  withDefaultLayouts({
    id: "preset-submission-markdown",
    name: "Submission Markdown",
    description: "Lean compile for review and version control.",
    outputFormat: "markdown",
    includeFrontMatter: true,
    includeBackMatter: true,
    includeResearch: false,
    includeNotes: false,
    includeSynopsis: false,
    headingMode: "flat",
    nodeSeparator: "line",
  }),
  withDefaultLayouts({
    id: "preset-full-html",
    name: "Full HTML",
    description: "Project-wide HTML compile, including research and notes.",
    outputFormat: "html",
    includeFrontMatter: true,
    includeBackMatter: true,
    includeResearch: true,
    includeNotes: true,
    includeSynopsis: true,
    headingMode: "project-hierarchy",
    nodeSeparator: "none",
  }),
  withDefaultLayouts({
    id: "preset-manuscript-pdf",
    name: "Manuscript PDF",
    description: "Printable PDF with page breaks between binder sections.",
    outputFormat: "pdf",
    includeFrontMatter: true,
    includeBackMatter: true,
    includeResearch: false,
    includeNotes: false,
    includeSynopsis: false,
    headingMode: "project-hierarchy",
    nodeSeparator: "page-break",
  }),
  withDefaultLayouts({
    id: "preset-ebook-epub",
    name: "Ebook EPUB",
    description: "Reflowable EPUB for e-readers and Apple Books.",
    outputFormat: "epub",
    includeFrontMatter: true,
    includeBackMatter: true,
    includeResearch: false,
    includeNotes: false,
    includeSynopsis: false,
    headingMode: "project-hierarchy",
    nodeSeparator: "none",
  }),
]

const DEFAULT_SNAPSHOT_SETTINGS: SnapshotSettings = {
  enabled: true,
  autoOnManualSave: true,
  autoOnInterval: false,
  intervalMinutes: 10,
  maxSnapshotsPerDocument: 50,
  autoBeforeRestore: true,
}

const DEFAULT_TARGETS_SETTINGS: TargetsSettings = {
  sessionWordTarget: 1000,
  projectWordTarget: 80000,
  defaultDocumentWordTarget: 1500,
  dailyWordHistory: {},
  writingRecord: {},
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null
}

const cloneMetadataFields = (fields: MetadataFieldDefinition[]): MetadataFieldDefinition[] => {
  return fields.map((field) => ({
    ...field,
    options: field.options ? [...field.options] : undefined,
  }))
}

const cloneMetadataTemplates = (templates: MetadataTemplate[]): MetadataTemplate[] => {
  return templates.map((template) => ({
    ...template,
    sectionTypes: template.sectionTypes ? [...template.sectionTypes] : undefined,
    fieldDefaults: { ...template.fieldDefaults },
  }))
}

const cloneSectionLayouts = (layouts: SectionLayout[]): SectionLayout[] => layouts.map((layout) => ({ ...layout }))

const cloneCompilePresets = (presets: CompilePreset[]): CompilePreset[] => {
  return presets.map((preset) => ({
    ...preset,
    sectionLayouts: cloneSectionLayouts(preset.sectionLayouts?.length ? preset.sectionLayouts : getDefaultSectionLayouts()),
  }))
}

const cloneSnapshotSettings = (settings: SnapshotSettings): SnapshotSettings => ({
  ...settings,
})

const cloneTargetsSettings = (settings: TargetsSettings): TargetsSettings => ({
  ...settings,
  dailyWordHistory: { ...settings.dailyWordHistory },
  writingRecord: Object.fromEntries(Object.entries(settings.writingRecord ?? {}).map(([day, entry]) => [day, { ...entry }])),
  ...(settings.wordsByWriter
    ? { wordsByWriter: Object.fromEntries(Object.entries(settings.wordsByWriter).map(([writer, days]) => [writer, { ...days }])) }
    : {}),
  ...(settings.typedByWriter
    ? { typedByWriter: Object.fromEntries(Object.entries(settings.typedByWriter).map(([writer, days]) => [writer, { ...days }])) }
    : {}),
})

const computeWordCount = (content: string): number => {
  return content
    .replace(/<[^>]*>/g, " ")
    .split(/\s+/)
    .filter(Boolean).length
}

export const computeContentHash = (content: string): string => {
  let hash = 5381
  for (let index = 0; index < content.length; index += 1) {
    hash = (hash * 33) ^ content.charCodeAt(index)
  }
  return `h${(hash >>> 0).toString(16)}`
}

const normalizeSectionType = (value: unknown, nodeType: TreeNode["type"], label: string): SectionType => {
  if (typeof value === "string" && SECTION_TYPE_VALUES.includes(value as SectionType)) {
    return value as SectionType
  }

  const lowerLabel = label.toLowerCase()
  if (lowerLabel.includes("research")) return "research"
  if (lowerLabel.includes("front")) return "front-matter"
  if (lowerLabel.includes("back")) return "back-matter"
  if (lowerLabel.includes("note")) return "notes"

  return nodeType === "folder" ? "chapter" : "scene"
}

const normalizeMetadataValue = (field: MetadataFieldDefinition, value: unknown): MetadataValue => {
  if (value === null || value === undefined) {
    return field.defaultValue ?? null
  }

  switch (field.type) {
    case "boolean":
      return Boolean(value)
    case "number":
      return typeof value === "number" ? value : Number(value) || 0
    case "multi-select":
      if (Array.isArray(value)) return value.map((item) => String(item))
      if (typeof value === "string") {
        return value
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean)
      }
      return []
    default:
      return String(value)
  }
}

const inferResearchItemTypeFromPath = (path: string): ResearchItemType => {
  const lowerPath = path.toLowerCase()
  if (lowerPath.endsWith(".pdf")) return "pdf"
  if (
    lowerPath.endsWith(".png") ||
    lowerPath.endsWith(".jpg") ||
    lowerPath.endsWith(".jpeg") ||
    lowerPath.endsWith(".gif") ||
    lowerPath.endsWith(".webp") ||
    lowerPath.endsWith(".bmp") ||
    lowerPath.endsWith(".svg") ||
    lowerPath.endsWith(".avif") ||
    lowerPath.endsWith(".tif") ||
    lowerPath.endsWith(".tiff")
  ) {
    return "image"
  }
  return "note"
}

const normalizeResearchItem = (value: unknown, now: string): ResearchItem | undefined => {
  if (!isRecord(value)) return undefined

  const sourcePath = typeof value.sourcePath === "string" && value.sourcePath.trim() ? value.sourcePath.trim() : undefined
  const sourceUrl = typeof value.sourceUrl === "string" && value.sourceUrl.trim() ? value.sourceUrl.trim() : undefined
  const sourceName = typeof value.sourceName === "string" && value.sourceName.trim() ? value.sourceName.trim() : undefined
  const indexedText = typeof value.indexedText === "string" && value.indexedText.trim() ? value.indexedText.trim() : undefined
  const importedAt = typeof value.importedAt === "string" && value.importedAt ? value.importedAt : now

  const candidateType = typeof value.type === "string" ? value.type : undefined
  const explicitType: ResearchItemType | null =
    candidateType === "pdf" || candidateType === "image" || candidateType === "link" || candidateType === "note"
      ? candidateType
      : null

  const inferredType: ResearchItemType | null = sourceUrl
    ? "link"
    : sourcePath
      ? inferResearchItemTypeFromPath(sourcePath)
      : null

  const type = explicitType ?? inferredType
  if (!type) return undefined

  return {
    type,
    sourcePath,
    sourceUrl,
    sourceName,
    indexedText,
    importedAt,
  }
}

export const getDefaultProjectSettings = (theme = "system", fontSize = "16"): ProjectSettings => {
  const compilePresets = cloneCompilePresets(DEFAULT_COMPILE_PRESETS)
  return {
    theme,
    fontSize,
    snapshotSettings: cloneSnapshotSettings(DEFAULT_SNAPSHOT_SETTINGS),
    targetsSettings: cloneTargetsSettings(DEFAULT_TARGETS_SETTINGS),
    metadataFields: cloneMetadataFields(DEFAULT_METADATA_FIELDS),
    metadataTemplates: cloneMetadataTemplates(DEFAULT_METADATA_TEMPLATES),
    compilePresets,
    defaultCompilePresetId: compilePresets[0]?.id ?? "preset-manuscript-docx",
  }
}

export const getDefaultMetadataFields = (): MetadataFieldDefinition[] => cloneMetadataFields(DEFAULT_METADATA_FIELDS)
export const getDefaultMetadataTemplates = (): MetadataTemplate[] => cloneMetadataTemplates(DEFAULT_METADATA_TEMPLATES)
export const getDefaultCompilePresets = (): CompilePreset[] => cloneCompilePresets(DEFAULT_COMPILE_PRESETS)

const normalizeMetadataFields = (value: unknown): MetadataFieldDefinition[] => {
  if (!Array.isArray(value) || value.length === 0) {
    return getDefaultMetadataFields()
  }

  const normalized: MetadataFieldDefinition[] = []
  const seen = new Set<string>()

  for (const entry of value) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : ""
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : ""
    const type = typeof entry.type === "string" ? (entry.type as MetadataFieldType) : "text"

    if (!id || !name) continue
    if (
      !["text", "long-text", "number", "date", "select", "multi-select", "boolean"].includes(type)
    ) {
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)

    const options = Array.isArray(entry.options)
      ? entry.options.map((item) => String(item)).filter(Boolean)
      : undefined

    normalized.push({
      id,
      name,
      type,
      options: options && options.length > 0 ? options : undefined,
      defaultValue: entry.defaultValue as MetadataValue,
      placeholder: typeof entry.placeholder === "string" ? entry.placeholder : undefined,
    })
  }

  if (normalized.length === 0) {
    return getDefaultMetadataFields()
  }

  return normalized
}

const normalizeMetadataTemplates = (value: unknown, fields: MetadataFieldDefinition[]): MetadataTemplate[] => {
  if (!Array.isArray(value) || value.length === 0) {
    return getDefaultMetadataTemplates()
  }

  const fieldMap = new Map(fields.map((field) => [field.id, field]))
  const normalized: MetadataTemplate[] = []
  const seen = new Set<string>()

  for (const entry of value) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : ""
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : ""
    if (!id || !name || seen.has(id)) continue
    seen.add(id)

    const sectionTypes = Array.isArray(entry.sectionTypes)
      ? entry.sectionTypes.filter((item): item is SectionType => typeof item === "string" && SECTION_TYPE_VALUES.includes(item as SectionType))
      : undefined

    const fieldDefaults: Record<string, MetadataValue> = {}
    if (isRecord(entry.fieldDefaults)) {
      for (const [fieldId, fieldValue] of Object.entries(entry.fieldDefaults)) {
        const field = fieldMap.get(fieldId)
        if (!field) continue
        fieldDefaults[fieldId] = normalizeMetadataValue(field, fieldValue)
      }
    }

    normalized.push({
      id,
      name,
      sectionTypes: sectionTypes && sectionTypes.length > 0 ? sectionTypes : undefined,
      fieldDefaults,
    })
  }

  if (normalized.length === 0) {
    return getDefaultMetadataTemplates()
  }

  return normalized
}

const normalizeSectionLayouts = (value: unknown): SectionLayout[] => {
  const defaults = getDefaultSectionLayouts()
  const byType = new Map(defaults.map((layout) => [layout.sectionType, layout]))

  if (Array.isArray(value)) {
    for (const entry of value) {
      if (!isRecord(entry)) continue
      const sectionType = typeof entry.sectionType === "string" ? (entry.sectionType as SectionType) : null
      if (!sectionType || !SECTION_TYPE_VALUES.includes(sectionType)) continue
      const current = byType.get(sectionType) ?? getDefaultSectionLayout(sectionType)
      const titleAlign = entry.titleAlign === "center" ? "center" : "left"
      const breakBefore =
        entry.breakBefore === "none" || entry.breakBefore === "line" || entry.breakBefore === "page-break" || entry.breakBefore === "inherit"
          ? entry.breakBefore
          : current.breakBefore
      byType.set(sectionType, {
        sectionType,
        includeTitle: typeof entry.includeTitle === "boolean" ? entry.includeTitle : current.includeTitle,
        includeText: typeof entry.includeText === "boolean" ? entry.includeText : current.includeText,
        titleFormat: typeof entry.titleFormat === "string" && entry.titleFormat.trim() ? entry.titleFormat : current.titleFormat,
        titleAlign,
        titleUppercase: typeof entry.titleUppercase === "boolean" ? entry.titleUppercase : current.titleUppercase,
        breakBefore,
      })
    }
  }

  return SECTION_TYPE_VALUES.map((sectionType) => byType.get(sectionType) ?? getDefaultSectionLayout(sectionType))
}

const normalizeCompilePresets = (value: unknown): CompilePreset[] => {
  if (!Array.isArray(value) || value.length === 0) {
    return getDefaultCompilePresets()
  }

  const normalized: CompilePreset[] = []
  const seen = new Set<string>()

  for (const entry of value) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : ""
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : ""
    const outputFormat = typeof entry.outputFormat === "string" ? (entry.outputFormat as CompileOutputFormat) : "docx"

    if (!id || !name || seen.has(id)) continue
    if (!COMPILE_OUTPUT_FORMATS.includes(outputFormat)) continue
    seen.add(id)

    const nodeSeparator = typeof entry.nodeSeparator === "string" ? (entry.nodeSeparator as CompileSeparator) : "line"
    const headingMode = typeof entry.headingMode === "string" ? (entry.headingMode as CompileHeadingMode) : "project-hierarchy"

    normalized.push({
      id,
      name,
      description: typeof entry.description === "string" ? entry.description : undefined,
      outputFormat,
      includeFrontMatter: typeof entry.includeFrontMatter === "boolean" ? entry.includeFrontMatter : true,
      includeBackMatter: typeof entry.includeBackMatter === "boolean" ? entry.includeBackMatter : true,
      includeResearch: typeof entry.includeResearch === "boolean" ? entry.includeResearch : false,
      includeNotes: typeof entry.includeNotes === "boolean" ? entry.includeNotes : false,
      includeSynopsis: typeof entry.includeSynopsis === "boolean" ? entry.includeSynopsis : false,
      headingMode: headingMode === "flat" ? "flat" : "project-hierarchy",
      nodeSeparator: nodeSeparator === "none" || nodeSeparator === "page-break" ? nodeSeparator : "line",
      sectionLayouts: normalizeSectionLayouts(entry.sectionLayouts),
    })
  }

  if (normalized.length === 0) {
    return getDefaultCompilePresets()
  }

  const seenIds = new Set(normalized.map((preset) => preset.id))
  for (const preset of getDefaultCompilePresets()) {
    if (!seenIds.has(preset.id)) {
      normalized.push({
        ...preset,
        sectionLayouts: cloneSectionLayouts(preset.sectionLayouts),
      })
    }
  }

  return normalized
}

export const normalizeStoryFacts = (value: unknown): StoryFact[] =>
  (Array.isArray(value) ? value : [])
    .filter(isRecord)
    .map((fact) => ({
      label: typeof fact.label === "string" ? fact.label.trim().slice(0, STORY_FACT_LABEL_MAX) : "",
      value: typeof fact.value === "string" ? fact.value.trim().slice(0, STORY_FACT_VALUE_MAX) : "",
    }))
    .filter((fact) => fact.label || fact.value)
    .slice(0, STORY_FACTS_MAX)

export const normalizeEntities = (value: unknown): Record<string, StoryEntity> => {
  if (!isRecord(value)) return {}

  const entities: Record<string, StoryEntity> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : key
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : ""
    const type = typeof entry.type === "string" ? (entry.type as StoryEntityType) : "character"
    if (!id || !name || !STORY_ENTITY_TYPE_VALUES.includes(type)) continue

    const aliases = Array.isArray(entry.aliases)
      ? entry.aliases.map((alias) => String(alias).trim()).filter(Boolean)
      : typeof entry.aliases === "string"
        ? entry.aliases.split(",").map((alias) => alias.trim()).filter(Boolean)
        : []

    const createdAt = typeof entry.createdAt === "string" && entry.createdAt ? entry.createdAt : new Date().toISOString()
    const updatedAt = typeof entry.updatedAt === "string" && entry.updatedAt ? entry.updatedAt : createdAt

    entities[id] = {
      id,
      type,
      name,
      aliases,
      summary: typeof entry.summary === "string" ? entry.summary : "",
      notes: typeof entry.notes === "string" ? entry.notes : "",
      ...(Array.isArray(entry.facts) && entry.facts.length > 0 ? { facts: normalizeStoryFacts(entry.facts) } : {}),
      color: typeof entry.color === "string" && entry.color ? entry.color : undefined,
      createdAt,
      updatedAt,
    }
  }

  return entities
}

const normalizeCollections = (value: unknown, validDocumentIds: Set<string>): Collection[] => {
  if (!Array.isArray(value)) return []

  const collections: Collection[] = []
  const seen = new Set<string>()

  for (const entry of value) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : ""
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : ""
    if (!id || !name || seen.has(id)) continue
    seen.add(id)

    const kind: CollectionKind = entry.kind === "search" ? "search" : "manual"
    const documentIds = Array.isArray(entry.documentIds)
      ? entry.documentIds.filter((item): item is string => typeof item === "string" && validDocumentIds.has(item))
      : []
    const createdAt = typeof entry.createdAt === "string" && entry.createdAt ? entry.createdAt : new Date().toISOString()
    const updatedAt = typeof entry.updatedAt === "string" && entry.updatedAt ? entry.updatedAt : createdAt
    const query =
      isRecord(entry.search) && typeof entry.search.query === "string" ? entry.search.query.trim() : ""

    collections.push({
      id,
      name,
      kind,
      documentIds: kind === "manual" ? documentIds : [],
      search: kind === "search" ? { query } : undefined,
      createdAt,
      updatedAt,
    })
  }

  return collections
}

const clampInteger = (value: unknown, min: number, max: number, fallback: number): number => {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

const normalizeSnapshotSettings = (value: unknown): SnapshotSettings => {
  const source = isRecord(value) ? value : {}
  return {
    enabled: typeof source.enabled === "boolean" ? source.enabled : DEFAULT_SNAPSHOT_SETTINGS.enabled,
    autoOnManualSave:
      typeof source.autoOnManualSave === "boolean" ? source.autoOnManualSave : DEFAULT_SNAPSHOT_SETTINGS.autoOnManualSave,
    autoOnInterval:
      typeof source.autoOnInterval === "boolean" ? source.autoOnInterval : DEFAULT_SNAPSHOT_SETTINGS.autoOnInterval,
    intervalMinutes: clampInteger(
      source.intervalMinutes,
      1,
      240,
      DEFAULT_SNAPSHOT_SETTINGS.intervalMinutes,
    ),
    maxSnapshotsPerDocument: clampInteger(
      source.maxSnapshotsPerDocument,
      10,
      500,
      DEFAULT_SNAPSHOT_SETTINGS.maxSnapshotsPerDocument,
    ),
    autoBeforeRestore:
      typeof source.autoBeforeRestore === "boolean" ? source.autoBeforeRestore : DEFAULT_SNAPSHOT_SETTINGS.autoBeforeRestore,
  }
}

const normalizeTargetsSettings = (value: unknown): TargetsSettings => {
  const source = isRecord(value) ? value : {}
  const historySource = isRecord(source.dailyWordHistory) ? source.dailyWordHistory : {}
  const dailyWordHistory = Object.entries(historySource).reduce<Record<string, number>>((acc, [dateKey, rawWords]) => {
    const words = clampInteger(rawWords, 0, 2_000_000, 0)
    if (words > 0) {
      acc[dateKey] = words
    }
    return acc
  }, {})

  return {
    sessionWordTarget: clampInteger(source.sessionWordTarget, 100, 500_000, DEFAULT_TARGETS_SETTINGS.sessionWordTarget),
    projectWordTarget: clampInteger(source.projectWordTarget, 1000, 2_000_000, DEFAULT_TARGETS_SETTINGS.projectWordTarget),
    defaultDocumentWordTarget: clampInteger(
      source.defaultDocumentWordTarget,
      100,
      500_000,
      DEFAULT_TARGETS_SETTINGS.defaultDocumentWordTarget,
    ),
    dailyWordHistory,
    writingRecord: normalizeWritingRecord(source.writingRecord),
    ...(typeof source.deadline === "string" && DAY_KEY_PATTERN.test(source.deadline) ? { deadline: source.deadline } : {}),
    ...normalizeByWriter("wordsByWriter", source.wordsByWriter),
    ...normalizeByWriter("typedByWriter", source.typedByWriter),
  }
}

// Kept only when someone has words in it, so projects one person writes alone don't change shape.
const normalizeByWriter = <K extends "wordsByWriter" | "typedByWriter">(key: K, value: unknown): Partial<Record<K, Record<string, Record<string, number>>>> => {
  if (!isRecord(value)) return {}
  const wordsByWriter: Record<string, Record<string, number>> = {}
  for (const [writerId, days] of Object.entries(value)) {
    if (!isRecord(days)) continue
    const kept: Record<string, number> = {}
    for (const [day, rawWords] of Object.entries(days)) {
      const words = clampInteger(rawWords, 0, 2_000_000, 0)
      if (words > 0 && DAY_KEY_PATTERN.test(day)) kept[day] = words
    }
    if (Object.keys(kept).length > 0) wordsByWriter[writerId] = kept
  }
  return Object.keys(wordsByWriter).length > 0 ? ({ [key]: wordsByWriter } as Partial<Record<K, Record<string, Record<string, number>>>>) : {}
}

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

const normalizeWritingRecord = (value: unknown): Record<string, WritingDay> => {
  const source = isRecord(value) ? value : {}
  const record: Record<string, WritingDay> = {}
  for (const [day, raw] of Object.entries(source)) {
    if (!DAY_KEY_PATTERN.test(day) || !isRecord(raw)) continue
    const entry: WritingDay = {
      typed: clampInteger(raw.typed, 0, 2_000_000, 0),
      broughtIn: clampInteger(raw.broughtIn, 0, 2_000_000, 0),
      sessions: clampInteger(raw.sessions, 0, 1_000, 0),
      minutes: clampInteger(raw.minutes, 0, 1_440, 0),
    }
    if (entry.typed + entry.broughtIn + entry.sessions + entry.minutes > 0) record[day] = entry
  }
  return record
}

const normalizeProjectSettings = (value: unknown, fallbackTheme = "system", fallbackFontSize = "16"): ProjectSettings => {
  const source = isRecord(value) ? value : {}
  const theme = typeof source.theme === "string" && source.theme ? source.theme : fallbackTheme
  const fontSize = typeof source.fontSize === "string" && source.fontSize ? source.fontSize : fallbackFontSize

  const metadataFields = normalizeMetadataFields(source.metadataFields)
  const metadataTemplates = normalizeMetadataTemplates(source.metadataTemplates, metadataFields)
  const compilePresets = normalizeCompilePresets(source.compilePresets)
  const defaultCompilePresetId =
    typeof source.defaultCompilePresetId === "string" && compilePresets.some((preset) => preset.id === source.defaultCompilePresetId)
      ? source.defaultCompilePresetId
      : compilePresets[0]?.id ?? "preset-manuscript-docx"

  const bookDesign = normalizeBookDesign(source.bookDesign)
  const drafts = normalizeFrozenDrafts(source.drafts)
  const publishPath = PUBLISH_PATHS.includes(source.publishPath as PublishPath) ? (source.publishPath as PublishPath) : undefined
  const submissionPackage = normalizeSubmissionPackage(source.submissionPackage)
  const binderTrash = normalizeBinderTrash(source.binderTrash)
  const nextTimeNotes = normalizeNextTimeNotes(source.nextTimeNotes)
  const suggestOnly = Array.isArray(source.suggestOnly)
    ? Array.from(new Set(source.suggestOnly.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 80))).slice(0, 50)
    : []

  return {
    theme,
    fontSize,
    snapshotSettings: normalizeSnapshotSettings(source.snapshotSettings),
    targetsSettings: normalizeTargetsSettings(source.targetsSettings),
    metadataFields,
    metadataTemplates,
    compilePresets,
    defaultCompilePresetId,
    ...(bookDesign ? { bookDesign } : {}),
    ...(drafts.length > 0 ? { drafts } : {}),
    ...(suggestOnly.length > 0 ? { suggestOnly } : {}),
    ...(publishPath ? { publishPath } : {}),
    ...(submissionPackage ? { submissionPackage } : {}),
    ...(binderTrash.length > 0 ? { binderTrash } : {}),
    ...(Object.keys(nextTimeNotes).length > 0 ? { nextTimeNotes } : {}),
  }
}

// The Trash as it should be: whole entries only, and none deleted more than BINDER_TRASH_DAYS ago,
// so anything left that long is gone for good the next time the project is opened or saved.
const normalizeBinderTrash = (value: unknown, at = Date.now()): BinderTrashEntry[] => {
  if (!Array.isArray(value)) return []
  const cutoff = at - BINDER_TRASH_DAYS * 24 * 60 * 60 * 1000
  const entries: BinderTrashEntry[] = []
  for (const raw of value.slice(0, 500)) {
    if (!isRecord(raw) || typeof raw.trashedAt !== "string") continue
    const trashed = Date.parse(raw.trashedAt)
    if (!Number.isFinite(trashed) || trashed < cutoff) continue
    const [node] = normalizeTreeNodes([raw.node])
    if (!node) continue
    entries.push({
      node,
      trashedAt: new Date(trashed).toISOString(),
      parentId: typeof raw.parentId === "string" && raw.parentId ? raw.parentId : null,
      index: clampInteger(raw.index, 0, 100_000, 0),
    })
  }
  return entries
}

export const normalizeSubmissionPackage = (value: unknown): SubmissionPackage | undefined => {
  if (!isRecord(value)) return undefined
  const text = (field: unknown, max = SUBMISSION_PIECE_MAX) => (typeof field === "string" ? field.slice(0, max) : "")
  return {
    headerTitle: text(value.headerTitle, 60),
    query: text(value.query),
    synopsisShort: text(value.synopsisShort),
    synopsisLong: text(value.synopsisLong),
    bio: text(value.bio),
    comps: text(value.comps),
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString(),
  }
}

const normalizeFrozenDrafts = (value: unknown): FrozenDraft[] => {
  if (!Array.isArray(value)) return []
  const drafts: FrozenDraft[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || !isRecord(entry.pages)) continue
    const pages: FrozenDraft["pages"] = {}
    for (const [documentId, page] of Object.entries(entry.pages)) {
      if (!isRecord(page) || typeof page.snapshotId !== "string" || !page.snapshotId) continue
      pages[documentId] = {
        snapshotId: page.snapshotId,
        words: typeof page.words === "number" && Number.isFinite(page.words) ? Math.max(0, Math.round(page.words)) : 0,
        hash: typeof page.hash === "string" ? page.hash : "",
      }
    }
    const titles: Record<string, string> = {}
    if (isRecord(entry.titles)) for (const [id, title] of Object.entries(entry.titles)) if (typeof title === "string") titles[id] = title.slice(0, 200)
    drafts.push({
      id: entry.id.slice(0, 80),
      name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim().slice(0, 80) : `Draft ${drafts.length + 1}`,
      createdAt: typeof entry.createdAt === "string" ? entry.createdAt : new Date().toISOString(),
      pages,
      order: Array.isArray(entry.order) ? entry.order.filter((id): id is string => typeof id === "string" && Object.hasOwn(pages, id)) : Object.keys(pages),
      titles,
      wordCount: typeof entry.wordCount === "number" && Number.isFinite(entry.wordCount) ? Math.max(0, Math.round(entry.wordCount)) : 0,
    })
  }
  return drafts.slice(-MAX_FROZEN_DRAFTS)
}

// Snapshots a project's frozen drafts keep, by page, so pruning and history limits leave them be.
export const draftSnapshotIds = (settings: Pick<ProjectSettings, "drafts"> | undefined): Set<string> => {
  const ids = new Set<string>()
  for (const draft of settings?.drafts ?? []) for (const [documentId, page] of Object.entries(draft.pages)) ids.add(`${documentId}\u0000${page.snapshotId}`)
  return ids
}

const normalizeTreeNodes = (value: unknown, parentType: TreeNode["type"] = "folder"): TreeNode[] => {
  if (!Array.isArray(value)) return []

  const nodes: TreeNode[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const type = entry.type === "folder" || entry.type === "document" ? entry.type : parentType === "folder" ? "document" : "folder"
    const label = typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : type === "folder" ? "Untitled Folder" : "Untitled Document"
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const sectionType = normalizeSectionType(entry.sectionType, type, label)
    const includeInCompile = typeof entry.includeInCompile === "boolean" ? entry.includeInCompile : true
    const metadataTemplateId = typeof entry.metadataTemplateId === "string" ? entry.metadataTemplateId : null

    const node: TreeNode = {
      id,
      label,
      type,
      sectionType,
      includeInCompile,
      metadataTemplateId,
    }

    if (type === "folder") {
      node.children = normalizeTreeNodes(entry.children, type)
    }

    nodes.push(node)
  }

  return nodes
}

const getTemplateById = (templates: MetadataTemplate[], templateId: string | null | undefined): MetadataTemplate | null => {
  if (!templateId) return null
  return templates.find((template) => template.id === templateId) ?? null
}

export const findTemplateForSectionType = (templates: MetadataTemplate[], sectionType: SectionType): MetadataTemplate | null => {
  const exact = templates.find((template) => template.sectionTypes?.includes(sectionType))
  return exact ?? templates[0] ?? null
}

export const buildMetadataDefaults = (
  fields: MetadataFieldDefinition[],
  template: MetadataTemplate | null,
): Record<string, MetadataValue> => {
  const defaults: Record<string, MetadataValue> = {}

  for (const field of fields) {
    defaults[field.id] = field.defaultValue ?? (field.type === "multi-select" ? [] : "")
  }

  if (template) {
    for (const [fieldId, value] of Object.entries(template.fieldDefaults)) {
      defaults[fieldId] = value
    }
  }

  return defaults
}

const findNodeById = (nodes: TreeNode[], nodeId: string): TreeNode | null => {
  for (const node of nodes) {
    if (node.id === nodeId) return node
    if (node.children?.length) {
      const found = findNodeById(node.children, nodeId)
      if (found) return found
    }
  }
  return null
}

export const getDocumentNodeIds = (nodes: TreeNode[], acc: string[] = []): string[] => {
  for (const node of nodes) {
    if (node.type === "document") acc.push(node.id)
    if (node.children?.length) getDocumentNodeIds(node.children, acc)
  }
  return acc
}

// Every item's id, folders included.
export const collectNodeIds = (nodes: TreeNode[], acc: string[] = []): string[] => {
  for (const node of nodes) {
    acc.push(node.id)
    if (node.children?.length) collectNodeIds(node.children, acc)
  }
  return acc
}

// The pages in the binder's Trash, which stay in the project but out of everything that reads the tree.
export const trashedDocumentIds = (settings: Pick<ProjectSettings, "binderTrash"> | undefined): Set<string> =>
  new Set(getDocumentNodeIds((settings?.binderTrash ?? []).map((entry) => entry.node)))

const normalizeDocument = (
  value: unknown,
  fields: MetadataFieldDefinition[],
  templateDefaults: Record<string, MetadataValue>,
  defaultWordTarget: number,
  now: string,
): DocumentData => {
  const source = isRecord(value) ? value : {}
  const content = typeof source.content === "string" ? source.content : ""
  const synopsis = typeof source.synopsis === "string" ? source.synopsis : ""
  const notes = typeof source.notes === "string" ? source.notes : ""
  const research = normalizeResearchItem(source.research, now)
  const rawComments = Array.isArray(source.comments) ? source.comments : []
  const comments = rawComments
    .map((comment, index): DocumentComment | null => {
      if (!isRecord(comment)) return null
      const createdAt =
        typeof comment.createdAt === "string" && comment.createdAt ? comment.createdAt : now
      const updatedAt =
        typeof comment.updatedAt === "string" && comment.updatedAt ? comment.updatedAt : createdAt

      return {
        id:
          typeof comment.id === "string" && comment.id
            ? comment.id
            : `comment-${createdAt}-${index}`,
        text: typeof comment.text === "string" ? comment.text : "",
        quote: typeof comment.quote === "string" && comment.quote.trim() ? comment.quote.trim() : undefined,
        resolved: typeof comment.resolved === "boolean" ? comment.resolved : false,
        createdAt,
        updatedAt,
      }
    })
    .filter((comment): comment is DocumentComment => comment !== null)
  const rawBookmarks = Array.isArray(source.bookmarks) ? source.bookmarks : []
  const bookmarks = rawBookmarks
    .map((bookmark, index): DocumentBookmark | null => {
      if (!isRecord(bookmark)) return null
      const createdAt = typeof bookmark.createdAt === "string" && bookmark.createdAt ? bookmark.createdAt : now
      const from = typeof bookmark.from === "number" && Number.isFinite(bookmark.from) ? Math.max(0, bookmark.from) : 0
      const to = typeof bookmark.to === "number" && Number.isFinite(bookmark.to) ? Math.max(from, bookmark.to) : from
      const name = typeof bookmark.name === "string" && bookmark.name.trim() ? bookmark.name.trim() : ""
      const snippet = typeof bookmark.snippet === "string" ? bookmark.snippet.trim() : ""
      if (!name && !snippet) return null
      return {
        id: typeof bookmark.id === "string" && bookmark.id ? bookmark.id : `bookmark-${createdAt}-${index}`,
        name: (name || snippet || "Bookmark").slice(0, 80),
        snippet: snippet.slice(0, 180),
        from,
        to,
        createdAt,
      }
    })
    .filter((bookmark): bookmark is DocumentBookmark => bookmark !== null)

  const metadata: Record<string, MetadataValue> = { ...templateDefaults }
  const metadataSource = isRecord(source.metadata) ? source.metadata : {}
  const fieldMap = new Map(fields.map((field) => [field.id, field]))

  for (const field of fields) {
    const candidate = metadataSource[field.id]
    if (candidate !== undefined) {
      metadata[field.id] = normalizeMetadataValue(field, candidate)
      continue
    }

    // Legacy fields migration
    if (field.id === "status" && typeof source.status === "string") metadata[field.id] = source.status
    if (field.id === "label" && typeof source.label === "string") metadata[field.id] = source.label
    if (field.id === "keywords" && typeof source.keywords === "string") metadata[field.id] = source.keywords
  }

  const statusField = fieldMap.get("status")
  const labelField = fieldMap.get("label")
  const keywordsField = fieldMap.get("keywords")

  const status =
    typeof metadata.status === "string"
      ? metadata.status
      : typeof source.status === "string"
        ? source.status
        : (statusField?.defaultValue as string | undefined) ?? "to-do"
  const label =
    typeof metadata.label === "string"
      ? metadata.label
      : typeof source.label === "string"
        ? source.label
        : (labelField?.defaultValue as string | undefined) ?? "none"
  const keywords =
    typeof metadata.keywords === "string"
      ? metadata.keywords
      : typeof source.keywords === "string"
        ? source.keywords
        : (keywordsField?.defaultValue as string | undefined) ?? ""

  const storyTime = normalizeStoryTime(source.storyTime)
  return {
    content,
    synopsis,
    notes,
    wordTarget: clampInteger(source.wordTarget, 100, 500_000, defaultWordTarget),
    research,
    ...(storyTime ? { storyTime } : {}),
    comments,
    bookmarks,
    status,
    label,
    keywords,
    metadata,
    wordCount: typeof source.wordCount === "number" ? source.wordCount : computeWordCount(content),
    createdAt: typeof source.createdAt === "string" && source.createdAt ? source.createdAt : now,
    lastModified: typeof source.lastModified === "string" && source.lastModified ? source.lastModified : now,
  }
}

const createDefaultTreeAndDocs = (projectName: string, settings: ProjectSettings, now: string): {
  tree: TreeNode[]
  documents: Record<string, DocumentData>
} => {
  const manuscriptId = `folder-${Date.now()}`
  const chapterId = `folder-${Date.now() + 1}`
  const sceneId = `doc-${Date.now() + 2}`

  const sceneTemplate = findTemplateForSectionType(settings.metadataTemplates, "scene")
  const sceneMetadata = buildMetadataDefaults(settings.metadataFields, sceneTemplate)

  const tree: TreeNode[] = [
    {
      id: "root",
      label: projectName || "My Project",
      type: "folder",
      sectionType: "chapter",
      includeInCompile: true,
      children: [
        {
          id: manuscriptId,
          label: "Manuscript",
          type: "folder",
          sectionType: "chapter",
          includeInCompile: true,
          children: [
            {
              id: chapterId,
              label: "Chapter 1",
              type: "folder",
              sectionType: "chapter",
              includeInCompile: true,
              children: [
                {
                  id: sceneId,
                  label: "Scene 1",
                  type: "document",
                  sectionType: "scene",
                  includeInCompile: true,
                  metadataTemplateId: sceneTemplate?.id ?? null,
                },
              ],
            },
          ],
        },
      ],
    },
  ]

  const documents: Record<string, DocumentData> = {
    [sceneId]: {
      content: "",
      synopsis: "",
      notes: "",
      wordTarget: settings.targetsSettings.defaultDocumentWordTarget,
      comments: [],
      bookmarks: [],
      status: typeof sceneMetadata.status === "string" ? sceneMetadata.status : "to-do",
      label: typeof sceneMetadata.label === "string" ? sceneMetadata.label : "none",
      keywords: typeof sceneMetadata.keywords === "string" ? sceneMetadata.keywords : "",
      metadata: sceneMetadata,
      wordCount: 0,
      createdAt: now,
      lastModified: now,
    },
  }

  return { tree, documents }
}

const SNAPSHOT_TRIGGERS: SnapshotTrigger[] = ["manual", "manual-save", "interval", "before-restore", "draft"]

// A snapshot as it arrives from anywhere (a file, an older project, a browser), or null if it isn't one.
export const normalizeSnapshot = (value: unknown, fallbackId: string, now = new Date().toISOString()): DocumentSnapshot | null => {
  if (!isRecord(value)) return null
  const content = typeof value.content === "string" ? value.content : ""
  const createdAt = typeof value.createdAt === "string" && value.createdAt ? value.createdAt : now
  const trigger = SNAPSHOT_TRIGGERS.includes(value.trigger as SnapshotTrigger) ? (value.trigger as SnapshotTrigger) : "manual"
  const note = typeof value.note === "string" ? value.note.trim() : ""
  return {
    id: typeof value.id === "string" && value.id ? value.id : fallbackId,
    createdAt,
    ...(note ? { note } : {}),
    contentHash: typeof value.contentHash === "string" && value.contentHash ? value.contentHash : computeContentHash(content),
    content,
    wordCount: typeof value.wordCount === "number" && Number.isFinite(value.wordCount) ? value.wordCount : computeWordCount(content),
    trigger,
  }
}

// Projects used to carry each page's snapshots inside the page, and backups, copies kept on a
// device and older browsers still do. This takes them out of a project as it arrived, before
// normalizeProject (which leaves them out) sees it.
export const extractEmbeddedSnapshots = (value: unknown): PageSnapshot[] => {
  const documents = isRecord(value) && isRecord(value.documents) ? value.documents : null
  if (!documents) return []
  const now = new Date().toISOString()
  const found: PageSnapshot[] = []
  for (const [documentId, document] of Object.entries(documents)) {
    const list = isRecord(document) && Array.isArray(document.snapshots) ? document.snapshots : []
    list.forEach((entry, index) => {
      const snapshot = normalizeSnapshot(entry, `snapshot-${documentId}-${index}`, now)
      if (snapshot) found.push({ documentId, snapshot })
    })
  }
  return found
}

export const normalizeProject = (value: unknown): AscriviaProject => {
  const source = isRecord(value) ? value : {}
  const now = new Date().toISOString()
  const sourceMetadata = isRecord(source.metadata) ? source.metadata : {}
  const name = typeof sourceMetadata.name === "string" && sourceMetadata.name.trim() ? sourceMetadata.name.trim() : "Untitled Project"
  const version = typeof sourceMetadata.version === "string" && sourceMetadata.version ? sourceMetadata.version : "1.2.0"
  const createdAt = typeof sourceMetadata.createdAt === "string" && sourceMetadata.createdAt ? sourceMetadata.createdAt : now
  const lastModified = typeof sourceMetadata.lastModified === "string" && sourceMetadata.lastModified ? sourceMetadata.lastModified : now

  const fallbackTheme = isRecord(source.settings) && typeof source.settings.theme === "string" ? source.settings.theme : "system"
  const fallbackFontSize = isRecord(source.settings) && typeof source.settings.fontSize === "string" ? source.settings.fontSize : "16"
  const settings = normalizeProjectSettings(source.settings, fallbackTheme, fallbackFontSize)

  let treeStructure = normalizeTreeNodes(source.treeStructure, "folder")
  if (treeStructure.length === 0) {
    const defaults = createDefaultTreeAndDocs(name, settings, now)
    treeStructure = defaults.tree
  }

  const rawDocuments = isRecord(source.documents) ? source.documents : {}
  const documents: Record<string, DocumentData> = {}
  const documentNodeIds = getDocumentNodeIds(treeStructure)

  // Pages in the Trash keep their text; an entry whose items are back in the tree is dropped.
  const inTree = new Set(collectNodeIds(treeStructure))
  const binderTrash = (settings.binderTrash ?? []).filter((entry) => !collectNodeIds([entry.node]).some((id) => inTree.has(id)))
  if (binderTrash.length > 0) settings.binderTrash = binderTrash
  else delete settings.binderTrash
  const trashedDocumentIds = getDocumentNodeIds(binderTrash.map((entry) => entry.node))

  for (const docId of [...documentNodeIds, ...trashedDocumentIds]) {
    const node = findNodeById(treeStructure, docId)
    const template =
      getTemplateById(settings.metadataTemplates, node?.metadataTemplateId) ??
      findTemplateForSectionType(settings.metadataTemplates, node?.sectionType ?? "scene")
    const defaults = buildMetadataDefaults(settings.metadataFields, template)
    documents[docId] = normalizeDocument(
      rawDocuments[docId],
      settings.metadataFields,
      defaults,
      settings.targetsSettings.defaultDocumentWordTarget,
      now,
    )

    if (node && (node.metadataTemplateId === undefined || node.metadataTemplateId === null)) {
      node.metadataTemplateId = template?.id ?? null
    }
  }

  const entities = normalizeEntities(source.entities)
  const collections = normalizeCollections(source.collections, new Set(documentNodeIds))

  if (Object.keys(documents).length === 0) {
    const defaults = createDefaultTreeAndDocs(name, settings, now)
    return {
      metadata: {
        name,
        version,
        createdAt,
        lastModified,
      },
      settings,
      treeStructure: defaults.tree,
      documents: defaults.documents,
      entities,
      collections: normalizeCollections(source.collections, new Set(getDocumentNodeIds(defaults.tree))),
    }
  }

  return {
    metadata: {
      name,
      version,
      createdAt,
      lastModified,
    },
    settings,
    treeStructure,
    documents,
    entities,
    collections,
  }
}

export const createEmptyProject = (name: string): AscriviaProject => {
  const now = new Date().toISOString()
  const settings = getDefaultProjectSettings("system", "16")
  const defaults = createDefaultTreeAndDocs(name, settings, now)

  return {
    metadata: {
      name: name || "Untitled Project",
      version: "1.2.0",
      createdAt: now,
      lastModified: now,
    },
    settings,
    treeStructure: defaults.tree,
    documents: defaults.documents,
    entities: {},
    collections: [],
  }
}

export const extractCurrentProject = (
  currentProject: AscriviaProject | null,
  projectName: string,
  treeData: TreeNode[],
  documents: Record<string, DocumentData>,
  theme: string,
  fontSize: string,
  nextSettings?: ProjectSettings,
  entities?: Record<string, StoryEntity>,
  collections?: Collection[],
): AscriviaProject => {
  const now = new Date().toISOString()

  const baseSettings =
    nextSettings ??
    currentProject?.settings ??
    getDefaultProjectSettings(theme || "system", fontSize || "16")

  const normalizedSettings = normalizeProjectSettings(baseSettings, theme, fontSize)
  normalizedSettings.theme = theme
  normalizedSettings.fontSize = fontSize

  return normalizeProject({
    metadata: {
      name: projectName,
      version: currentProject?.metadata.version || "1.2.0",
      createdAt: currentProject?.metadata.createdAt || now,
      lastModified: now,
    },
    settings: normalizedSettings,
    treeStructure: treeData,
    documents,
    entities: entities ?? currentProject?.entities ?? {},
    collections: collections ?? currentProject?.collections ?? [],
  })
}
