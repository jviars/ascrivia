import type { CompilePreset, CompileSeparator, SectionLayout, SectionType } from "./project-types"
import { getDefaultSectionLayout } from "./project-types"

export const TITLE_TOKEN_TITLE = "<$title>"
export const TITLE_TOKEN_NUMBER = "<$n>"

export const layoutForSection = (layouts: SectionLayout[] | undefined, sectionType: SectionType): SectionLayout => {
  return layouts?.find((layout) => layout.sectionType === sectionType) ?? getDefaultSectionLayout(sectionType)
}

export const formatLayoutTitle = (title: string, layout: SectionLayout, number: number): string => {
  if (!layout.includeTitle) return ""

  const format = layout.titleFormat.trim() || TITLE_TOKEN_TITLE
  const formatted = format
    .replace(/<\s*\$n\s*>/gi, String(number))
    .replace(/<\s*\$title\s*>/gi, title)
    .trim()

  const withTitle = formatted || title
  if (layout.titleUppercase) return withTitle.toUpperCase()
  return withTitle
}

export const resolveBreakBefore = (
  layout: SectionLayout,
  preset: CompilePreset,
  isFirst: boolean,
): CompileSeparator => {
  const requested: CompileSeparator = layout.breakBefore === "inherit" ? preset.nodeSeparator : layout.breakBefore
  if (isFirst && requested === "line") return "none"
  return requested
}

export const shouldSkipLayoutSegment = (layout: SectionLayout, hasSynopsis: boolean, includeSynopsis: boolean): boolean => {
  if (layout.includeTitle || layout.includeText) return false
  if (includeSynopsis && hasSynopsis) return false
  return true
}
