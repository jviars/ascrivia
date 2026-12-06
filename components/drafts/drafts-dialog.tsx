"use client"

// Drafts: freeze the whole manuscript as "Draft 2", and compare any draft with another or with
// the manuscript as it is now, page by page and side by side. A draft is a snapshot of every page,
// kept for as long as the draft is (lib/project-types.ts, FrozenDraft).

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowRight, Check, Loader2, Pencil, Snowflake, Trash2, X } from "lucide-react"
import { CompareColumns } from "@/components/drafts/compare-columns"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { getProjectStore } from "@/lib/cloud/client"
import { comparePages, type CompareResult } from "@/lib/draft-compare"
import type { DocumentSnapshot, FrozenDraft, PageSnapshot } from "@/lib/project-types"
import { cn } from "@/lib/utils"

export interface CurrentPage {
  id: string
  title: string
  html: string
  words: number
  hash: string
}

type Side = "now" | string

interface DraftsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  drafts: FrozenDraft[]
  // Snapshots taken here that haven't reached the account yet, a just-frozen draft's among them.
  pending: PageSnapshot[]
  // The manuscript's pages now, in binder order.
  getCurrentPages: () => CurrentPage[]
  onFreeze: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  // Puts a page back as a draft had it, keeping a safety snapshot of it as it is now.
  onRestorePage: (documentId: string, snapshot: DocumentSnapshot) => void
}

type PageStatus = "same" | "changed" | "added" | "removed"

interface PageRow {
  id: string
  title: string
  status: PageStatus
  delta: number
}

const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })

const STATUS_LABEL: Record<PageStatus, string> = { same: "Unchanged", changed: "Changed", added: "New", removed: "Taken out" }

