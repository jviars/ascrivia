import type { CompileOutputFormat, CompilePreset, CompileSeparator, AscriviaProject, SectionType, TitleAlign, TreeNode } from "./project-types"
import { getDefaultSectionLayouts } from "./project-types"
import { formatLayoutTitle, layoutForSection, resolveBreakBefore, shouldSkipLayoutSegment } from "./compile-layouts"
import { decodeHtmlEntities } from "./snapshot-utils"
import { withoutPendingSuggestions } from "./suggestions"

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

// Tags come off before entities are decoded, so typed text like "&lt;b&gt;" survives as "<b>".
const stripHtml = (value: string): string =>
  decodeHtmlEntities(
    value
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|h[1-6]|li|blockquote)>|<hr[^>]*>/gi, "\n\n")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim()

// Markdown keeps what the editor marks up: bold, italics, headings, lists, quotes and page breaks.
// Headings in the text sit under the section's own heading, at `headingLevel` and below.
const markdownFromHtml = (html: string, headingLevel: number): string => {
  const blocks: string[] = []
  const lists: Array<{ ordered: boolean; count: number; indent: string; width: number }> = []
  let quotes = 0
  let heading = 0
  let marker = ""
  let text = ""
  // Emphasis that opens where its words begin, so "<em> word</em>" reads " *word*".
  let opening = ""

  const finishBlock = () => {
    // Entities decode once, after the text is escaped, so typed "&lt;b&gt;" stays "<b>".
    const body = decodeHtmlEntities(text).trim()
    text = ""
    opening = ""
    if (!body) return

    const list = lists[lists.length - 1]
    const continuation = list ? list.indent + " ".repeat(list.width) : ""
    const first = list && marker ? list.indent + marker : continuation
    marker = ""
    const quote = "> ".repeat(quotes)
    const line = heading
      ? `${"#".repeat(Math.min(headingLevel + heading, 6))} ${body}`
      : body.replace(/^([#>+-])/, "\\$1").replace(/^(\d+)([.)])/, "$1\\$2")
    blocks.push(quote + first + line.replace(/\n/g, `\n${quote}${continuation}`))
  }

  const emphasis = (mark: string, closing: boolean) => {
    if (!closing) {
      opening += mark
    } else if (opening.endsWith(mark)) {
      opening = opening.slice(0, -mark.length)
    } else {
      const trailing = /\s*$/.exec(text)?.[0] ?? ""
      text = text.slice(0, text.length - trailing.length) + mark + trailing
    }
  }

  for (const [token, closing, rawName] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>|[^<]+/gi)) {
    if (!rawName) {
      const words = token.replace(/\s*\n\s*/g, " ").replace(/[\\*_`]/g, "\\$&")
      if (opening && words.trim()) {
        const lead = /^\s*/.exec(words)?.[0] ?? ""
        text += lead + opening + words.slice(lead.length)
        opening = ""
      } else {
        text += words
      }
      continue
    }

    const name = rawName.toLowerCase()
    const isClosing = closing === "/"
    if (name === "strong" || name === "b") {
      emphasis("**", isClosing)
    } else if (name === "em" || name === "i") {
      emphasis("*", isClosing)
    } else if (name === "br") {
      text += "  \n"
    } else if (name === "p" || name === "div") {
      finishBlock()
    } else if (/^h[1-6]$/.test(name)) {
      finishBlock()
      heading = isClosing ? 0 : Number(name[1])
    } else if (name === "li") {
      finishBlock()
      const list = lists[lists.length - 1]
      if (!isClosing && list) {
        list.count += 1
        marker = list.ordered ? `${list.count}. ` : "- "
        list.width = marker.length
      }
    } else if (name === "ul" || name === "ol") {
      finishBlock()
      if (isClosing) {
        lists.pop()
      } else {
        const parent = lists[lists.length - 1]
        lists.push({ ordered: name === "ol", count: 0, indent: parent ? parent.indent + " ".repeat(parent.width) : "", width: 2 })
      }
    } else if (name === "blockquote") {
      finishBlock()
      quotes = Math.max(0, quotes + (isClosing ? -1 : 1))
    } else if (name === "hr") {
      finishBlock()
      blocks.push(/page-break/.test(token) ? "\\pagebreak" : "---")
    }
  }
  finishBlock()

  return blocks.join("\n\n")
}

// A line between sections prints on paper (PDF, Word) as a centered scene break, as manuscripts mark one.
export const SECTION_BREAK = "* * *"

// Any visible character between tags.
const hasPrintableText = (html: string): boolean => /(?:^|>)[^<]*[^\s<]/.test(html)

// Titles match the way a reader sees them: case, spacing and closing punctuation aside.
const comparableTitle = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[\s.:;,\-–—]+$/, "")
    .trim()

// The first paragraph or heading of a document's text, past any empty ones.
const OPENING_LINE = /^(?:\s*<p\b[^>]*>(?:\s|&nbsp;|&#160;|<br\s*\/?>)*<\/p>)*\s*<(p|h[1-6])\b[^>]*>([\s\S]*?)<\/\1\s*>/i

const openingLine = (html: string): { text: string; end: number } | null => {
  const match = OPENING_LINE.exec(html)
  if (!match) return null
  return { text: decodeHtmlEntities(match[2].replace(/<[^>]*>/g, "")), end: match[0].length }
}

// The binder's folder for the whole book ("Manuscript", or "Draft" from Scrivener) holds the book; it isn't a part of it.
const isBookFolder = (node: TreeNode, depth: number): boolean =>
  node.type === "folder" && node.id !== "root" && depth <= 1 && /^(?:manuscript|draft)$/i.test(node.label.trim())

const sanitizeFileName = (value: string): string => {
  const cleaned = value.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim()
  return cleaned || "Untitled Project"
}

export const normalizeSectionType = (node: TreeNode): SectionType => {
  if (node.sectionType) return node.sectionType
  if (node.type === "folder") return "chapter"
  return "scene"
}

export const isSectionIncludedByPreset = (sectionType: SectionType, preset: CompilePreset): boolean => {
  if (sectionType === "front-matter") return preset.includeFrontMatter
  if (sectionType === "back-matter") return preset.includeBackMatter
  if (sectionType === "research") return preset.includeResearch
  if (sectionType === "notes") return preset.includeNotes
  return true
}

export interface CompileSegment {
  kind: "folder" | "document"
  id: string
  title: string
  displayTitle: string
  sectionType: SectionType
  level: number
  // The document's text as written. What prints is `segmentText(segment)`.
  html: string
  // The text opens with a line that repeats the heading printed just above it, so that line is left out.
  opensWithTitle: boolean
  synopsis?: string
  includeTitle: boolean
  includeText: boolean
  titleAlign: TitleAlign
  breakBefore: CompileSeparator
}

export interface CompileBundle {
  title: string
  fileNameBase: string
  outputFormat: CompileOutputFormat
  preset: CompilePreset
  segments: CompileSegment[]
  html: string
  markdown: string
  text: string
}

type CompileSource = Pick<AscriviaProject, "treeStructure" | "documents" | "settings">

const buildSegments = (project: CompileSource, preset: CompilePreset): CompileSegment[] => {
  const collected: Array<{
    kind: "folder" | "document"
    id: string
    title: string
    sectionType: SectionType
    level: number
    html: string
    synopsis?: string
  }> = []

  const visit = (nodes: TreeNode[], depth: number) => {
    for (const node of nodes) {
      const includeInCompile = node.includeInCompile ?? true
      if (!includeInCompile) continue

      const sectionType = normalizeSectionType(node)
      if (!isSectionIncludedByPreset(sectionType, preset)) continue

      const headingLevel = preset.headingMode === "project-hierarchy" ? Math.min(Math.max(depth + 1, 1), 6) : 2

      if (isBookFolder(node, depth)) {
        visit(node.children ?? [], depth)
        continue
      }

      if (node.type === "folder") {
        if (node.id !== "root") {
          collected.push({
            kind: "folder",
            id: node.id,
            title: node.label,
            sectionType,
            level: headingLevel,
            html: "",
          })
        }

        if (node.children?.length) {
          visit(node.children, depth + 1)
        }
        continue
      }

      const doc = project.documents[node.id]
      if (!doc) continue

      collected.push({
        kind: "document",
        id: node.id,
        title: node.label,
        sectionType,
        level: headingLevel,
        // Suggested changes print as they stood before them until they're accepted (lib/suggestions.ts).
        html: withoutPendingSuggestions(doc.content || ""),
        synopsis: doc.synopsis || "",
      })
    }
  }

  visit(project.treeStructure, 0)

  const counters = new Map<SectionType, number>()
  const segments: CompileSegment[] = []
  // Whether the last thing printed was text rather than a title. The project title is a title too.
  let afterText = false
  // The headings printed since the last text, so the same title never prints twice in a row.
  let headingsAbove: string[] = []

  for (const entry of collected) {
    const layout = layoutForSection(preset.sectionLayouts, entry.sectionType)
    const hasSynopsis = Boolean(entry.synopsis)
    if (shouldSkipLayoutSegment(layout, hasSynopsis, preset.includeSynopsis)) continue

    let number = counters.get(entry.sectionType) ?? 0
    if (layout.includeTitle) {
      number += 1
      counters.set(entry.sectionType, number)
    }

    // A chapter's document named after the chapter, or text that opens with the chapter's title,
    // would print the title again right under itself.
    const formatted = formatLayoutTitle(entry.title, layout, number)
    const displayTitle = formatted && headingsAbove.includes(comparableTitle(formatted)) ? "" : formatted
    const headings = displayTitle ? [...headingsAbove, comparableTitle(displayTitle)] : headingsAbove
    const html = layout.includeText ? entry.html : ""
    const opening = entry.kind === "document" && headings.length > 0 ? openingLine(html) : null
    const opensWithTitle = opening !== null && headings.includes(comparableTitle(opening.text))
    const printedHtml = opensWithTitle && opening ? html.slice(opening.end) : html
    const printsText =
      entry.kind === "document" && (hasPrintableText(printedHtml) || (preset.includeSynopsis && hasSynopsis))

    const requested = resolveBreakBefore(layout, preset, segments.length === 0)
    // A line or page break only comes after text, so a title is never cut off from what it introduces.
    const breakBefore = afterText && (displayTitle || printsText) ? requested : "none"

    segments.push({
      ...entry,
      displayTitle,
      includeTitle: layout.includeTitle,
      includeText: layout.includeText,
      titleAlign: layout.titleAlign,
      breakBefore,
      html,
      opensWithTitle,
    })

    if (printsText) {
      afterText = true
      headingsAbove = []
    } else if (displayTitle) {
      afterText = false
      headingsAbove = headings
    }
  }

  return segments
}

// What a segment prints of its document's text.
export const segmentText = (segment: Pick<CompileSegment, "html" | "opensWithTitle">): string => {
  if (!segment.opensWithTitle) return segment.html
  const opening = openingLine(segment.html)
  return opening ? segment.html.slice(opening.end) : segment.html
}

const getSeparatorHtml = (separator: CompileSeparator): string => {
  if (separator === "line") return "\n<hr />\n"
  if (separator === "page-break") return '\n<div style="page-break-after: always;"></div>\n'
  return ""
}

const getSeparatorMarkdown = (separator: CompileSeparator): string => {
  if (separator === "line") return "\n\n---\n\n"
  if (separator === "page-break") return "\n\n\\pagebreak\n\n"
  return "\n\n"
}

const renderSegmentHeadingHtml = (segment: CompileSegment): string => {
  if (!segment.displayTitle) return ""
  const align = segment.titleAlign === "center" ? ' style="text-align:center"' : ""
  return `<h${segment.level}${align}>${escapeHtml(segment.displayTitle)}</h${segment.level}>`
}

const renderHtml = (project: AscriviaProject, preset: CompilePreset, segments: CompileSegment[]): string => {
  const bodyParts: string[] = [`<h1>${escapeHtml(project.metadata.name)}</h1>`]

  segments.forEach((segment) => {
    const breakHtml = getSeparatorHtml(segment.breakBefore)
    if (breakHtml) bodyParts.push(breakHtml)

    const heading = renderSegmentHeadingHtml(segment)
    if (heading) bodyParts.push(heading)

    if (segment.kind === "document") {
      if (preset.includeSynopsis && segment.synopsis) {
        bodyParts.push(`<p><em>${escapeHtml(segment.synopsis)}</em></p>`)
      }
      if (segment.includeText) {
        bodyParts.push(segmentText(segment) || "<p></p>")
      }
    }
  })

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(project.metadata.name)}</title>
  <style>@media print { hr.page-break { border: 0; break-after: page; } }</style>
</head>
<body>
${bodyParts.join("\n")}
</body>
</html>`
}

const renderMarkdown = (project: AscriviaProject, preset: CompilePreset, segments: CompileSegment[]): string => {
  const parts: string[] = [`# ${project.metadata.name}`]

  segments.forEach((segment) => {
    const breakMarkdown = getSeparatorMarkdown(segment.breakBefore)
    if (segment.breakBefore !== "none") {
      parts.push(breakMarkdown.trim())
    }

    if (segment.displayTitle) {
      parts.push(`${"#".repeat(Math.min(Math.max(segment.level, 2), 6))} ${segment.displayTitle}`)
    }

    if (segment.kind === "document") {
      if (preset.includeSynopsis && segment.synopsis) {
        parts.push(`_${segment.synopsis}_`)
      }

      if (segment.includeText) {
        const body = markdownFromHtml(segmentText(segment), Math.min(Math.max(segment.level, 2), 6))
        if (body) {
          parts.push(body)
        }
      }
    }
  })

  return parts.join("\n\n").replace(/\n{4,}/g, "\n\n")
}

const renderText = (project: AscriviaProject, preset: CompilePreset, segments: CompileSegment[]): string => {
  const parts: string[] = [project.metadata.name.toUpperCase()]

  segments.forEach((segment) => {
    if (segment.breakBefore === "line" || segment.breakBefore === "page-break") {
      parts.push("--------------------")
    }

    if (segment.displayTitle) {
      parts.push(segment.displayTitle.toUpperCase())
    }

    if (segment.kind === "document") {
      if (preset.includeSynopsis && segment.synopsis) {
        parts.push(`[Synopsis] ${segment.synopsis}`)
      }

      if (segment.includeText) {
        const body = stripHtml(segmentText(segment))
        if (body) {
          parts.push(body)
        }
      }
    }
  })

  return parts.join("\n\n").replace(/\n{4,}/g, "\n\n")
}

export const getCompilePreset = (project: Pick<AscriviaProject, "settings">, presetId?: string | null): CompilePreset => {
  const fromProject = project.settings.compilePresets || []
  if (presetId) {
    const matched = fromProject.find((preset) => preset.id === presetId)
    if (matched) return matched
  }

  const defaultPreset =
    fromProject.find((preset) => preset.id === project.settings.defaultCompilePresetId) ??
    fromProject[0]

  if (defaultPreset) return defaultPreset

  return {
    id: "fallback-docx",
    name: "Fallback DOCX",
    outputFormat: "docx",
    includeFrontMatter: true,
    includeBackMatter: true,
    includeResearch: false,
    includeNotes: false,
    includeSynopsis: false,
    headingMode: "project-hierarchy",
    nodeSeparator: "line",
    sectionLayouts: getDefaultSectionLayouts(),
  }
}

// The sections a compile would print, without rendering any output format.
export const buildCompileSegments = (
  project: CompileSource,
  presetId?: string | null,
): { preset: CompilePreset; segments: CompileSegment[] } => {
  const preset = getCompilePreset(project, presetId)
  return { preset, segments: buildSegments(project, preset) }
}

// Page numbers come from the PDF layout, so they follow a PDF preset whenever the project has one.
export const resolvePdfPresetId = (settings: AscriviaProject["settings"], selectedId?: string | null): string | null => {
  const presets = settings.compilePresets || []
  const selected = presets.find((preset) => preset.id === selectedId)
  if (selected?.outputFormat === "pdf") return selected.id
  const pdfPreset = presets.find((preset) => preset.outputFormat === "pdf")
  if (pdfPreset) return pdfPreset.id
  return selected?.id ?? settings.defaultCompilePresetId ?? presets[0]?.id ?? null
}

export const buildCompileBundle = (
  project: AscriviaProject,
  presetId?: string | null,
  outputOverride?: CompileOutputFormat | null,
): CompileBundle => {
  const { preset, segments } = buildCompileSegments(project, presetId)
  const outputFormat = outputOverride ?? preset.outputFormat
  const html = renderHtml(project, preset, segments)
  const markdown = renderMarkdown(project, preset, segments)
  const text = renderText(project, preset, segments)

  return {
    title: project.metadata.name,
    fileNameBase: sanitizeFileName(project.metadata.name),
    outputFormat,
    preset,
    segments,
    html,
    markdown,
    text,
  }
}
