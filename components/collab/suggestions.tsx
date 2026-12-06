"use client"

// Suggesting, in the editor (Plus): a co-writer or editor switches from Editing to Suggesting, and
// what they type and delete waits, marked in their ink, for the owner to accept or reject. The owner
// can ask a co-writer to always suggest. lib/suggestion-tracking.ts does the tracking and reviewing.
//
// Who suggests is kept in the project (suggestOnly) and honored by every writer's editor. It's a
// working arrangement between people who chose to write together, not a lock: the owner sees every
// change in History, and can bring back any page.

import { useCallback, useEffect, useRef, useState } from "react"
import { Extension, type Editor } from "@tiptap/core"
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state"
import { Check, PenLine, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { formatRelativeTime } from "@/lib/community/text"
import { collectSuggestions, reviewSuggestions, trackSuggestions, type PendingSuggestion, type SuggestionAuthor } from "@/lib/suggestion-tracking"
import { cn } from "@/lib/utils"

export interface SuggestionContext {
  me: SuggestionAuthor
  // Whether this writer may switch to Suggesting here (in a writing room).
  canSuggest: boolean
  // The owner asked this writer to suggest: they can't switch back to Editing, or accept and reject.
  forced: boolean
  canReview: boolean
  // For the owner: co-writers, and whether each is asked to suggest.
  coWriters?: { id: string; name: string; suggestOnly: boolean }[]
  onSetSuggestOnly?: (userId: string, suggestOnly: boolean) => void
}

interface SuggestionStorage {
  suggesting: boolean
  author: SuggestionAuthor | null
}

declare module "@tiptap/core" {
  interface Storage {
    suggestionMode: SuggestionStorage
  }
}

const suggestionKey = new PluginKey("suggestionMode")

export const SuggestionMode = Extension.create<Record<string, never>, SuggestionStorage>({
  name: "suggestionMode",

  addStorage() {
    return { suggesting: false, author: null }
  },

  addProseMirrorPlugins() {
    const storage = this.storage
    return [
      new Plugin({
        key: suggestionKey,
        appendTransaction(transactions, oldState, newState) {
          if (!storage.suggesting || !storage.author) return null
          return trackSuggestions(transactions, oldState, newState, storage.author)
        },
      }),
    ]
  },
})

const snippet = (text: string, length = 48) => {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean
}

function SuggestionSummary({ suggestion }: { suggestion: PendingSuggestion }) {
  return (
    <span className="text-[13px] leading-snug">
      {suggestion.deleted ? <span className="rounded-[3px] bg-destructive/12 px-0.5 text-destructive-text line-through">{snippet(suggestion.deleted)}</span> : null}
      {suggestion.deleted && suggestion.inserted ? <span className="text-muted-foreground"> → </span> : null}
      {suggestion.inserted ? <span className="rounded-[3px] bg-success/15 px-0.5 text-success-text">{snippet(suggestion.inserted)}</span> : null}
    </span>
  )
}

// The suggestion clicked on the page, to accept or reject right there.
function SuggestionCard({
  suggestion,
  position,
  canReview,
  onDecide,
  onClose,
}: {
  suggestion: PendingSuggestion
  position: { x: number; y: number }
  canReview: boolean
  onDecide: (decision: "accept" | "reject") => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("pointerdown", onPointer, true)
    window.addEventListener("keydown", onKey)
    window.addEventListener("scroll", onClose, true)
    return () => {
      window.removeEventListener("pointerdown", onPointer, true)
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("scroll", onClose, true)
    }
  }, [onClose])
  const left = Math.max(12, Math.min(position.x - 140, (typeof window !== "undefined" ? window.innerWidth : 800) - 292))
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`Suggestion from ${suggestion.authorName}`}
      className="fixed z-[90] w-[280px] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
      style={{ left, top: position.y + 14 }}
    >
      <p className="flex items-center gap-1.5 text-[12.5px] font-semibold">
        <span className="h-2 w-2 rounded-full" style={{ background: suggestion.color ?? "hsl(var(--primary))" }} aria-hidden="true" />
        {suggestion.authorName} suggested {suggestion.inserted && suggestion.deleted ? "a change" : suggestion.inserted ? "adding" : "taking out"}
        {suggestion.at ? <span className="font-normal text-muted-foreground">· {formatRelativeTime(suggestion.at)}</span> : null}
      </p>
      <div className="mt-1.5">
        <SuggestionSummary suggestion={suggestion} />
      </div>
      {canReview ? (
        <div className="mt-2.5 flex justify-end gap-1.5">
          <Button size="sm" variant="outline" className="h-8 px-2.5 text-xs" onClick={() => onDecide("reject")}>
            <X />
            Reject
          </Button>
          <Button size="sm" className="h-8 px-2.5 text-xs" onClick={() => onDecide("accept")}>
            <Check />
            Accept
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-[11.5px] text-muted-foreground">The project&rsquo;s owner accepts or rejects suggestions.</p>
      )}
    </div>
  )
}

