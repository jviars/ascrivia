"use client"

import {
  DndContext,
  closestCenter,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragOverlay,
} from "@dnd-kit/core"
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { Folder, FileText, ChevronRight, ChevronDown, Trash, Trash2, Edit, Search, Image as ImageIcon, Link2, BookOpen, Columns2, Pin, Layers, RotateCcw, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { StatusRibbon, statusLabel } from "@/components/lamplight"
import { BinderPresence, type BinderWriter } from "@/components/collab/presence"
import { useState, useEffect, useMemo, useRef } from "react"
import { daysLeftInTrash } from "@/lib/binder-trash"
import { BINDER_TRASH_DAYS, type BinderTrashEntry, type Collection, type FileNode, type TreeNode, type ResearchItemType } from "@/lib/project-types"
import {
  findNode,
  insertNode,
  removeNode,
  convertToFileNodes,
  convertFromFileNodes,
} from "@/lib/tree-utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { PickCollectionDialog } from "@/components/collection-dialogs"

/* ────────────────────────────────────────────────────────────── *
 * 1. Recursive sortable item
 * ────────────────────────────────────────────────────────────── */
function TreeItem({
  node,
  depth,
  isExpanded,
  expandedNodes,
  onToggle,
  onSelect,
  selectedNodeId,
  onRename,
  onDelete,
  onCreateFile,
  onCreateFolder,
  onCreateResearchItem,
  onImportResearchFiles,
  onOpenInSplit,
  onPinCopyholder,
  onRequestAddToCollection,
  documents,
  dragDisabled,
  presence,
}: {
  node: FileNode
  depth: number
  isExpanded: boolean
  expandedNodes: Record<string, boolean>
  onToggle: (id: string) => void
  onSelect: (id: string) => void
  selectedNodeId: string | null
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  onCreateFile: (parentId: string | null) => void
  onCreateFolder: (parentId: string | null) => void
  onCreateResearchItem: (parentId: string | null, itemType: ResearchItemType) => void
  onImportResearchFiles: (parentId: string | null) => void
  onOpenInSplit?: (id: string) => void
  onPinCopyholder?: (id: string) => void
  onRequestAddToCollection?: (documentId: string) => void
  documents?: Record<string, any>
  dragDisabled: boolean
  // Co-writers on each page, when writing together.
  presence?: Record<string, BinderWriter[]>
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging, isOver } = useSortable({
    id: node.id,
    disabled: dragDisabled,
  })

  const getSelectedClass = () => {
    if (selectedNodeId === node.id) return "bg-overlay/[0.09] text-foreground font-semibold"
    return "text-foreground/85"
  }

  const getHoverClass = () => {
    if (selectedNodeId === node.id) return "" // Don't apply hover to selected
    return "hover:bg-overlay/[0.05] hover:text-foreground"
  }

  const getDragOverClass = () => {
    if (isOver && node.type === "folder") return "bg-primary/10 border-2 border-dashed border-primary/60"
    return ""
  }

  const getDragIndicatorClass = () => {
    if (isDragging) {
      return "opacity-50 border-2 border-dashed"
    }
    return ""
  }

  const researchType: ResearchItemType | null = node.type === "file" ? documents?.[node.id]?.research?.type ?? null : null

  // Scenes wear a ribbon for their draft status; folders and research keep an icon.
  const document = node.type === "file" ? documents?.[node.id] : undefined
  const status: string | undefined = typeof document?.status === "string" ? document.status : undefined
  const nodeIcon = node.type === "folder"
    ? <Folder className="h-4 w-4 mr-2 shrink-0 text-muted-foreground" />
    : researchType === "image"
      ? <ImageIcon className="h-4 w-4 mr-2 shrink-0 text-muted-foreground" />
      : researchType === "link"
        ? <Link2 className="h-4 w-4 mr-2 shrink-0 text-muted-foreground" />
        : researchType
          ? <FileText className="h-4 w-4 mr-2 shrink-0 text-muted-foreground" />
          : <StatusRibbon status={status} className="mx-[3px] mr-2.5" title={statusLabel(status)} />
  const words: number | null = node.type === "file" && !researchType && typeof document?.wordCount === "number" ? document.wordCount : null

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease",
      }}
      className={isDragging ? "opacity-50" : ""}
    >
      <ContextMenu>
        <ContextMenuTrigger>
          <div
            {...attributes}
            {...listeners}
            className={cn(
              "flex min-h-9 items-center rounded-lg mx-2 my-px px-2 py-1.5 cursor-pointer text-[14px] transition-colors duration-150",
              getHoverClass(),
              getSelectedClass(),
              getDragOverClass(),
              getDragIndicatorClass(),
            )}
            style={{ paddingLeft: `${depth * 16 + 8}px` }}
            onClick={() => onSelect(node.id)}
          >
            {node.type === "folder" ? (
              <button
                className="mr-1 h-4 w-4 flex items-center justify-center"
                onClick={(e) => {
                  e.stopPropagation()
                  onToggle(node.id)
                }}
              >
                {isExpanded ? (
                  <ChevronDown className="h-3 w-3 transition-transform duration-300" />
                ) : (
                  <ChevronRight className="h-3 w-3 transition-transform duration-300" />
                )}
              </button>
            ) : (
              <span className="mr-1 w-4" />
            )}

            {nodeIcon}

            <span className="min-w-0 flex-1 truncate">{node.name}</span>
            <BinderPresence writers={presence?.[node.id]} />
            {researchType && (
              <span className="ml-2 rounded-full bg-overlay/[0.07] px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                {researchType}
              </span>
            )}
            {words !== null && words > 0 ? (
              <span className="ml-2 shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{words.toLocaleString()}</span>
            ) : null}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          {node.type === "folder" ? (
            <>
              <ContextMenuItem onClick={() => onCreateFolder(node.id)}>
                <Folder className="h-4 w-4 mr-2" />
                New Folder
              </ContextMenuItem>
              <ContextMenuItem onClick={() => onCreateFile(node.id)}>
                <FileText className="h-4 w-4 mr-2" />
                New File
              </ContextMenuItem>
              <ContextMenuItem onClick={() => onCreateResearchItem(node.id, "note")}>
                <FileText className="h-4 w-4 mr-2" />
                New Research Note
              </ContextMenuItem>
              <ContextMenuItem onClick={() => onCreateResearchItem(node.id, "link")}>
                <Link2 className="h-4 w-4 mr-2" />
                New Research Link
              </ContextMenuItem>
              <ContextMenuItem onClick={() => onImportResearchFiles(node.id)}>
                <ImageIcon className="h-4 w-4 mr-2" />
                Import Research File
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => onRename(node.id, node.name)}>
                <Edit className="h-4 w-4 mr-2" />
                Rename
              </ContextMenuItem>
              <ContextMenuItem className="text-destructive-text" onClick={() => onDelete(node.id)}>
                <Trash className="h-4 w-4 mr-2" />
                Move to Trash
              </ContextMenuItem>
            </>
          ) : (
            <>
              {onOpenInSplit ? (
                <ContextMenuItem onClick={() => onOpenInSplit(node.id)}>
                  <Columns2 className="h-4 w-4 mr-2" />
                  Open in Split
                </ContextMenuItem>
              ) : null}
              {onPinCopyholder ? (
                <ContextMenuItem onClick={() => onPinCopyholder(node.id)}>
                  <Pin className="h-4 w-4 mr-2" />
                  Pin Copyholder
                </ContextMenuItem>
              ) : null}
              {(onOpenInSplit || onPinCopyholder) ? <ContextMenuSeparator /> : null}
              {onRequestAddToCollection ? (
                <>
                  <ContextMenuItem onClick={() => onRequestAddToCollection(node.id)}>
                    <Layers className="h-4 w-4 mr-2" />
                    Add to Collection...
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                </>
              ) : null}
              <ContextMenuItem onClick={() => onRename(node.id, node.name)}>
                <Edit className="h-4 w-4 mr-2" />
                Rename
              </ContextMenuItem>
              <ContextMenuItem className="text-destructive-text" onClick={() => onDelete(node.id)}>
                <Trash className="h-4 w-4 mr-2" />
                Move to Trash
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      {node.type === "folder" && node.children?.length && isExpanded ? (
        <SortableContext id={node.id} items={node.children.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          {node.children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              isExpanded={(expandedNodes && expandedNodes[child.id]) || false}
              expandedNodes={expandedNodes}
              onToggle={onToggle}
              onSelect={onSelect}
              selectedNodeId={selectedNodeId}
              onRename={onRename}
              onDelete={onDelete}
              onCreateFile={onCreateFile}
              onCreateFolder={onCreateFolder}
              onCreateResearchItem={onCreateResearchItem}
              onImportResearchFiles={onImportResearchFiles}
              onOpenInSplit={onOpenInSplit}
              onPinCopyholder={onPinCopyholder}
              onRequestAddToCollection={onRequestAddToCollection}
              documents={documents}
              dragDisabled={dragDisabled}
              presence={presence}
            />
          ))}
        </SortableContext>
      ) : null}
    </div>
  )
}

