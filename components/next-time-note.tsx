"use client"

// A note to yourself for the next time you open a project ("next: the fight in the barn"): written from
// the project's menu, kept with the project (lib/project-types.ts), and pinned over the page when the
// project opens again, until it's done with or put away for now.

import { useEffect, useState } from "react"
import { formatDistanceToNowStrict } from "date-fns"
import { StickyNote, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { NEXT_TIME_NOTE_MAX, type NextTimeNote } from "@/lib/project-types"

const when = (at: string) => {
  const time = Date.parse(at)
  return Number.isFinite(time) ? `${formatDistanceToNowStrict(time)} ago` : ""
}

/** The note, pinned over the page as the project opens. */
export function NextTimeNoteCard({ note, onDone, onKeep }: { note: NextTimeNote; onDone: () => void; onKeep: () => void }) {
  return (
    <aside
      role="note"
      aria-label="Your note from last time"
      className="next-time-note fixed left-1/2 top-[4.5rem] z-40 w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 rounded-sm px-5 pb-3 pt-4 shadow-lg"
    >
      <button type="button" onClick={onKeep} aria-label="Put the note away for now" className="absolute right-2 top-2 rounded p-1 opacity-60 hover:opacity-100">
        <X className="h-4 w-4" />
      </button>
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] opacity-70">
        Last time, you left yourself a note{note.at ? ` · ${when(note.at)}` : ""}
      </p>
      <p className="mt-2 whitespace-pre-wrap font-serif text-[17px] leading-snug">{note.text}</p>
      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onKeep}>
          Keep it for now
        </Button>
        <Button size="sm" onClick={onDone}>
          Done with it
        </Button>
      </div>
    </aside>
  )
}

/** Writing the note, or changing it. Saving an empty note takes it away. */
export function NextTimeNoteDialog({
  open,
  onOpenChange,
  note,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  note: NextTimeNote | null
  onSave: (text: string) => void
}) {
  const [text, setText] = useState("")
  useEffect(() => {
    if (open) setText(note?.text ?? "")
  }, [note, open])
  const save = () => {
    onSave(text.trim())
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <StickyNote className="h-5 w-5" />A note for next time
          </DialogTitle>
          <DialogDescription>Where you were going, so you can start straight away. It&apos;s waiting for you the next time you open this project.</DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          maxLength={NEXT_TIME_NOTE_MAX}
          rows={4}
          autoFocus
          placeholder="Next: the fight in the barn. Start with the rain."
          aria-label="Your note for next time"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save()
          }}
          className="font-serif text-base"
        />
        <DialogFooter className="gap-2 sm:gap-0">
          {note ? (
            <Button
              variant="ghost"
              onClick={() => {
                onSave("")
                onOpenChange(false)
              }}
            >
              Remove the note
            </Button>
          ) : null}
          <Button onClick={save} disabled={!text.trim() && !note}>
            Leave the note
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
