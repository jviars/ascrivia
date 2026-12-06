"use client"

// Grammar and spelling in the writing room: a button beside the revision pass that opens a panel with one button,
// "Check this scene". It is there only for a writer who turned Grammar and spelling on, in a circle whose owner has.
// Nothing is checked, and nothing is sent, until that button is pressed: not when the panel opens, not while the writer
// types, not on save. Pressing it sends this page's text to the LanguageTool server the owner chose
// (lib/server/grammar-check.ts) and lists what it found, each with its suggestions, a way to see it on the page and a
// way to skip it. The list keeps its places as the writer edits, and drops an issue whose words have changed.

import { useEffect, useMemo, useRef, useState } from "react"
import type { Editor } from "@tiptap/core"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { SpellCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useWritingTools } from "@/hooks/use-writing-tools"
import { locateIssue, sceneText, type IssueKind } from "@/lib/apps/grammar"
import type { WritingTools } from "@/lib/apps/writing-tools"
import { checkScene, type CheckedScene } from "@/lib/auth/writing-apps"
import { cn } from "@/lib/utils"

/** The page as paragraphs of text, and where each starts in the document, so a place in the text is a place on the page. */
export function readScene(doc: ProseMirrorNode): { paragraphs: string[]; starts: number[] } {
  const paragraphs: string[] = []
  const starts: number[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let line = ""
    node.forEach((child) => {
      if (child.isText) {
        // Words suggested for taking out are still on the page, but they're not part of what it says.
        line += child.marks.some((mark) => mark.type.name === "suggestionDelete") ? " ".repeat(child.text?.length ?? 0) : (child.text ?? "")
      } else {
        // One character for every position, so an offset in the text is an offset on the page.
        line += child.type.name === "hardBreak" ? "\n" : " ".repeat(child.nodeSize)
      }
    })
    paragraphs.push(line)
    starts.push(pos + 1)
    return false
  })
  return { paragraphs, starts }
}

interface Row {
  id: number
  from: number
  to: number
  // The words flagged, as they were on the page when it was checked.
  quote: string
  message: string
  replacements: string[]
  kind: IssueKind
}

const KIND: Record<IssueKind, { label: string; tone: string }> = {
  spelling: { label: "Spelling", tone: "bg-destructive/10 text-destructive-text" },
  grammar: { label: "Grammar", tone: "bg-warning/15 text-warning-text" },
  style: { label: "Style", tone: "bg-overlay/10 text-muted-foreground" },
}

const whereWords = (grammar: NonNullable<WritingTools["grammar"]>): string => {
  if (grammar.where === "private") return "the circle’s own LanguageTool, over Railway’s private network"
  if (grammar.where === "public") return `LanguageTool’s public server (${grammar.host}), over the internet`
  return `the LanguageTool server the circle’s owner chose (${grammar.host})`
}

type Status = { kind: "idle" } | { kind: "checking" } | { kind: "failed"; message: string } | { kind: "done"; more: boolean; language: string | null; empty: boolean }