export function SuggestionsControl({ editor, context, className }: { editor: Editor | null; context: SuggestionContext | null; className?: string }) {
  const [suggestions, setSuggestions] = useState<PendingSuggestion[]>([])
  const [chosen, setChosen] = useState(false)
  const [open, setOpen] = useState(false)
  const [card, setCard] = useState<{ id: string; x: number; y: number } | null>(null)
  const suggesting = Boolean(context && (context.forced || (context.canSuggest && chosen)))
  const canReview = context ? context.canReview : true

  // Tracking follows the mode, as this writer.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const storage = editor.storage.suggestionMode as SuggestionStorage | undefined
    if (!storage) return
    storage.suggesting = suggesting
    storage.author = context?.me ?? null
  }, [editor, suggesting, context])

  // The page's suggestions, read again when it changes.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let timer = 0
    let last = ""
    const read = () => {
      const next = collectSuggestions(editor.state.doc)
      const key = JSON.stringify(next)
      if (key === last) return
      last = key
      setSuggestions(next)
    }
    const onUpdate = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(read, 150)
    }
    read()
    editor.on("update", onUpdate)
    // A page switched in from outside (another page, a room arriving) doesn't fire update.
    editor.on("transaction", onUpdate)
    return () => {
      window.clearTimeout(timer)
      editor.off("update", onUpdate)
      editor.off("transaction", onUpdate)
    }
  }, [editor])

  // Clicking a suggestion on the page opens its card.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-suggestion-id]") : null
      const id = target?.getAttribute("data-suggestion-id")
      if (!id) return
      setCard({ id, x: event.clientX, y: event.clientY })
    }
    dom.addEventListener("click", onClick)
    return () => dom.removeEventListener("click", onClick)
  }, [editor])

  const decide = useCallback(
    (ids: ReadonlySet<string> | "all", decision: "accept" | "reject") => {
      if (!editor || editor.isDestroyed || !canReview) return
      const tr = reviewSuggestions(editor.state, ids, decision)
      if (tr) editor.view.dispatch(tr)
      setCard(null)
    },
    [editor, canReview],
  )

  const goTo = (suggestion: PendingSuggestion) => {
    if (!editor || editor.isDestroyed) return
    const pos = Math.min(suggestion.from + 1, editor.state.doc.content.size)
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)).scrollIntoView())
    editor.view.focus()
  }

  if (!context && suggestions.length === 0) return null
  if (context && !context.canSuggest && !context.coWriters?.length && suggestions.length === 0) return null
  const cardSuggestion = card ? suggestions.find((entry) => entry.id === card.id) : null

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn("h-8 gap-1.5 rounded-lg px-2 text-xs", suggesting && "bg-primary/12 text-primary", className)}
            aria-label={suggesting ? "Suggesting. Suggestions" : "Suggestions"}
            data-suggestions="true"
          >
            <PenLine className="h-4 w-4" />
            <span className="hidden lg:inline">{suggesting ? "Suggesting" : "Suggestions"}</span>
            {suggestions.length > 0 ? <span className="rounded-full bg-secondary px-1.5 text-[11px] tabular-nums text-foreground">{suggestions.length}</span> : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[340px] p-0">
          {context?.canSuggest ? (
            <div className="border-b border-border p-3">
              <div className="grid grid-cols-2 gap-1 rounded-full bg-secondary p-1" role="radiogroup" aria-label="How your changes go in">
                {(["editing", "suggesting"] as const).map((mode) => {
                  const active = (mode === "suggesting") === suggesting
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={context.forced && mode === "editing"}
                      onClick={() => setChosen(mode === "suggesting")}
                      className={cn("rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition-colors disabled:opacity-50", active ? "bg-card shadow-[0_0_0_1px_hsl(var(--border))]" : "text-muted-foreground")}
                    >
                      {mode === "editing" ? "Editing" : "Suggesting"}
                    </button>
                  )
                })}
              </div>
              <p className="mt-2 text-[12px] text-muted-foreground">
                {context.forced
                  ? "The owner asked you to suggest changes here. They'll accept or reject them."
                  : suggesting
                    ? "What you type and delete is marked in your ink, for the owner to accept or reject."
                    : "Your changes go straight onto the page."}
              </p>
            </div>
          ) : null}

          <div className="max-h-[min(50dvh,360px)] overflow-y-auto p-2">
            {suggestions.length === 0 ? (
              <p className="px-2 py-4 text-center text-[13px] text-muted-foreground">No suggestions on this page.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {suggestions.map((suggestion) => (
                  <li key={suggestion.id} className="rounded-lg px-2 py-2 hover:bg-secondary/60">
                    <button type="button" className="block w-full text-left" onClick={() => goTo(suggestion)}>
                      <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                        <span className="h-2 w-2 rounded-full" style={{ background: suggestion.color ?? "hsl(var(--primary))" }} aria-hidden="true" />
                        <span className="font-semibold text-foreground">{suggestion.authorName}</span>
                        {suggestion.at ? <span>· {formatRelativeTime(suggestion.at)}</span> : null}
                      </span>
                      <span className="mt-0.5 block">
                        <SuggestionSummary suggestion={suggestion} />
                      </span>
                    </button>
                    {canReview ? (
                      <span className="mt-1.5 flex justify-end gap-1">
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => decide(new Set([suggestion.id]), "reject")} aria-label="Reject this suggestion">
                          <X />
                          Reject
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => decide(new Set([suggestion.id]), "accept")} aria-label="Accept this suggestion">
                          <Check />
                          Accept
                        </Button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canReview && suggestions.length > 1 ? (
            <div className="flex justify-end gap-1.5 border-t border-border px-3 py-2.5">
              <Button size="sm" variant="ghost" className="h-8 px-2.5 text-xs" onClick={() => decide("all", "reject")}>
                Reject all
              </Button>
              <Button size="sm" className="h-8 px-2.5 text-xs" onClick={() => decide("all", "accept")}>
                Accept all
              </Button>
            </div>
          ) : null}

          {context?.coWriters && context.coWriters.length > 0 ? (
            <div className="border-t border-border p-3">
              <p className="text-[12.5px] font-semibold">Co-writers who suggest</p>
              <p className="text-[11.5px] text-muted-foreground">Their changes always wait for you to accept or reject them.</p>
              <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0">
                {context.coWriters.map((writer) => (
                  <li key={writer.id} className="flex items-center justify-between gap-3">
                    <label htmlFor={`suggest-only-${writer.id}`} className="min-w-0 truncate text-[13px]">
                      {writer.name}
                    </label>
                    <Switch id={`suggest-only-${writer.id}`} checked={writer.suggestOnly} onCheckedChange={(value) => context.onSetSuggestOnly?.(writer.id, value)} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
      {card && cardSuggestion ? (
        <SuggestionCard
          suggestion={cardSuggestion}
          position={{ x: card.x, y: card.y }}
          canReview={canReview}
          onDecide={(decision) => decide(new Set([cardSuggestion.id]), decision)}
          onClose={() => setCard(null)}
        />
      ) : null}
    </>
  )
}
