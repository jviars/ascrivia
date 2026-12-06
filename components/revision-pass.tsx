"use client"

// The revision pass on the page: marks what lib/revision-pass.ts finds, under the words
// themselves, and a panel to choose which kinds to show. It reads the page on this device a moment
// after the writer stops typing, and marks nothing until it's asked to.

import { useEffect, useState } from "react"
import { Extension, type Editor } from "@tiptap/core"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { ScanText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { readLocalStorage } from "@/lib/brand"
import { analyzeRevision, REVISION_CATEGORIES, REVISION_LABELS, type RevisionCategory, type RevisionReport } from "@/lib/revision-pass"
import { cn } from "@/lib/utils"

export const revisionPassKey = new PluginKey<DecorationSet>("revisionPass")

interface RevisionStorage {
  // Reading the page at all: while the panel is open or any marks are shown.
  active: boolean
  shown: Set<RevisionCategory>
  // Names from the story bible, which repeat because they should.
  ignore: string[]
  onReport: ((report: RevisionReport | null) => void) | null
}

const LEAF = "\ufffc"

const readPage = (doc: ProseMirrorNode) => {
  const blocks: string[] = []
  const starts: number[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    // One character per position keeps offsets in step with the document. Words suggested for
    // taking out stay on the page but aren't read as part of it.
    let text = ""
    node.forEach((child) => {
      if (child.isText) text += child.marks.some((mark) => mark.type.name === "suggestionDelete") ? "\u2060".repeat(child.text?.length ?? 0) : (child.text ?? "")
      else text += LEAF.repeat(child.nodeSize)
    })
    blocks.push(text)
    starts.push(pos + 1)
    return false
  })
  return { blocks, starts }
}

declare module "@tiptap/core" {
  interface Storage {
    revisionPass: RevisionStorage
  }
}

export const RevisionPass = Extension.create<Record<string, never>, RevisionStorage>({
  name: "revisionPass",

  addStorage() {
    return { active: false, shown: new Set<RevisionCategory>(), ignore: [], onReport: null }
  },

  addProseMirrorPlugins() {
    const storage = this.storage
    const compute = (doc: ProseMirrorNode): DecorationSet => {
      if (!storage.active) {
        storage.onReport?.(null)
        return DecorationSet.empty
      }
      const { blocks, starts } = readPage(doc)
      const report = analyzeRevision(blocks, { ignore: storage.ignore })
      storage.onReport?.(report)
      const size = doc.content.size
      const decorations = report.hits
        .filter((hit) => storage.shown.has(hit.category))
        .map((hit) => ({ from: starts[hit.block] + hit.from, to: starts[hit.block] + hit.to, hit }))
        .filter(({ from, to }) => from < to && to <= size)
        .map(({ from, to, hit }) => Decoration.inline(from, to, { class: `rev-mark rev-${hit.category}`, title: hit.note }))
      return DecorationSet.create(doc, decorations)
    }

    return [
      new Plugin<DecorationSet>({
        key: revisionPassKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set, _old, state) {
            if (tr.getMeta(revisionPassKey)) return compute(state.doc)
            return tr.docChanged ? set.map(tr.mapping, tr.doc) : set
          },
        },
        props: {
          decorations(state) {
            return revisionPassKey.getState(state)
          },
        },
        // Reads the page again once typing pauses.
        view() {
          let timer = 0
          return {
            update(view, previous) {
              if (!storage.active || view.state.doc === previous.doc) return
              window.clearTimeout(timer)
              timer = window.setTimeout(() => {
                if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(revisionPassKey, true))
              }, 350)
            },
            destroy() {
              window.clearTimeout(timer)
            },
          }
        },
      }),
    ]
  },
})

const SHOWN_KEY = "ascrivia.revision-pass.shown"

const writeLocalStorage = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Private windows can refuse; the choice just isn't remembered.
  }
}

const readShown = (): Set<RevisionCategory> => {
  try {
    const parsed = JSON.parse(readLocalStorage(SHOWN_KEY) ?? "[]")
    return new Set(Array.isArray(parsed) ? parsed.filter((value): value is RevisionCategory => REVISION_CATEGORIES.includes(value)) : [])
  } catch {
    return new Set()
  }
}

// A sentence-length chart: one bar per sentence, long ones darker.
function RhythmBars({ lengths }: { lengths: number[] }) {
  if (lengths.length < 2) return null
  const max = Math.max(...lengths, 12)
  const width = Math.min(260, lengths.length * 4)
  const bar = width / lengths.length
  return (
    <svg viewBox={`0 0 ${width} 28`} className="mt-1.5 h-7 w-full" preserveAspectRatio="none" aria-hidden="true">
      {lengths.map((length, index) => {
        const height = Math.max(1.5, (length / max) * 26)
        return <rect key={index} x={index * bar} y={28 - height} width={Math.max(0.8, bar - 0.8)} height={height} rx={0.5} className={length > 38 ? "fill-[hsl(var(--rev-rhythm-strong))]" : "fill-muted-foreground/45"} />
      })}
    </svg>
  )
}