/* ────────────────────────────────────────────────────────────── *
 * 2. Sidebar wrapper
 * ────────────────────────────────────────────────────────────── */
// Update the FileSidebar component to automatically expand folders in the default structure
function collectFolderIds(nodes: FileNode[], acc: string[] = []) {
  for (const n of nodes) {
    if (n.type === "folder") {
      acc.push(n.id)
      if (n.children?.length) collectFolderIds(n.children, acc)
    }
  }
  return acc
}

function matchesSearch(node: FileNode, query: string, documents?: Record<string, any>): boolean {
  if (node.name.toLowerCase().includes(query.toLowerCase())) return true
  if (node.type === "file" && documents && documents[node.id]) {
    const doc = documents[node.id]
    if (doc.content?.toLowerCase().includes(query.toLowerCase())) return true
    if (doc.synopsis?.toLowerCase().includes(query.toLowerCase())) return true
    if (doc.notes?.toLowerCase().includes(query.toLowerCase())) return true
    if (doc.keywords?.toLowerCase().includes(query.toLowerCase())) return true
    if (doc.research?.sourceName?.toLowerCase().includes(query.toLowerCase())) return true
    if (doc.research?.sourceUrl?.toLowerCase().includes(query.toLowerCase())) return true
    if (doc.research?.indexedText?.toLowerCase().includes(query.toLowerCase())) return true
  }
  return false
}

