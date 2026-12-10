"use client"

import { useEffect, useRef, useState } from "react"
import { buildCompileSegments, resolvePdfPresetId } from "@/lib/compile-pipeline"
import { layoutPdf, loadPdfLayoutFonts, type PdfDocumentPages, type PdfLine, type PdfPageStart } from "@/lib/pdf-layout"
import type { DocumentData, ProjectSettings, TreeNode } from "@/lib/project-types"

export interface ManuscriptPagination {
  presetId: string
  presetName: string
  pageCount: number
  documents: Record<string, PdfDocumentPages>
}

interface ManuscriptPaginationInput {
  enabled: boolean
  projectKey: string | null
  projectName: string
  treeData: TreeNode[]
  documents: Record<string, DocumentData>
  settings: ProjectSettings
  selectedPresetId: string | null
}

// Typing settles for a moment before the pages are counted again.
const LAYOUT_DELAY_MS = 300

const samePageStarts = (left: PdfPageStart[], right: PdfPageStart[]) =>
  left.length === right.length &&
  left.every((start, index) => {
    const other = right[index]
    return start.page === other.page && start.block === other.block && start.offset === other.offset
  })

const sameLines = (left: PdfLine[], right: PdfLine[]) =>
  left.length === right.length &&
  left.every((line, index) => {
    const other = right[index]
    return line.text === other.text && line.x === other.x && line.y === other.y && line.size === other.size && line.weight === other.weight
  })

// Documents whose pages did not move keep the same object, so their editors skip the update.
const reuseUnchanged = (
  previous: Record<string, PdfDocumentPages> | undefined,
  next: Record<string, PdfDocumentPages>,
): Record<string, PdfDocumentPages> => {
  if (!previous) return next
  const merged: Record<string, PdfDocumentPages> = {}
  for (const [id, entry] of Object.entries(next)) {
    const old = previous[id]
    const unchanged =
      old &&
      old.blocks === entry.blocks &&
      old.textIncluded === entry.textIncluded &&
      old.firstPage === entry.firstPage &&
      old.lastPage === entry.lastPage &&
      old.startPage === entry.startPage &&
      old.startOffset === entry.startOffset &&
      old.endOffset === entry.endOffset &&
      old.opensWithTitle === entry.opensWithTitle &&
      old.titleAlign === entry.titleAlign &&
      samePageStarts(old.pageStarts, entry.pageStarts) &&
      sameLines(old.leadIn, entry.leadIn) &&
      sameLines(old.leadOut, entry.leadOut)
    merged[id] = unchanged ? old : entry
  }
  return merged
}

// Lays the manuscript out the way PDF export would and reports where every document's pages fall.
export function useManuscriptPagination({
  enabled,
  projectKey,
  projectName,
  treeData,
  documents,
  settings,
  selectedPresetId,
}: ManuscriptPaginationInput) {
  const [pagination, setPagination] = useState<ManuscriptPagination | null>(null)
  const [failed, setFailed] = useState(false)
  const runRef = useRef(0)
  const projectKeyRef = useRef(projectKey)

  useEffect(() => {
    if (projectKeyRef.current === projectKey) return
    projectKeyRef.current = projectKey
    setPagination(null)
  }, [projectKey])

  useEffect(() => {
    if (!enabled) return
    const run = ++runRef.current
    const timer = window.setTimeout(() => {
      loadPdfLayoutFonts()
        .then((fonts) => {
          if (run !== runRef.current) return
          const presetId = resolvePdfPresetId(settings, selectedPresetId)
          const { preset, segments } = buildCompileSegments({ treeStructure: treeData, documents, settings }, presetId)
          const layout = layoutPdf({ title: projectName, includeSynopsis: preset.includeSynopsis, segments }, fonts)
          setPagination((previous) => ({
            presetId: preset.id,
            presetName: preset.name,
            pageCount: layout.pageCount,
            documents: reuseUnchanged(previous?.documents, layout.documents),
          }))
          setFailed(false)
        })
        .catch((error) => {
          if (run !== runRef.current) return
          console.error("Could not count PDF pages:", error)
          setFailed(true)
        })
    }, LAYOUT_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [enabled, projectName, treeData, documents, settings, selectedPresetId])

  return { pagination, failed }
}
