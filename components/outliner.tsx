"use client"

import { useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import { ChevronLeft, ChevronRight, Folder, GripVertical, Plus } from "lucide-react"
import { StatusRibbon, statusLabel } from "@/components/lamplight"
import { Textarea } from "@/components/ui/textarea"
import type { DocumentData, TreeNode } from "@/lib/project-types"
import { getCorkboardContext } from "@/lib/binder-utils"
import { cn } from "@/lib/utils"

interface OutlinerProps {
  treeData: TreeNode[]
  documents: Record<string, DocumentData>
  selectedNode: string | null
  onNodeSelect: (id: string) => void
  onDocumentUpdate?: (id: string, data: Partial<DocumentData>) => void
  onReorder?: (parentId: string, activeId: string, overId: string) => void
  onOpenDocument?: (id: string) => void
  onCreateCard?: (parentId: string) => void
  allowReorder?: boolean
  emptyMessage?: string
  footerHint?: string
}

function findCardIdAtPoint(x: number, y: number): string | null {
  if (typeof document === "undefined") return null
  for (const node of document.elementsFromPoint(x, y)) {
    if (!(node instanceof Element)) continue
    const card = node.closest("[data-corkboard-id]")
    if (card instanceof HTMLElement && card.dataset.corkboardId) {
      return card.dataset.corkboardId
    }
  }
  return null
}

function CorkboardCard({
  node,
  document,
  selected,
  isDropTarget,
  isDragging,
  canMoveLeft,
  canMoveRight,
  onSelect,
  onOpen,
  onSynopsisChange,
  onDragStartCard,
  onDragOverCard,
  onDropCard,
  onDragEndCard,
  onMove,
  allowReorder,
}: {
  node: TreeNode
  document?: DocumentData
  selected: boolean
  isDropTarget: boolean
  isDragging: boolean
  canMoveLeft: boolean
  canMoveRight: boolean
  onSelect: () => void
  onOpen: () => void
  onSynopsisChange?: (value: string) => void
  onDragStartCard: (event: DragEvent<HTMLElement>, id: string) => void
  onDragOverCard: (event: DragEvent<HTMLElement>, id: string) => void
  onDropCard: (event: DragEvent<HTMLElement>, id: string) => void
  onDragEndCard: () => void
  onMove: (direction: "left" | "right") => void
  allowReorder: boolean
}) {
  const isFolder = node.type === "folder"
  const status = document?.status || "to-do"
  const wordCount = document?.wordCount || 0
  const childCount = node.children?.length ?? 0

  return (
    <div
      className={cn(
        "relative flex flex-col rounded-md bg-paper px-4 pb-3 pt-3.5 text-paper-foreground transition-[box-shadow,transform,opacity] duration-200 ease-out",
        "shadow-[0_1px_0_rgb(60_40_20/0.06),0_4px_12px_-8px_rgb(60_40_20/0.3)]",
        selected ? "ring-2 ring-primary" : "hover:-translate-y-0.5 hover:shadow-[0_1px_0_rgb(60_40_20/0.06),0_10px_22px_-12px_rgb(60_40_20/0.35)]",
        isDropTarget && "ring-2 ring-primary",
        isDragging && "opacity-40",
      )}
      data-corkboard-id={node.id}
      data-corkboard-card={node.label}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onDragOver={(event) => onDragOverCard(event, node.id)}
      onDrop={(event) => onDropCard(event, node.id)}
      onDragOverCapture={(event) => onDragOverCard(event, node.id)}
      onDropCapture={(event) => onDropCard(event, node.id)}
    >
      {isFolder ? null : (
        <StatusRibbon status={status} title={statusLabel(status)} className="absolute -top-px right-3.5 h-5 w-3.5" />
      )}
      <div className="mb-2.5 flex items-start justify-between gap-2 border-b border-primary/25 pb-2 pr-6">
        <div
          draggable={allowReorder}
          data-corkboard-handle={node.label}
          aria-label={allowReorder ? `Drag ${node.label}` : undefined}
          className={cn("flex min-w-0 flex-1 items-start gap-2", allowReorder && "cursor-grab active:cursor-grabbing")}
          onDragStart={allowReorder ? (event) => onDragStartCard(event, node.id) : undefined}
          onDragEnd={allowReorder ? onDragEndCard : undefined}
        >
          {allowReorder ? <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[14.5px] font-semibold">{node.label}</h3>
            {isFolder ? (
              <p className="mt-0.5 text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                {childCount} {childCount === 1 ? "item" : "items"}
              </p>
            ) : null}
          </div>
        </div>
        <div
          className="flex shrink-0 items-center gap-1"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {allowReorder ? (
            <>
              <button
                type="button"
                aria-label={`Move ${node.label} left`}
                className="rounded p-0.5 text-muted-foreground hover:bg-overlay/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-overlay/10"
                disabled={!canMoveLeft}
                onClick={() => onMove("left")}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={`Move ${node.label} right`}
                className="rounded p-0.5 text-muted-foreground hover:bg-overlay/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-overlay/10"
                disabled={!canMoveRight}
                onClick={() => onMove("right")}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          ) : null}
          {isFolder ? <Folder className="h-4 w-4 text-muted-foreground" /> : null}
        </div>
      </div>

      {isFolder ? (
        <p className="mb-3 min-h-[110px] font-serif text-[14.5px] italic text-muted-foreground">
          Double-click to open this folder on the corkboard. Drag the title bar to reorder the binder.
        </p>
      ) : (
        <Textarea
          placeholder="What happens here?"
          aria-label={`Synopsis of ${node.label}`}
          className="mb-3 min-h-[110px] w-full resize-none rounded-none border-transparent bg-transparent p-0 font-serif text-[15px] leading-relaxed shadow-none placeholder:italic focus-visible:ring-0 focus-visible:ring-offset-0"
          value={document?.synopsis || ""}
          onChange={(event) => onSynopsisChange?.(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onDragOver={(event) => onDragOverCard(event, node.id)}
          onDrop={(event) => onDropCard(event, node.id)}
        />
      )}

      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate rounded-full bg-overlay/[0.06] px-2 py-0.5 font-medium">
          {document?.label && document.label !== "none" ? document.label : isFolder ? "Folder" : statusLabel(status)}
        </span>
        <span className="tabular-nums">{isFolder ? `${childCount} ${childCount === 1 ? "card" : "cards"}` : `${wordCount} ${wordCount === 1 ? "word" : "words"}`}</span>
      </div>
    </div>
  )
}

export function Outliner({
  treeData,
  documents,
  selectedNode,
  onNodeSelect,
  onDocumentUpdate,
  onReorder,
  onOpenDocument,
  onCreateCard,
  allowReorder = true,
  emptyMessage = "Add documents to this folder, then drag the cards to reorder the binder.",
  footerHint = "Drag a card title bar, or use the arrows, to change binder order. Double-click a document to write, or a folder to zoom in.",
}: OutlinerProps) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const ignoreClickRef = useRef(false)
  const activeIdRef = useRef<string | null>(null)
  const overIdRef = useRef<string | null>(null)
  const droppedRef = useRef(false)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)
  const reorderRef = useRef(onReorder)
  const parentIdRef = useRef<string | null>(null)
  const context = useMemo(() => getCorkboardContext(treeData, selectedNode), [treeData, selectedNode])
  const cards = context?.cards ?? []
  reorderRef.current = onReorder
  parentIdRef.current = context?.parentId ?? null
  activeIdRef.current = activeId
  overIdRef.current = overId

  const finishDrag = () => {
    setActiveId(null)
    setOverId(null)
    lastPointRef.current = null
    window.setTimeout(() => {
      ignoreClickRef.current = false
    }, 80)
  }

  const commitReorder = (over: string | null) => {
    const dragged = activeIdRef.current
    const parentId = parentIdRef.current
    if (dragged && over && parentId && dragged !== over) {
      reorderRef.current?.(parentId, dragged, over)
    }
    droppedRef.current = true
    finishDrag()
  }

  useEffect(() => {
    if (!activeId) return

    const track = (event: globalThis.DragEvent) => {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
      lastPointRef.current = { x: event.clientX, y: event.clientY }
      const hovered = findCardIdAtPoint(event.clientX, event.clientY)
      if (hovered && hovered !== overIdRef.current) setOverId(hovered)
    }

    const onDrop = (event: globalThis.DragEvent) => {
      event.preventDefault()
      commitReorder(findCardIdAtPoint(event.clientX, event.clientY) || overIdRef.current)
    }

    window.addEventListener("dragover", track, true)
    document.addEventListener("dragover", track, true)
    window.addEventListener("drop", onDrop, true)
    document.addEventListener("drop", onDrop, true)
    return () => {
      window.removeEventListener("dragover", track, true)
      document.removeEventListener("dragover", track, true)
      window.removeEventListener("drop", onDrop, true)
      document.removeEventListener("drop", onDrop, true)
    }
  }, [activeId])

  const handleDragStart = (event: DragEvent<HTMLElement>, id: string) => {
    ignoreClickRef.current = true
    droppedRef.current = false
    lastPointRef.current = { x: event.clientX, y: event.clientY }
    setActiveId(id)
    setOverId(id)
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("text/plain", id)
    event.dataTransfer.setData("application/x-ink-corkboard-id", id)
  }

  const handleDragOver = (event: DragEvent<HTMLElement>, id: string) => {
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = "move"
    lastPointRef.current = { x: event.clientX, y: event.clientY }
    if (overId !== id) setOverId(id)
  }

  const handleDrop = (event: DragEvent<HTMLElement>, id: string) => {
    event.preventDefault()
    event.stopPropagation()
    commitReorder(id)
  }

  const handleDragEnd = () => {
    if (!droppedRef.current) {
      const point = lastPointRef.current
      const over = (point ? findCardIdAtPoint(point.x, point.y) : null) || overIdRef.current
      commitReorder(over)
      return
    }
    droppedRef.current = false
    finishDrag()
  }

  const moveCard = (id: string, direction: "left" | "right") => {
    if (!context) return
    const index = cards.findIndex((card) => card.id === id)
    const target = cards[direction === "left" ? index - 1 : index + 1]
    if (!target) return
    onReorder?.(context.parentId, id, target.id)
  }

  const selectCard = (id: string) => {
    if (ignoreClickRef.current) return
    onNodeSelect(id)
  }

  if (!context) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center bg-transparent p-8 text-center text-muted-foreground">
        <h3 className="mb-2 text-lg font-medium">No corkboard yet</h3>
        <p>Create a folder or document in the sidebar to start arranging index cards.</p>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-transparent">
      <div className="z-10 flex items-center justify-between gap-3 bg-transparent px-6 pb-2 pt-3">
        <div className="min-w-0">
          <h2 className="font-serif text-xl font-medium">Index cards</h2>
          <div className="mt-1 flex flex-wrap items-center gap-1 text-sm">
            {context.ancestors.map((ancestor) => (
              <button
                key={ancestor.id}
                type="button"
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                onClick={() => onNodeSelect(ancestor.id)}
              >
                <span className="truncate">{ancestor.label}</span>
                <ChevronRight className="h-3 w-3" />
              </button>
            ))}
            <span className="truncate font-medium">{context.parentLabel}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onCreateCard ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-full border border-overlay/10 px-2.5 py-1 text-xs text-muted-foreground hover:bg-overlay/5 hover:text-foreground"
              onClick={() => onCreateCard(context.parentId)}
            >
              <Plus className="h-3.5 w-3.5" />
              New card
            </button>
          ) : null}
          <span className="text-xs text-muted-foreground">{cards.length} Cards</span>
        </div>
      </div>

      {cards.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-muted-foreground">
          <div>
            <h3 className="mb-2 text-lg font-medium">Empty board</h3>
            <p>{emptyMessage}</p>
            {onCreateCard ? (
              <button
                type="button"
                className="mt-4 inline-flex items-center gap-1 rounded-full border border-overlay/10 px-3 py-1.5 text-sm hover:bg-overlay/5"
                onClick={() => onCreateCard(context.parentId)}
              >
                <Plus className="mr-1 h-4 w-4" />
                New card
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="px-6 pb-10 pt-4">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16.5rem),1fr))] items-start gap-6 auto-rows-max">
              {cards.map((node, index) => (
                <CorkboardCard
                  key={node.id}
                  node={node}
                  document={documents[node.id]}
                  selected={selectedNode === node.id || activeId === node.id}
                  isDropTarget={overId === node.id && activeId !== node.id}
                  isDragging={activeId === node.id}
                  canMoveLeft={index > 0}
                  canMoveRight={index < cards.length - 1}
                  onSelect={() => selectCard(node.id)}
                  onOpen={() => {
                    if (ignoreClickRef.current) return
                    onNodeSelect(node.id)
                    if (node.type === "document") onOpenDocument?.(node.id)
                  }}
                  onSynopsisChange={
                    node.type === "document" ? (value) => onDocumentUpdate?.(node.id, { synopsis: value }) : undefined
                  }
                  onDragStartCard={handleDragStart}
                  onDragOverCard={handleDragOver}
                  onDropCard={handleDrop}
                  onDragEndCard={handleDragEnd}
                  onMove={(direction) => moveCard(node.id, direction)}
                  allowReorder={allowReorder}
                />
              ))}
            </div>
            <p className="mt-6 text-center text-xs text-muted-foreground">
              {footerHint}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