function filterTree(nodes: FileNode[], query: string, documents?: Record<string, any>): FileNode[] {
  if (!query) return nodes
  const result: FileNode[] = []
  for (const node of nodes) {
    const matches = matchesSearch(node, query, documents)
    let filteredChildren: FileNode[] = []
    if (node.children) {
      filteredChildren = filterTree(node.children, query, documents)
    }
    if (matches || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: filteredChildren,
      })
    }
  }
  return result
}

type NodeLocation = {
  parentId: string | null
  index: number
}

function findNodeLocation(nodes: FileNode[], id: string, parentId: string | null = null): NodeLocation | null {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]
    if (node.id === id) {
      return { parentId, index }
    }

    if (node.type === "folder" && node.children?.length) {
      const nested = findNodeLocation(node.children, id, node.id)
      if (nested) return nested
    }
  }

  return null
}

function getChildrenAtParent(nodes: FileNode[], parentId: string | null): FileNode[] {
  if (parentId === null) return nodes
  const [parentNode] = findNode(nodes, parentId)
  if (!parentNode || parentNode.type !== "folder") return []
  return parentNode.children || []
}

function insertNodeAtIndex(nodes: FileNode[], parentId: string | null, index: number, node: FileNode): FileNode[] {
  const nodeToInsert: FileNode = {
    ...node,
    parentId,
  }

  if (parentId === null) {
    const nextNodes = [...nodes]
    const safeIndex = Math.max(0, Math.min(index, nextNodes.length))
    nextNodes.splice(safeIndex, 0, nodeToInsert)
    return nextNodes
  }

  return nodes.map((entry) => {
    if (entry.id === parentId && entry.type === "folder") {
      const nextChildren = [...(entry.children || [])]
      const safeIndex = Math.max(0, Math.min(index, nextChildren.length))
      nextChildren.splice(safeIndex, 0, nodeToInsert)
      return {
        ...entry,
        children: nextChildren,
      }
    }

    if (entry.type === "folder" && entry.children?.length) {
      return {
        ...entry,
        children: insertNodeAtIndex(entry.children, parentId, index, nodeToInsert),
      }
    }

    return entry
  })
}