export function RevisionPassControl({ editor, ignore, className }: { editor: Editor | null; ignore: string[]; className?: string }) {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState<Set<RevisionCategory>>(() => new Set())
  const [report, setReport] = useState<RevisionReport | null>(null)

  useEffect(() => {
    setShown(readShown())
  }, [])

  const ignoreKey = ignore.join("\u0000")
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const storage = editor.storage.revisionPass as RevisionStorage | undefined
    if (!storage) return
    storage.onReport = setReport
    storage.ignore = ignoreKey ? ignoreKey.split("\u0000") : []
    storage.shown = shown
    storage.active = open || shown.size > 0
    editor.view.dispatch(editor.state.tr.setMeta(revisionPassKey, true))
    return () => {
      storage.onReport = null
    }
  }, [editor, open, shown, ignoreKey])

  const toggle = (category: RevisionCategory, on: boolean) => {
    setShown((current) => {
      const next = new Set(current)
      if (on) next.add(category)
      else next.delete(category)
      writeLocalStorage(SHOWN_KEY, JSON.stringify(Array.from(next)))
      return next
    })
  }

  const setAll = (on: boolean) => {
    const next = new Set<RevisionCategory>(on ? REVISION_CATEGORIES : [])
    writeLocalStorage(SHOWN_KEY, JSON.stringify(Array.from(next)))
    setShown(next)
  }

  const total = report ? REVISION_CATEGORIES.filter((category) => shown.has(category)).reduce((sum, category) => sum + report.counts[category], 0) : 0

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("h-8 gap-1.5 rounded-lg px-2 text-xs", shown.size > 0 && "bg-secondary", className)}
          aria-label="Revision pass"
          data-revision-pass="true"
        >
          <ScanText className="h-4 w-4" />
          <span className="hidden xl:inline">Revise</span>
          {shown.size > 0 && report ? <span className="tabular-nums text-muted-foreground">{total}</span> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-0">
        <div className="border-b border-border px-4 pb-3 pt-3.5">
          <p className="text-sm font-semibold">Revision pass</p>
          <p className="text-[12px] text-muted-foreground">Marks on this page worth a second look. Plain rules, no AI, and nothing leaves your device.</p>
        </div>
        <ul className="m-0 max-h-[min(60dvh,460px)] list-none overflow-y-auto p-2">
          {REVISION_CATEGORIES.map((category) => {
            const count = report?.counts[category] ?? 0
            const on = shown.has(category)
            const top = report?.top[category] ?? []
            return (
              <li key={category} className="rounded-xl px-2 py-2 hover:bg-secondary/50">
                <div className="flex items-center gap-2.5">
                  <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", `rev-swatch-${category}`)} aria-hidden="true" />
                  <label htmlFor={`rev-${category}`} className="min-w-0 flex-1 cursor-pointer">
                    <span className="text-[13.5px] font-medium">{REVISION_LABELS[category].name}</span>
                    <span className="ml-1.5 text-[12px] tabular-nums text-muted-foreground">{report ? count : "…"}</span>
                  </label>
                  <Switch id={`rev-${category}`} checked={on} onCheckedChange={(value) => toggle(category, value)} aria-label={`Show ${REVISION_LABELS[category].name.toLowerCase()}`} />
                </div>
                <p className="ml-5 mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{REVISION_LABELS[category].hint}</p>
                {category === "rhythm" && report ? (
                  <div className="ml-5 mt-1">
                    <RhythmBars lengths={report.rhythm.lengths} />
                    <p className="text-[11px] text-muted-foreground">
                      {report.rhythm.sentences} sentences · {report.rhythm.averageWords} words on average · longest {report.rhythm.longest}
                    </p>
                  </div>
                ) : top.length > 0 && category !== "rhythm" ? (
                  <div className="ml-5 mt-1.5 flex flex-wrap gap-1">
                    {top.slice(0, 6).map((item) => (
                      <span key={item.label} className="rounded-full bg-secondary px-2 py-0.5 text-[11px]">
                        {item.label}
                        {item.count > 1 ? <span className="text-muted-foreground"> ×{item.count}</span> : null}
                      </span>
                    ))}
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <span className="text-[11.5px] text-muted-foreground">{report ? `${report.words.toLocaleString()} words read` : "Reading the page…"}</span>
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" className="h-8 px-2.5 text-xs" onClick={() => setAll(false)} disabled={shown.size === 0}>
              Hide all
            </Button>
            <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={() => setAll(true)} disabled={shown.size === REVISION_CATEGORIES.length}>
              Show all
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