export function GrammarCheckControl({ editor, pageKey, className }: { editor: Editor | null; pageKey: string; className?: string }) {
  const { grammar } = useWritingTools()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status>({ kind: "idle" })
  const [rows, setRows] = useState<Row[]>([])
  const [sentTo, setSentTo] = useState<Pick<CheckedScene, "where" | "host"> | null>(null)

  // A list is about one page: on another page it starts over.
  const page = useRef(0)
  useEffect(() => {
    page.current += 1
    setRows([])
    setStatus({ kind: "idle" })
  }, [editor, pageKey])

  // Keep each place right as the writer edits, and drop an issue once its words are no longer there.
  const available = Boolean(grammar)
  useEffect(() => {
    if (!editor || editor.isDestroyed || !available) return
    const follow = ({ transaction }: { transaction: { docChanged: boolean; mapping: { map: (pos: number, assoc?: number) => number } } }) => {
      if (!transaction.docChanged) return
      setRows((current) => {
        // Nothing listed, nothing to follow: keep the same list so typing doesn't redraw this control.
        if (current.length === 0) return current
        const size = editor.state.doc.content.size
        return current
          .map((row) => ({ ...row, from: transaction.mapping.map(row.from, 1), to: transaction.mapping.map(row.to, -1) }))
          .filter((row) => row.from < row.to && row.to <= size && editor.state.doc.textBetween(row.from, row.to, " ") === row.quote)
      })
    }
    editor.on("transaction", follow)
    return () => {
      editor.off("transaction", follow)
    }
  }, [editor, available])

  const where = useMemo(() => (grammar ? whereWords(sentTo ? { ...grammar, ...sentTo } : grammar) : ""), [grammar, sentTo])

  if (!grammar) return null

  const check = async () => {
    if (!editor || status.kind === "checking") return
    const { paragraphs, starts } = readScene(editor.state.doc)
    const scene = sceneText(paragraphs)
    const asked = page.current
    setStatus({ kind: "checking" })
    try {
      const answer = await checkScene(scene.text)
      // The writer moved to another page while it was thinking: the answer is about the old one.
      if (page.current !== asked) return
      const next: Row[] = []
      answer.issues.forEach((issue, index) => {
        const place = locateIssue(paragraphs, scene.starts, issue)
        if (!place) return
        const from = starts[place.paragraph] + place.from
        const to = starts[place.paragraph] + place.to
        next.push({ id: index, from, to, quote: editor.state.doc.textBetween(from, to, " "), message: issue.message, replacements: issue.replacements, kind: issue.kind })
      })
      setRows(next)
      setSentTo({ where: answer.where, host: answer.host })
      setStatus({ kind: "done", more: answer.more, language: answer.language, empty: next.length === 0 })
    } catch (error) {
      if (page.current !== asked) return
      setStatus({ kind: "failed", message: error instanceof Error ? error.message : "The check didn’t go through. Try again." })
    }
  }

  const show = (row: Row) => {
    editor?.chain().focus().setTextSelection({ from: row.from, to: row.to }).scrollIntoView().run()
  }

  const apply = (row: Row, replacement: string) => {
    // The transaction this makes drops the row: its words are no longer there.
    editor?.chain().focus().insertContentAt({ from: row.from, to: row.to }, replacement).run()
  }

  const skip = (row: Row) => setRows((current) => current.filter((entry) => entry.id !== row.id))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("h-8 gap-1.5 rounded-lg px-2 text-xs", rows.length > 0 && "bg-secondary", className)}
          aria-label="Grammar and spelling"
          onMouseDown={(event) => event.preventDefault()}
          data-grammar-check="true"
        >
          <SpellCheck className="h-4 w-4" />
          <span className="hidden xl:inline">Check</span>
          {rows.length > 0 ? <span className="tabular-nums text-muted-foreground">{rows.length}</span> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(380px,calc(100vw-2rem))] p-0"
        // Going to an issue puts the caret in the page, which would otherwise close the list the writer is working through.
        onFocusOutside={(event) => event.preventDefault()}
      >
        <div className="border-b border-border px-4 pb-3 pt-3.5">
          <p className="text-sm font-semibold">Grammar and spelling</p>
          <p className="text-[12px] text-muted-foreground">Checks this scene only when you press the button. The scene’s text goes to {where}.</p>
          <Button type="button" size="sm" className="mt-2.5 min-h-9" disabled={!editor || status.kind === "checking"} onClick={() => void check()}>
            {status.kind === "checking" ? "Checking…" : status.kind === "done" ? "Check this scene again" : "Check this scene"}
          </Button>
        </div>
        <div aria-live="polite" className="px-4 py-2 text-[13px]">
          {status.kind === "failed" ? <p className="text-destructive-text">{status.message}</p> : null}
          {status.kind === "done" && status.empty ? <p className="text-muted-foreground">Nothing to fix here. LanguageTool found nothing in this scene.</p> : null}
          {status.kind === "done" && !status.empty ? (
            <p className="text-muted-foreground">
              {rows.length === 0 ? "That’s all of them." : `${rows.length} ${rows.length === 1 ? "thing" : "things"} to look at.`}
              {status.more ? " There were more than this list shows." : ""}
            </p>
          ) : null}
        </div>
        {rows.length > 0 ? (
          <ul className="m-0 max-h-[min(55dvh,420px)] list-none space-y-1 overflow-y-auto px-2 pb-2">
            {rows.map((row) => (
              <li key={row.id} className="rounded-xl px-2 py-2 hover:bg-secondary/50">
                <div className="flex items-start gap-2">
                  <span className={cn("mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", KIND[row.kind].tone)}>{KIND[row.kind].label}</span>
                  <p className="min-w-0 flex-1 break-words text-[13.5px] font-medium">“{row.quote}”</p>
                </div>
                <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{row.message}</p>
                {row.replacements.length > 0 ? (
                  <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
                    {row.replacements.map((replacement) => (
                      <li key={replacement}>
                        <button
                          type="button"
                          className="min-h-8 rounded-full bg-secondary px-3 text-[13px] hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                          disabled={!editor?.isEditable}
                          aria-label={`Change “${row.quote}” to “${replacement}”`}
                          onClick={() => apply(row, replacement)}
                        >
                          {replacement}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-1.5 flex gap-1">
                  <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => show(row)}>
                    Show on the page
                  </Button>
                  <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => skip(row)}>
                    Skip
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="border-t border-border px-4 py-2.5 text-[11.5px] text-muted-foreground">
          {status.kind === "done" && status.language ? `Checked as ${status.language}. ` : ""}Suggestions are LanguageTool’s rules, not rewrites of your style.
        </p>
      </PopoverContent>
    </Popover>
  )
}