export default function FileSidebar({
  initialTree,
  onTreeChange,
  selectedNode,
  onNodeSelect,
  documents,
  onCreateResearchItem,
  onImportResearchFiles,
  onOpenInSplit,
  onPinCopyholder,
  collections,
  onAddToCollection,
  onCreateCollectionFromDocument,
  onSaveSearchAsCollection,
  presence,
  trash,
  onTrash,
  onRestoreFromTrash,
  onDeleteFromTrash,
  onEmptyTrash,
}: {
  initialTree: TreeNode[]
  onTreeChange: (t: TreeNode[]) => void
  selectedNode: string | null
  onNodeSelect: (nodeId: string) => void
  documents?: Record<string, any>
  onCreateResearchItem?: (parentId: string | null, itemType: ResearchItemType) => void
  onImportResearchFiles?: (parentId: string | null) => void
  onOpenInSplit?: (nodeId: string) => void
  onPinCopyholder?: (nodeId: string) => void
  collections?: Collection[]
  onAddToCollection?: (collectionId: string, documentId: string) => void
  onCreateCollectionFromDocument?: (documentId: string) => void
  onSaveSearchAsCollection?: (query: string) => void
  presence?: Record<string, BinderWriter[]>
  // The binder's Trash (lib/binder-trash.ts). With onTrash, deleting moves an item there instead of
  // removing it, and the Trash shows below the binder.
  trash?: BinderTrashEntry[]
  onTrash?: (id: string) => void
  onRestoreFromTrash?: (id: string) => void
  onDeleteFromTrash?: (id: string) => void
  onEmptyTrash?: () => void
}) {
  // Convert from our existing tree structure to FileNode structure
  const [tree, setTree] = useState<FileNode[]>(convertToFileNodes(initialTree))
  const [activeId, setActiveId] = useState<string | null>(null)
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({})
  const [moveNotification, setMoveNotification] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState("")
  const [collectionTargetId, setCollectionTargetId] = useState<string | null>(null)
  const pendingFolderExpandIdRef = useRef<string | null>(null)
  const pendingFolderExpandTimerRef = useRef<number | null>(null)

  // Dialogs state
  const [renameDialogOpen, setRenameDialogOpen] = useState(false)
  const [itemToRename, setItemToRename] = useState<{ id: string; currentName: string } | null>(null)
  const [newName, setNewName] = useState("")
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [itemToDelete, setItemToDelete] = useState<string | null>(null)

  const isSearchActive = searchQuery.trim().length > 0

  const collisionDetectionStrategy = useMemo<CollisionDetection>(() => {
    return (args) => {
      const pointerCollisions = pointerWithin(args)
      if (pointerCollisions.length > 0) {
        return pointerCollisions
      }
      return closestCenter(args)
    }
  }, [])

  const clearPendingFolderExpand = () => {
    if (pendingFolderExpandTimerRef.current !== null) {
      window.clearTimeout(pendingFolderExpandTimerRef.current)
      pendingFolderExpandTimerRef.current = null
    }
    pendingFolderExpandIdRef.current = null
  }

  // Update tree when initialTree changes
  useEffect(() => {
    // Ensure we have a valid array to work with, even if initialTree is undefined or empty
    const fileNodes =
      initialTree && Array.isArray(initialTree) && initialTree.length > 0
        ? convertToFileNodes(initialTree)
        : [
          {
            id: "root",
            name: "My Project",
            type: "folder" as const,
            parentId: null,
            children: [],
          },
        ]
    setTree(fileNodes)

    // Preserve expand/collapse choices across tree updates.
    const folderIds = collectFolderIds(fileNodes)
    setExpandedNodes((prev) => {
      const nextExpanded: Record<string, boolean> = {}
      for (const id of folderIds) {
        nextExpanded[id] = Object.keys(prev).length === 0 ? true : (prev[id] ?? true)
      }
      return nextExpanded
    })
  }, [initialTree])

  useEffect(() => {
    return () => {
      clearPendingFolderExpand()
    }
  }, [])

  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor))
  const activeSensors = isSearchActive ? [] : sensors

  function handleDragOver(ev: DragOverEvent) {
    if (isSearchActive) return

    const overId = ev.over?.id as string | undefined
    if (!overId) {
      clearPendingFolderExpand()
      return
    }

    const [overNode] = findNode(tree, overId)
    if (overNode?.type !== "folder" || expandedNodes[overNode.id]) {
      clearPendingFolderExpand()
      return
    }

    if (pendingFolderExpandIdRef.current === overNode.id) return

    clearPendingFolderExpand()
    pendingFolderExpandIdRef.current = overNode.id
    pendingFolderExpandTimerRef.current = window.setTimeout(() => {
      setExpandedNodes((prev) => {
        if (prev[overNode.id]) return prev
        return {
          ...prev,
          [overNode.id]: true,
        }
      })
      pendingFolderExpandIdRef.current = null
      pendingFolderExpandTimerRef.current = null
    }, 220)
  }

  function handleDragCancel() {
    setActiveId(null)
    clearPendingFolderExpand()
  }

  function handleDragStart(id: string) {
    if (isSearchActive) return
    setActiveId(id)
  }

  function handleDragEnd(ev: DragEndEvent) {
    clearPendingFolderExpand()
    const { active, over } = ev
    setActiveId(null)

    if (isSearchActive) return
    if (!over || active.id === over.id) return

    // 1. Pull active node out of tree
    const [draggedNode] = findNode(tree, active.id as string)
    if (!draggedNode) return

    // 2. Prevent infinite loops: A folder cannot be dropped into itself or any of its children
    const isDescendant = (potentialParentId: string, ancestorId: string): boolean => {
      if (potentialParentId === ancestorId) return true
      const [parentNode] = findNode(tree, potentialParentId)
      if (!parentNode || !parentNode.parentId) return false
      return isDescendant(parentNode.parentId, ancestorId)
    }

    const [overNode] = findNode(tree, over.id as string)
    if (!overNode) return

    const translatedRect = active.rect.current.translated
    const fallbackRect = active.rect.current.initial ?? over.rect
    const sourceRect = translatedRect ?? fallbackRect
    const draggedCenterY = sourceRect.top + sourceRect.height / 2
    const overTop = over.rect.top
    const overHeight = over.rect.height
    const overMiddleY = overTop + overHeight / 2
    const folderCenterTop = overTop + overHeight * 0.45
    const folderCenterBottom = overTop + overHeight * 0.55
    const canDropIntoFolderCenter = overNode.type === "folder" && Boolean(expandedNodes[overNode.id])
    const dropIntoFolderCenter =
      canDropIntoFolderCenter && draggedCenterY >= folderCenterTop && draggedCenterY <= folderCenterBottom

    const targetFolderId = dropIntoFolderCenter ? overNode.id : (overNode.parentId ?? null)

    if (draggedNode.type === "folder" && targetFolderId && isDescendant(targetFolderId, draggedNode.id)) {
      setMoveNotification("Cannot move a folder into itself")
      setTimeout(() => setMoveNotification(null), 2000)
      return
    }

    let newTree = removeNode(tree, active.id as string)
    let destinationParentId: string | null = targetFolderId
    let destinationIndex = 0

    if (dropIntoFolderCenter) {
      destinationIndex = getChildrenAtParent(newTree, targetFolderId).length
    } else {
      const overLocation = findNodeLocation(newTree, over.id as string)
      if (!overLocation) return
      destinationParentId = overLocation.parentId
      destinationIndex = overLocation.index + (draggedCenterY < overMiddleY ? 0 : 1)
    }

    const movedNode: FileNode = {
      ...draggedNode,
      parentId: destinationParentId,
    }
    newTree = insertNodeAtIndex(newTree, destinationParentId, destinationIndex, movedNode)

    setTree(newTree)

    // Convert back to our existing tree structure and notify parent
    const convertedTree = convertFromFileNodes(newTree)
    onTreeChange(convertedTree)

    // Expand the target folder if it's a folder
    if (overNode.type === "folder") {
      setExpandedNodes((prev) => ({
        ...prev,
        [overNode.id]: true,
      }))
    }

    // Show a notification that the move was successful
    setMoveNotification(`Moved ${draggedNode.name}`)
    setTimeout(() => {
      setMoveNotification(null)
    }, 2000)
  }

  // Toggle folder expanded state
  const toggleNode = (id: string) => {
    setExpandedNodes((prev) => ({
      ...prev,
      [id]: !prev[id],
    }))
  }

  // Handle rename dialog
  const handleRename = (id: string, currentName: string) => {
    setItemToRename({ id, currentName })
    setNewName(currentName)
    setRenameDialogOpen(true)
  }

  // Apply rename
  const applyRename = () => {
    if (!itemToRename || !newName.trim()) return

    const newTree = [...tree]
    const [node] = findNode(newTree, itemToRename.id)
    if (node) {
      node.name = newName.trim()
      setTree(newTree)

      // Convert back and notify parent
      const convertedTree = convertFromFileNodes(newTree)
      onTreeChange(convertedTree)
    }

    setRenameDialogOpen(false)
    setItemToRename(null)
  }

  // Deleting moves the item to the Trash when there is one; otherwise it asks first.
  const handleDelete = (id: string) => {
    if (onTrash) {
      onTrash(id)
      return
    }
    setItemToDelete(id)
    setDeleteDialogOpen(true)
  }
  const [trashOpen, setTrashOpen] = useState(false)
  // Something in the Trash to let go of for good (an id), or the whole Trash ("all"), waiting to be confirmed.
  const [forever, setForever] = useState<string | null>(null)

  // Apply delete
  const applyDelete = () => {
    if (!itemToDelete) return

    const newTree = removeNode(tree, itemToDelete)
    setTree(newTree)

    // Convert back and notify parent
    const convertedTree = convertFromFileNodes(newTree)
    onTreeChange(convertedTree)

    // If the deleted item was selected, select a default item
    if (selectedNode === itemToDelete) {
      // Find a valid node to select
      const findFirstAvailableNode = (nodes: FileNode[]): string | null => {
        if (nodes.length === 0) return null

        // Try to find a file node
        for (const node of nodes) {
          if (node.type === "file" && node.id !== itemToDelete) {
            return node.id
          }
        }

        // If no file found, try to find in children
        for (const node of nodes) {
          if (node.type === "folder" && node.children && node.children.length > 0) {
            const childResult = findFirstAvailableNode(node.children)
            if (childResult) return childResult
          }
        }

        // If still no node found, return the first node of any type
        for (const node of nodes) {
          if (node.id !== itemToDelete) {
            return node.id
          }
        }

        return null
      }

      const newSelectedNode = findFirstAvailableNode(newTree)
      if (newSelectedNode) {
        onNodeSelect(newSelectedNode)
      }
    }

    setDeleteDialogOpen(false)
    setItemToDelete(null)
  }

  const resolveCreateParentId = (preferredParentId: string | null): string | null => {
    const candidateFrom = (candidateId: string | null | undefined): string | null => {
      if (!candidateId) return null
      const [candidate] = findNode(tree, candidateId)
      if (!candidate) return null
      if (candidate.type === "folder") return candidate.id
      return candidate.parentId ?? null
    }

    return (
      candidateFrom(preferredParentId) ??
      candidateFrom(selectedNode) ??
      tree.find((node) => node.id === "root")?.id ??
      tree.find((node) => node.type === "folder")?.id ??
      null
    )
  }

  // Create a new folder
  const handleCreateFolder = (parentId: string | null) => {
    const resolvedParentId = resolveCreateParentId(parentId)
    const newFolderId = `folder-${Date.now()}`
    const newFolder: FileNode = {
      id: newFolderId,
      name: "New Folder",
      type: "folder",
      sectionType: "chapter",
      includeInCompile: true,
      metadataTemplateId: null,
      parentId: resolvedParentId,
      children: [],
    }

    const newTree = insertNode(tree, resolvedParentId, newFolder)
    setTree(newTree)

    // Convert back and notify parent
    const convertedTree = convertFromFileNodes(newTree)
    onTreeChange(convertedTree)

    // Expand the parent folder
    if (resolvedParentId) {
      setExpandedNodes((prev) => ({
        ...prev,
        [resolvedParentId]: true,
      }))
    }

    // Select the new folder
    onNodeSelect(newFolderId)

    // Open rename dialog for the new folder
    handleRename(newFolderId, "New Folder")
  }

  // Create a new file
  const handleCreateFile = (parentId: string | null) => {
    const resolvedParentId = resolveCreateParentId(parentId)
    const newFileId = `file-${Date.now()}`
    const newFile: FileNode = {
      id: newFileId,
      name: "New File",
      type: "file",
      sectionType: "scene",
      includeInCompile: true,
      metadataTemplateId: null,
      parentId: resolvedParentId,
    }

    const newTree = insertNode(tree, resolvedParentId, newFile)
    setTree(newTree)

    // Convert back and notify parent
    const convertedTree = convertFromFileNodes(newTree)
    onTreeChange(convertedTree)

    // Expand the parent folder
    if (resolvedParentId) {
      setExpandedNodes((prev) => ({
        ...prev,
        [resolvedParentId]: true,
      }))
    }

    // Select the new file
    onNodeSelect(newFileId)

    // Open rename dialog for the new file
    handleRename(newFileId, "New File")
  }

  const filteredTree = filterTree(tree || [], searchQuery, documents)

  const handleCreateResearchItem = (parentId: string | null, itemType: ResearchItemType) => {
    if (onCreateResearchItem) {
      onCreateResearchItem(parentId, itemType)
      return
    }
    handleCreateFile(parentId)
  }

  const handleImportResearchFiles = (parentId: string | null) => {
    if (!onImportResearchFiles) return
    onImportResearchFiles(parentId)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center justify-between px-4 pb-1 pt-2">
        {/* The collection tabs above already say Binder; the name stays for screen readers. */}
        <h2 className="sr-only">Binder</h2>
        <span className="text-xs text-muted-foreground">New</span>
        <div className="flex items-center space-x-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-lg text-muted-foreground"
            onClick={() => handleCreateFolder(null)}
            title="New folder"
            aria-label="New folder"
          >
            <Folder className="h-4 w-4 text-muted-foreground" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-lg text-muted-foreground"
            onClick={() => handleCreateFile(null)}
            title="New scene"
            aria-label="New scene"
          >
            <FileText className="h-4 w-4 text-muted-foreground" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg text-muted-foreground"
                title="Research options"
                aria-label="Research options"
              >
                <BookOpen className="h-4 w-4 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleCreateResearchItem(null, "note")}>
                <FileText className="h-4 w-4 mr-2" />
                New Research Note
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleCreateResearchItem(null, "link")}>
                <Link2 className="h-4 w-4 mr-2" />
                New Research Link
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleImportResearchFiles(null)}>
                <ImageIcon className="h-4 w-4 mr-2" />
                Import Research File
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="px-3 pb-3 pt-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground/70" />
          <Input
            placeholder="Filter the binder"
            aria-label="Filter the binder"
            className="h-10 rounded-xl border border-input bg-card pl-9 text-sm transition-all focus-visible:ring-1 focus-visible:ring-primary/40"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        {isSearchActive && (
          <div className="mt-2 space-y-2 px-1">
            <p className="text-[11px] text-muted-foreground">
              Reordering is disabled while search is active. Clear search to drag items.
            </p>
            {onSaveSearchAsCollection ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 w-full justify-start px-2 text-[11px] text-muted-foreground"
                data-save-search-collection="true"
                onClick={() => onSaveSearchAsCollection(searchQuery)}
              >
                <Layers className="mr-1.5 h-3.5 w-3.5" />
                Save search as collection
              </Button>
            ) : null}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-auto px-1 pb-2">
        <ContextMenu>
          <ContextMenuTrigger className="flex-1 h-full">
            <DndContext
              sensors={activeSensors}
              collisionDetection={collisionDetectionStrategy}
              onDragStart={(e) => handleDragStart(e.active.id as string)}
              onDragOver={handleDragOver}
              onDragCancel={handleDragCancel}
              onDragEnd={handleDragEnd}
            >
              <SortableContext id="ROOT" items={filteredTree.map((n) => n.id)} strategy={verticalListSortingStrategy}>
                {filteredTree.map((node) => (
                  <TreeItem
                    key={node.id}
                    node={node}
                    depth={0}
                    isExpanded={(expandedNodes && expandedNodes[node.id]) || false}
                    expandedNodes={expandedNodes}
                    onToggle={toggleNode}
                    onSelect={onNodeSelect}
                    selectedNodeId={selectedNode}
                    onRename={handleRename}
                    onDelete={handleDelete}
                    onCreateFile={handleCreateFile}
                    onCreateFolder={handleCreateFolder}
                    onCreateResearchItem={handleCreateResearchItem}
                    onImportResearchFiles={handleImportResearchFiles}
                    onOpenInSplit={onOpenInSplit}
                    onPinCopyholder={onPinCopyholder}
                    onRequestAddToCollection={
                      onAddToCollection || onCreateCollectionFromDocument ? setCollectionTargetId : undefined
                    }
                    documents={documents}
                    dragDisabled={isSearchActive}
                    presence={presence}
                  />
                ))}
              </SortableContext>

              {/* ghost while dragging */}
              <DragOverlay dropAnimation={null}>
                {activeId && (
                  <div className="rounded bg-muted px-2 py-1 border-2 border-dashed border-primary opacity-90 shadow-md">
                    <div className="flex items-center">
                      {findNode(tree, activeId)[0]?.type === "folder" ? (
                        <Folder className="h-4 w-4 mr-2 text-muted-foreground" />
                      ) : (
                        <FileText className="h-4 w-4 mr-2 text-muted-foreground" />
                      )}
                      <span>{findNode(tree, activeId)[0]?.name}</span>
                    </div>
                  </div>
                )}
              </DragOverlay>
            </DndContext>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={() => handleCreateFolder(null)}>
              <Folder className="h-4 w-4 mr-2" />
              New Folder
            </ContextMenuItem>
            <ContextMenuItem onClick={() => handleCreateFile(null)}>
              <FileText className="h-4 w-4 mr-2" />
              New File
            </ContextMenuItem>
            <ContextMenuItem onClick={() => handleCreateResearchItem(null, "note")}>
              <FileText className="h-4 w-4 mr-2" />
              New Research Note
            </ContextMenuItem>
            <ContextMenuItem onClick={() => handleCreateResearchItem(null, "link")}>
              <Link2 className="h-4 w-4 mr-2" />
              New Research Link
            </ContextMenuItem>
            <ContextMenuItem onClick={() => handleImportResearchFiles(null)}>
              <ImageIcon className="h-4 w-4 mr-2" />
              Import Research File
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </div>

      {trash && trash.length > 0 ? (
        <section aria-label="Trash" className="border-t border-border px-2 pb-2 pt-1.5">
          <button
            type="button"
            aria-expanded={trashOpen}
            onClick={() => setTrashOpen((open) => !open)}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-overlay/[0.05] hover:text-foreground"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span className="flex-1">Trash</span>
            <span className="tabular-nums">{trash.length}</span>
          </button>
          {trashOpen ? (
            <div className="mt-1 space-y-0.5">
              <p className="px-2 pb-1 text-[11px] leading-snug text-muted-foreground">
                Deleted items wait here for {BINDER_TRASH_DAYS} days, out of compile, sharing and word counts. Put one back to use it again.
              </p>
              <ul className="m-0 max-h-56 list-none overflow-y-auto p-0">
                {trash.map((entry) => (
                  <li key={entry.node.id} className="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] hover:bg-overlay/[0.05]">
                    {entry.node.type === "folder" ? (
                      <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{entry.node.label}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{daysLeftInTrash(entry, BINDER_TRASH_DAYS)}d</span>
                    {onRestoreFromTrash ? (
                      <button
                        type="button"
                        className="rounded p-1 text-muted-foreground hover:text-foreground"
                        aria-label={`Put back ${entry.node.label}`}
                        title="Put back"
                        onClick={() => onRestoreFromTrash(entry.node.id)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                    {onDeleteFromTrash ? (
                      <button
                        type="button"
                        className="rounded p-1 text-muted-foreground hover:text-destructive-text"
                        aria-label={`Delete ${entry.node.label} for good`}
                        title="Delete for good"
                        onClick={() => setForever(entry.node.id)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              {onEmptyTrash ? (
                <Button variant="ghost" size="sm" className="h-7 w-full justify-start px-2 text-[12px] text-muted-foreground" onClick={() => setForever("all")}>
                  Empty the Trash
                </Button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <Dialog open={forever !== null} onOpenChange={(open) => (!open ? setForever(null) : undefined)}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{forever === "all" ? "Empty the Trash?" : "Delete this for good?"}</DialogTitle>
          </DialogHeader>
          <p className="py-2 text-sm text-muted-foreground">
            {forever === "all"
              ? "Everything in the Trash, with its history, is gone for good. This can't be undone."
              : "It and its history are gone for good. This can't be undone."}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setForever(null)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (forever === "all") onEmptyTrash?.()
                else if (forever) onDeleteFromTrash?.(forever)
                setForever(null)
              }}
            >
              Delete for good
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {moveNotification && (
        <div className="fixed bottom-4 right-4 rounded-xl bg-foreground px-4 py-2 text-sm text-background shadow-lg notification">
          {moveNotification}
        </div>
      )}

      {/* Rename Dialog */}
      <Dialog open={renameDialogOpen} onOpenChange={setRenameDialogOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Rename Item</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="name" className="text-right">
                Name
              </Label>
              <Input
                id="name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="col-span-3"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    applyRename()
                  }
                }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" onClick={applyRename}>
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Confirm Delete</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p>Are you sure you want to delete this item? This action cannot be undone.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={applyDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PickCollectionDialog
        open={Boolean(collectionTargetId)}
        documentId={collectionTargetId || ""}
        documentTitle={collectionTargetId ? findNode(tree, collectionTargetId)[0]?.name || "Document" : "Document"}
        collections={collections ?? []}
        onOpenChange={(open) => {
          if (!open) setCollectionTargetId(null)
        }}
        onChoose={(collectionId) => {
          if (collectionTargetId) onAddToCollection?.(collectionId, collectionTargetId)
        }}
        onCreate={() => {
          if (collectionTargetId) onCreateCollectionFromDocument?.(collectionTargetId)
        }}
      />
    </div>
  )
}
