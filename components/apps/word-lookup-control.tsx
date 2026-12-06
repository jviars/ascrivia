"use client"

// Word lookup in the writing room: a button beside the revision pass that looks up the word that's selected (or the
// one the caret is in). It shows what the word means and words that mean something similar, and a similar word
// can replace the one on the page. It is there only when the circle's owner turned Word lookup on, and it does
// nothing until it's pressed: then the word, and only the word, goes to the circle's server, which asks
// dictionaryapi.dev and Datamuse (lib/server/word-lookup.ts). The page never calls either itself.

import { useCallback, useEffect, useRef, useState } from "react"
import type { Editor } from "@tiptap/core"
import { BookA } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useWritingTools } from "@/hooks/use-writing-tools"
import { cleanWord, matchCase, wordAround, type WordLookup } from "@/lib/apps/word-lookup"
import { lookUpWord } from "@/lib/auth/writing-apps"
import { notifyInfo } from "@/lib/notify"
import { cn } from "@/lib/utils"

interface Pick {
  word: string
  from: number
  to: number
}

// The word to look up: the selection when it is one word, else the word the caret is in.
function pickWord(editor: Editor): Pick | null {
  const { selection, doc } = editor.state
  const { from, to, empty, $from, $to } = selection
  if (!empty) {
    if ($from.parent !== $to.parent) return null
    const selected = doc.textBetween(from, to, " ")
    const word = cleanWord(selected)
    if (!word) return null
    // A double click can take the space after the word with it; only the word is replaced.
    const lead = selected.length - selected.trimStart().length
    const tail = selected.length - selected.trimEnd().length
    return { word, from: from + lead, to: to - tail }
  }
  if (!$from.parent.isTextblock) return null
  // One character for every position, so an offset in the line is an offset in the page.
  const line = $from.parent.textBetween(0, $from.parent.content.size, undefined, "￼")
  const found = wordAround(line, $from.parentOffset)
  return found ? { word: found.word, from: $from.start() + found.start, to: $from.start() + found.end } : null
}

type Shown = { word: string } & ({ status: "loading" } | { status: "done"; lookup: WordLookup } | { status: "failed"; message: string })

export function WordLookupControl({ editor, className }: { editor: Editor | null; className?: string }) {
  const tools = useWritingTools()
  const [pick, setPick] = useState<Pick | null>(null)
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState<Shown | null>(null)
  // The word and place the open panel is about, kept while the editor's selection moves on.
  const looked = useRef<Pick | null>(null)

  // Watching the selection is only worth doing for a circle that has the tool.
  const available = tools.dictionary
  useEffect(() => {
    if (!editor || editor.isDestroyed || !available) return
    const read = () => {
      const next = pickWord(editor)
      setPick((current) => (current?.word === next?.word && current?.from === next?.from && current?.to === next?.to ? current : next))
    }
    editor.on("selectionUpdate", read)
    editor.on("transaction", read)
    read()
    return () => {
      editor.off("selectionUpdate", read)
      editor.off("transaction", read)
    }
  }, [editor, available])

  const run = useCallback(async (target: Pick) => {
    looked.current = target
    setShown({ word: target.word, status: "loading" })
    try {
      const { lookup } = await lookUpWord(target.word)
      if (looked.current === target) setShown({ word: target.word, status: "done", lookup })
    } catch (error) {
      if (looked.current === target) setShown({ word: target.word, status: "failed", message: error instanceof Error ? error.message : "Couldn’t look that up just now." })
    }
  }, [])

  if (!tools.dictionary) return null

  const replaceWith = (replacement: string) => {
    const target = looked.current
    if (!editor || !target) return
    // The page may have changed while the panel was open.
    const now = editor.state.doc.textBetween(Math.min(target.from, editor.state.doc.content.size), Math.min(target.to, editor.state.doc.content.size), " ")
    if (cleanWord(now)?.toLowerCase() !== target.word.toLowerCase()) {
      notifyInfo("That part of the page has changed. Select the word again.")
      return
    }
    editor.chain().focus().insertContentAt({ from: target.from, to: target.to }, matchCase(now, replacement)).run()
    setOpen(false)
  }

  const lookup = shown?.status === "done" ? shown.lookup : null
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next && pick) void run(pick)
        if (!next) looked.current = null
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("h-8 gap-1.5 rounded-lg px-2 text-xs", className)}
          aria-label="Look up the selected word"
          title={pick ? `Look up “${pick.word}”` : "Select a word to look it up"}
          disabled={!pick && !open}
          onMouseDown={(event) => event.preventDefault()}
          data-word-lookup="true"
        >
          <BookA className="h-4 w-4" />
          <span className="hidden xl:inline">Look up</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(360px,calc(100vw-2rem))] p-0">
        <div className="border-b border-border px-4 pb-3 pt-3.5">
          <p className="font-serif text-xl font-medium leading-tight">{shown?.word ?? ""}</p>
          {lookup?.phonetic ? <p className="text-[12.5px] text-muted-foreground">{lookup.phonetic}</p> : null}
        </div>
        <div className="max-h-[min(60dvh,420px)] space-y-4 overflow-y-auto px-4 py-3" aria-live="polite">
          {shown?.status === "loading" ? <p className="text-sm text-muted-foreground">Looking it up…</p> : null}
          {shown?.status === "failed" ? <p className="text-sm text-destructive-text">{shown.message}</p> : null}
          {lookup ? (
            <>
              {lookup.meanings.length > 0 ? (
                lookup.meanings.map((meaning) => (
                  <section key={meaning.partOfSpeech} aria-label={meaning.partOfSpeech}>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{meaning.partOfSpeech}</h3>
                    <ol className="m-0 mt-1 list-decimal space-y-1.5 pl-5 text-[13.5px] leading-snug">
                      {meaning.definitions.map((entry) => (
                        <li key={entry.definition}>
                          {entry.definition}
                          {entry.example ? <span className="block italic text-muted-foreground">“{entry.example}”</span> : null}
                        </li>
                      ))}
                    </ol>
                  </section>
                ))
              ) : lookup.unavailable.includes("meanings") ? (
                <p className="text-sm text-muted-foreground">The dictionary didn’t answer just now.</p>
              ) : (
                <p className="text-sm text-muted-foreground">The dictionary has no entry for “{lookup.word}”.</p>
              )}
              {lookup.similar.length > 0 ? (
                <section aria-label="Similar words">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Similar words</h3>
                  <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
                    {lookup.similar.map((word) => (
                      <li key={word}>
                        <button
                          type="button"
                          className="min-h-8 rounded-full bg-secondary px-3 text-[13px] hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                          disabled={!editor?.isEditable}
                          aria-label={`Use ${word} in place of ${lookup.word}`}
                          onClick={() => replaceWith(word)}
                        >
                          {word}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : lookup.unavailable.includes("similar") ? (
                <p className="text-sm text-muted-foreground">Similar words didn’t answer just now.</p>
              ) : null}
            </>
          ) : null}
        </div>
        <p className="border-t border-border px-4 py-2.5 text-[11.5px] text-muted-foreground">Only this word is sent, to dictionaryapi.dev and Datamuse.</p>
      </PopoverContent>
    </Popover>
  )
}
