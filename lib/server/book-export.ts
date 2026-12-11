// Books made on Ascrivia's server for the phone app (app/api/export/book): the print-ready PDF in a book
// size and the EPUB, typeset by the same code the website runs in the browser (lib/compile-pdf.ts,
// lib/compile-epub.ts), so a book comes out the same from either. The text is the book as last saved,
// so the phone saves first.
//
// Drawing a book page by page into one stream each
// (lib/compile-book-pdf.ts) keeps a 150,000-word novel under 48 MB of heap; longer books are made on
// the website, where the browser has room.

import { buildCompileBundle } from "../compile-pipeline"
import { buildEpubBytes } from "../compile-epub"
import { buildPdfBytes, PDF_TRIMS, type PdfTrimId } from "../compile-pdf"
import type { CloudDb } from "../cloud/local-db"
import { createLocalProjectStore } from "../cloud/projects"
import { ProjectStoreError } from "../cloud/project-storage"
import type { User } from "../community/types"
import type { CompileOutputFormat, AscriviaProject } from "../project-types"

export type BookExportFormat = "pdf" | "epub"

export const BOOK_EXPORT_WORD_LIMIT = 150_000

const CONTENT_TYPES: Record<BookExportFormat, string> = { pdf: "application/pdf", epub: "application/epub+zip" }

export class BookExportError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = "BookExportError"
  }
}

export interface BookExportFile {
  bytes: Uint8Array
  fileName: string
  contentType: string
}

// The compile preset the website would pick for this format (components/writing-app.tsx
// chooseCompileFormat): the book's default if it makes this format, otherwise the first that does and
// leaves out notes and research, otherwise the default made in this format.
const presetFor = (project: AscriviaProject, format: CompileOutputFormat): string | null => {
  const presets = project.settings.compilePresets
  const fits = (preset: (typeof presets)[number]) => preset.outputFormat === format && !preset.includeNotes && !preset.includeResearch
  const chosen = presets.find((preset) => preset.id === project.settings.defaultCompilePresetId && fits(preset)) ?? presets.find(fits)
  return chosen?.id ?? project.settings.defaultCompilePresetId ?? null
}

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length

export async function exportBook(db: CloudDb, userId: string, input: unknown): Promise<BookExportFile> {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
  const projectId = typeof source.projectId === "string" && source.projectId.length > 0 && source.projectId.length <= 200 ? source.projectId : null
  const format: BookExportFormat | null = source.format === "pdf" || source.format === "epub" ? source.format : null
  if (!projectId || !format) throw new BookExportError(400, "invalid", "Ascrivia's server didn't understand that request.")
  const trimId: PdfTrimId = PDF_TRIMS.some((trim) => trim.id === source.trim) ? (source.trim as PdfTrimId) : "letter"

  // Whoever can open the book (its owner, co-writers and editors) can make it into a file.
  let project: AscriviaProject
  try {
    project = (await createLocalProjectStore(db, () => userId).get(projectId)).project
  } catch (error) {
    if (error instanceof ProjectStoreError) throw new BookExportError(error.code === "not-found" ? 404 : 403, error.code, error.message)
    throw error
  }

  const design = project.settings.bookDesign?.enabled ? project.settings.bookDesign : null
  const author = design?.author.trim() || (await db.get<User>("users", userId))?.displayName?.trim() || ""
  const bundle = buildCompileBundle(project, presetFor(project, format), format)
  if (format === "pdf" && wordsIn(bundle.text) > BOOK_EXPORT_WORD_LIMIT) {
    throw new BookExportError(
      413,
      "too-long",
      `Books over ${BOOK_EXPORT_WORD_LIMIT.toLocaleString("en-US")} words are typeset on the website for now. Open this one there to make its PDF.`,
    )
  }

  let bytes: Uint8Array
  try {
    bytes = format === "pdf" ? await buildPdfBytes(bundle, { trim: trimId, design, author }) : await buildEpubBytes(bundle, { design, author })
  } catch (error) {
    // Characters no PDF font has (lib/pdf-layout.ts missingCharactersMessage) are the writer's to fix.
    if (error instanceof Error && error.message.startsWith("PDF export cannot preserve")) throw new BookExportError(422, "characters", error.message)
    throw error
  }
  return { bytes, fileName: `${bundle.fileNameBase}.${format}`, contentType: CONTENT_TYPES[format] }
}