export function DraftsDialog({ open, onOpenChange, projectId, drafts, pending, getCurrentPages, onFreeze, onRename, onDelete, onRestorePage }: DraftsDialogProps) {
  const newestFirst = useMemo(() => [...drafts].sort((left, right) => right.createdAt.localeCompare(left.createdAt)), [drafts])
  const [left, setLeft] = useState<string>("")
  const [right, setRight] = useState<Side>("now")
  const [selected, setSelected] = useState<string | null>(null)
  const [changedOnly, setChangedOnly] = useState(true)
  const [freezeName, setFreezeName] = useState("")
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [comparison, setComparison] = useState<{ key: string; result: CompareResult | null; error: string | null; leftSnapshot: DocumentSnapshot | null } | null>(null)
  const textCache = useRef(new Map<string, DocumentSnapshot | null>())

  // Read while open; closing keeps the last pages, so the dialog doesn't change as it fades out.
  const lastPages = useRef<CurrentPage[]>([])
  const current = useMemo(() => (open ? getCurrentPages() : lastPages.current), [open, getCurrentPages])
  lastPages.current = current

  // Opening compares the newest draft with now.
  useEffect(() => {
    if (!open) return
    setFreezeName(`Draft ${drafts.length + 1}`)
    setLeft((value) => (drafts.some((draft) => draft.id === value) ? value : (newestFirst[0]?.id ?? "")))
    setRight((value) => (value === "now" || drafts.some((draft) => draft.id === value) ? value : "now"))
  }, [open, drafts, newestFirst])

  const leftDraft = drafts.find((draft) => draft.id === left) ?? null
  const rightDraft = right === "now" ? null : (drafts.find((draft) => draft.id === right) ?? null)

  const rows: PageRow[] = useMemo(() => {
    if (!leftDraft) return []
    const rightPages = rightDraft
      ? rightDraft.order.map((id) => ({ id, title: rightDraft.titles[id] ?? "Untitled", words: rightDraft.pages[id].words, hash: rightDraft.pages[id].hash }))
      : current.map((page) => ({ id: page.id, title: page.title, words: page.words, hash: page.hash }))
    const rightIds = new Set(rightPages.map((page) => page.id))
    const list: PageRow[] = rightPages.map((page) => {
      const before = leftDraft.pages[page.id]
      if (!before) return { id: page.id, title: page.title, status: "added", delta: page.words }
      return { id: page.id, title: page.title, status: before.hash === page.hash ? "same" : "changed", delta: page.words - before.words }
    })
    // Pages the later version doesn't have, placed after the page that came before them.
    leftDraft.order.forEach((id, index) => {
      if (rightIds.has(id)) return
      const previous = leftDraft.order.slice(0, index).reverse().find((other) => list.some((row) => row.id === other))
      const at = previous ? list.findIndex((row) => row.id === previous) + 1 : 0
      list.splice(at, 0, { id, title: leftDraft.titles[id] ?? "Untitled", status: "removed", delta: -leftDraft.pages[id].words })
    })
    return list
  }, [leftDraft, rightDraft, current])

  const shownRows = changedOnly ? rows.filter((row) => row.status !== "same") : rows
  const counts = {
    changed: rows.filter((row) => row.status === "changed").length,
    added: rows.filter((row) => row.status === "added").length,
    removed: rows.filter((row) => row.status === "removed").length,
  }
  const leftWords = leftDraft?.wordCount ?? 0
  const rightWords = rightDraft ? rightDraft.wordCount : current.reduce((total, page) => total + page.words, 0)

  // Keep a page chosen: the first changed one when the versions change.
  useEffect(() => {
    if (!open) return
    if (selected && rows.some((row) => row.id === selected)) return
    setSelected((rows.find((row) => row.status !== "same") ?? rows[0])?.id ?? null)
  }, [open, rows, selected])

  const snapshotFor = async (draft: FrozenDraft, documentId: string): Promise<DocumentSnapshot | null> => {
    const page = draft.pages[documentId]
    if (!page) return null
    const key = `${documentId}\u0000${page.snapshotId}`
    const local = pending.find((entry) => entry.documentId === documentId && entry.snapshot.id === page.snapshotId)
    if (local) return local.snapshot
    if (textCache.current.has(key)) return textCache.current.get(key) ?? null
    const snapshot = await getProjectStore().getSnapshot(projectId, documentId, page.snapshotId)
    textCache.current.set(key, snapshot)
    return snapshot
  }

  // Reads the chosen page's two versions and lines them up.
  useEffect(() => {
    if (!open || !leftDraft || !selected) {
      setComparison(null)
      return
    }
    const key = `${leftDraft.id}\u0000${right}\u0000${selected}\u0000${right === "now" ? (current.find((page) => page.id === selected)?.hash ?? "") : ""}`
    let cancelled = false
    setComparison((previous) => (previous?.key === key ? previous : { key, result: null, error: null, leftSnapshot: null }))
    void (async () => {
      try {
        const before = await snapshotFor(leftDraft, selected)
        const afterHtml = rightDraft ? ((await snapshotFor(rightDraft, selected))?.content ?? "") : (current.find((page) => page.id === selected)?.html ?? "")
        if (cancelled) return
        if (leftDraft.pages[selected] && !before) {
          setComparison({ key, result: null, error: "This draft's copy of the page couldn't be read. It may not have reached your account yet; try again after the next save.", leftSnapshot: null })
          return
        }
        setComparison({ key, result: comparePages(before?.content ?? "", afterHtml), error: null, leftSnapshot: before })
      } catch (error) {
        if (!cancelled) setComparison({ key, result: null, error: error instanceof Error ? error.message : "Couldn't read that page.", leftSnapshot: null })
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, leftDraft, rightDraft, right, selected, current])

  const selectedRow = rows.find((row) => row.id === selected) ?? null
  const rightLabel = rightDraft ? rightDraft.name : "Now"
  const canRestore = Boolean(right === "now" && selectedRow && selectedRow.status === "changed" && comparison?.leftSnapshot)

  const draftOption = (draft: FrozenDraft) => (
    <SelectItem key={draft.id} value={draft.id}>
      {draft.name} <span className="text-muted-foreground">· {formatDate(draft.createdAt)}</span>
    </SelectItem>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(94dvh,900px)] w-[calc(100%-1rem)] max-w-[1240px] flex-col gap-0 overflow-y-auto p-0 md:overflow-hidden">
        <DialogHeader className="flex flex-col gap-3 border-b border-border px-5 pb-4 pt-5 text-left sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <DialogTitle className="font-serif text-[1.55rem] font-medium">Drafts</DialogTitle>
            <DialogDescription>Freeze the whole manuscript as it stands, then see what changed since, page by page.</DialogDescription>
          </div>
          <form
            className="flex items-center gap-2 pr-8"
            onSubmit={(event) => {
              event.preventDefault()
              const name = freezeName.trim() || `Draft ${drafts.length + 1}`
              onFreeze(name)
              setFreezeName(`Draft ${drafts.length + 2}`)
            }}
          >
            <Input value={freezeName} onChange={(event) => setFreezeName(event.target.value)} aria-label="Draft name" className="h-10 w-[150px]" maxLength={80} />
            <Button type="submit" variant="bookcloth">
              <Snowflake />
              Freeze
            </Button>
          </form>
        </DialogHeader>

        {drafts.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <Snowflake className="h-8 w-8 text-muted-foreground" strokeWidth={1.5} />
            <p className="max-w-md text-[15px]">No drafts yet. Freeze the manuscript when you finish a draft, or before a big revision, and you can always see what changed since, and bring any page back.</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
              <Select value={left} onValueChange={setLeft}>
                <SelectTrigger className="h-9 w-[220px]" aria-label="Earlier version">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>{newestFirst.map(draftOption)}</SelectContent>
              </Select>
              <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <Select value={right} onValueChange={setRight}>
                <SelectTrigger className="h-9 w-[220px]" aria-label="Later version">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="now">Now</SelectItem>
                  {newestFirst.filter((draft) => draft.id !== left).map(draftOption)}
                </SelectContent>
              </Select>
              <p className="text-[13px] text-muted-foreground sm:ml-2">
                {leftWords.toLocaleString()} → {rightWords.toLocaleString()} words ({rightWords - leftWords >= 0 ? "+" : "−"}
                {Math.abs(rightWords - leftWords).toLocaleString()}) · {counts.changed} changed · {counts.added} new · {counts.removed} taken out
              </p>
            </div>

            <div className="grid grid-cols-1 md:min-h-0 md:flex-1 md:grid-cols-[280px_1fr]">
              <aside className="flex min-h-0 flex-col border-b border-border md:border-b-0 md:border-r">
                <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <label htmlFor="drafts-changed-only" className="text-[12.5px] text-muted-foreground">
                    Changed pages only
                  </label>
                  <Switch id="drafts-changed-only" checked={changedOnly} onCheckedChange={setChangedOnly} />
                </div>
                <ul className="m-0 max-h-[30dvh] list-none overflow-y-auto px-2 pb-2 md:max-h-none md:flex-1">
                  {shownRows.length === 0 ? <li className="px-3 py-6 text-center text-[13px] text-muted-foreground">Nothing changed between these two.</li> : null}
                  {shownRows.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setSelected(row.id)}
                        aria-current={row.id === selected}
                        className={cn("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors", row.id === selected ? "bg-secondary" : "hover:bg-secondary/50")}
                      >
                        <span
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            row.status === "changed" && "bg-primary",
                            row.status === "added" && "bg-success",
                            row.status === "removed" && "bg-destructive",
                            row.status === "same" && "bg-muted-foreground/30",
                          )}
                          aria-label={STATUS_LABEL[row.status]}
                        />
                        <span className={cn("min-w-0 flex-1 truncate text-[13.5px]", row.status === "removed" && "line-through decoration-muted-foreground/60")}>{row.title}</span>
                        {row.delta !== 0 ? (
                          <span className={cn("shrink-0 text-[11.5px] tabular-nums", row.delta > 0 ? "text-success-text" : "text-destructive-text")}>
                            {row.delta > 0 ? "+" : "−"}
                            {Math.abs(row.delta).toLocaleString()}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
                <details className="border-t border-border px-4 py-2.5 text-[13px]">
                  <summary className="cursor-pointer select-none font-semibold">Your drafts ({drafts.length})</summary>
                  <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                    {newestFirst.map((draft) => (
                      <li key={draft.id} className="flex items-center gap-1.5">
                        {renaming?.id === draft.id ? (
                          <form
                            className="flex flex-1 items-center gap-1"
                            onSubmit={(event) => {
                              event.preventDefault()
                              if (renaming.name.trim()) onRename(draft.id, renaming.name.trim())
                              setRenaming(null)
                            }}
                          >
                            <Input autoFocus value={renaming.name} onChange={(event) => setRenaming({ id: draft.id, name: event.target.value })} className="h-8 text-[13px]" maxLength={80} aria-label="New name" />
                            <Button type="submit" variant="ghost" size="icon" className="h-8 w-8" aria-label="Save name">
                              <Check />
                            </Button>
                          </form>
                        ) : confirmDelete === draft.id ? (
                          <>
                            <span className="flex-1 text-[12.5px]">Delete {draft.name}? Its pages go back to ordinary history.</span>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-destructive"
                              aria-label={`Delete ${draft.name}`}
                              onClick={() => {
                                onDelete(draft.id)
                                setConfirmDelete(null)
                              }}
                            >
                              <Check />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Keep it" onClick={() => setConfirmDelete(null)}>
                              <X />
                            </Button>
                          </>
                        ) : (
                          <>
                            <span className="min-w-0 flex-1 truncate">
                              {draft.name} <span className="text-muted-foreground">· {formatDate(draft.createdAt)} · {draft.wordCount.toLocaleString()} words</span>
                            </span>
                            <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Rename ${draft.name}`} onClick={() => setRenaming({ id: draft.id, name: draft.name })}>
                              <Pencil className="!size-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Delete ${draft.name}`} onClick={() => setConfirmDelete(draft.id)}>
                              <Trash2 className="!size-3.5" />
                            </Button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </aside>

              <section className="flex flex-col bg-card md:min-h-0" aria-label="The page, compared">
                {selectedRow ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2.5">
                    <p className="min-w-0 truncate text-[14px] font-semibold">
                      {selectedRow.title}{" "}
                      <span className="font-normal text-muted-foreground">
                        · {STATUS_LABEL[selectedRow.status]}
                        {comparison?.result && selectedRow.status === "changed" ? ` · +${comparison.result.wordsAdded} / −${comparison.result.wordsRemoved} words` : ""}
                      </span>
                    </p>
                    {canRestore && comparison?.leftSnapshot ? (
                      <Button variant="outline" size="sm" onClick={() => comparison.leftSnapshot && onRestorePage(selectedRow.id, comparison.leftSnapshot)}>
                        Bring back {leftDraft?.name}&rsquo;s page
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                <div className="px-5 py-4 md:min-h-0 md:flex-1 md:overflow-y-auto">
                  {!selectedRow ? (
                    <p className="py-10 text-center text-sm text-muted-foreground">Choose a page.</p>
                  ) : comparison?.error ? (
                    <p className="rounded-lg bg-destructive/10 px-3 py-2 text-[13px] text-destructive-text">{comparison.error}</p>
                  ) : !comparison?.result ? (
                    <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Reading both versions…
                    </p>
                  ) : (
                    <CompareColumns result={comparison.result} leftLabel={leftDraft?.name ?? ""} rightLabel={rightLabel} />
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
