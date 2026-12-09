"use client"

// The circle's round-robin stories (lib/round-robin.ts): the list with starting one, and a story's page.
// While a story is going, each writer sees only its last passage and adds the next; once it's finished,
// the whole thing is shown with who wrote what.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Feather, PenLine } from "lucide-react"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { UserText } from "@/components/community/user-text"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { notifyFailure } from "@/lib/notify"
import {
  addPassage,
  deleteRoundRobin,
  finishRoundRobin,
  getRoundRobin,
  listRoundRobins,
  PASSAGE_MAX,
  startRoundRobin,
  STORY_LENGTHS,
  STORY_TITLE_MAX,
  type RoundRobinSummary,
  type RoundRobinView,
} from "@/lib/round-robin"
import { cn } from "@/lib/utils"

const progress = (story: RoundRobinSummary) =>
  story.finished ? `${story.passageCount} ${story.passageCount === 1 ? "passage" : "passages"} by ${story.writerCount} ${story.writerCount === 1 ? "writer" : "writers"}` : `Passage ${story.passageCount} of ${story.length} · ${story.writerCount} ${story.writerCount === 1 ? "writer" : "writers"} so far`

function StartStoryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const [title, setTitle] = useState("")
  const [opening, setOpening] = useState("")
  const [length, setLength] = useState("8")
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    try {
      const story = await startRoundRobin({ title, opening, length: Number(length) })
      onOpenChange(false)
      router.push(`/community/round-robin/${story.id}`)
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Start a round-robin story</DialogTitle>
          <DialogDescription>Write the opening. Each writer after you sees only the passage before theirs, and nobody writes two in a row. The whole story is shown when it&rsquo;s done.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="story-title">Title</Label>
            <Input id="story-title" maxLength={STORY_TITLE_MAX} value={title} placeholder="The Last Ferry" onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="story-opening">The opening</Label>
            <Textarea id="story-opening" maxLength={PASSAGE_MAX} rows={6} value={opening} placeholder="The ferry left without its captain…" onChange={(event) => setOpening(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="story-length">Runs to</Label>
            <Select value={length} onValueChange={setLength}>
              <SelectTrigger id="story-length" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STORY_LENGTHS.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value} passages
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || !title.trim() || !opening.trim()} onClick={() => void start()}>
            Start the story
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Every story in the circle: the ones going first, then the finished. */
export function RoundRobinList() {
  const [stories, setStories] = useState<RoundRobinSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  useEffect(() => {
    listRoundRobins()
      .then(setStories)
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Couldn't load the stories."))
  }, [])
  const going = stories?.filter((story) => !story.finished) ?? []
  const finished = stories?.filter((story) => story.finished) ?? []
  const row = (story: RoundRobinSummary) => (
    <li key={story.id}>
      <Link href={`/community/round-robin/${story.id}`} className="flex items-center gap-4 rounded-[18px] bg-card p-4 shadow-[0_0_0_1px_hsl(var(--border))] transition-colors hover:bg-secondary/60">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-soft text-primary dark:bg-primary/20">
          <Feather className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-serif text-xl font-medium leading-tight">{story.title}</span>
          <span className="block truncate text-[13px] text-muted-foreground">
            {progress(story)} · started by {story.startedBy.displayName}
          </span>
        </span>
        {story.yourTurn ? <span className="shrink-0 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">Add the next passage</span> : null}
      </Link>
    </li>
  )
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <Link href="/community" className="hover:underline">
              The circle
            </Link>
          </p>
          <h1 className="mt-1 font-serif text-4xl font-medium leading-tight">Round-robin stories</h1>
          <p className="mt-2 max-w-xl text-[15px] text-muted-foreground">A story the circle writes a passage at a time, each writer seeing only the one before theirs. Nobody knows what it is until it&rsquo;s done.</p>
        </div>
        <Button onClick={() => setStarting(true)}>
          <PenLine />
          Start a story
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive-text">{error}</p> : null}
      {stories?.length === 0 ? (
        <EmptyNote icon={<Feather className="h-6 w-6" />} title="No stories yet">
          Start one with an opening line or two, and see where the circle takes it.
        </EmptyNote>
      ) : null}
      {going.length > 0 ? (
        <section className="mb-10">
          <h2 className="mb-3 font-serif text-2xl font-medium">Being written</h2>
          <ul className="m-0 grid list-none gap-3 p-0">{going.map(row)}</ul>
        </section>
      ) : null}
      {finished.length > 0 ? (
        <section>
          <h2 className="mb-3 font-serif text-2xl font-medium">Finished</h2>
          <ul className="m-0 grid list-none gap-3 p-0">{finished.map(row)}</ul>
        </section>
      ) : null}
      <StartStoryDialog open={starting} onOpenChange={setStarting} />
    </div>
  )
}

/** A story: its last passage and the next one to write, or, finished, all of it. */
export function RoundRobinPage({ id }: { id: string }) {
  const router = useRouter()
  const [story, setStory] = useState<RoundRobinView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    getRoundRobin(id)
      .then((next) => {
        setStory(next)
        setError(null)
      })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Couldn't open the story."))
  }, [id])
  useEffect(load, [load])

  const act = async (run: () => Promise<RoundRobinView | void>) => {
    setBusy(true)
    try {
      const next = await run()
      if (next) setStory(next)
      return true
    } catch (caught) {
      notifyFailure(caught)
      // Someone may have added a passage meanwhile: show the new last one, keeping the draft.
      load()
      return false
    } finally {
      setBusy(false)
    }
  }

  if (error && !story) return <p className="text-sm text-destructive-text">{error}</p>
  if (!story) return <p className="text-sm text-muted-foreground">Opening the story…</p>
  const last = story.passages.at(-1)

  return (
    <div className="mx-auto max-w-2xl">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <Link href="/community/round-robin" className="hover:underline">
          Round-robin stories
        </Link>
      </p>
      <h1 className="mt-1 font-serif text-4xl font-medium leading-tight">{story.title}</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">
        {progress(story)} · started by {story.startedBy.displayName}
      </p>

      {story.finished ? (
        <article className="mt-8 space-y-6">
          {story.passages.map((passage) => (
            <section key={passage.id} className="grid gap-1.5">
              {passage.author ? (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <UserAvatar user={passage.author} size="xs" />
                  {passage.author.displayName}
                </p>
              ) : null}
              <UserText text={passage.body} className="font-serif text-[19px] leading-relaxed" />
            </section>
          ))}
          <p className="pt-4 text-center font-serif text-2xl italic">The End.</p>
          {story.mine ? (
            <div className="flex justify-center">
              <Button
                variant="ghost"
                className="text-destructive-text"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm("Take this story down? Every passage goes with it.")) return
                  void act(async () => {
                    await deleteRoundRobin(story.id)
                    router.push("/community/round-robin")
                  })
                }}
              >
                Take it down
              </Button>
            </div>
          ) : null}
        </article>
      ) : (
        <>
          {last ? (
            <Panel className="mt-8">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{last.index === 0 ? "How it begins" : "The story so far ends"}</p>
              <UserText text={last.body} className="mt-2 font-serif text-[19px] leading-relaxed" />
            </Panel>
          ) : null}
          {story.wroteLast ? (
            <p className="mt-5 text-[15px] text-muted-foreground">You wrote the last passage. Someone else goes next, and Lucy will bring you the whole story when it&rsquo;s done.</p>
          ) : last ? (
            <div className="mt-6 space-y-2">
              <Label htmlFor="next-passage" className="text-[15px]">
                What happens next?
              </Label>
              <Textarea id="next-passage" value={draft} maxLength={PASSAGE_MAX} rows={8} className="font-serif text-[17px] leading-relaxed" onChange={(event) => setDraft(event.target.value)} />
              <div className="flex items-center justify-between gap-3">
                <span className={cn("text-xs text-muted-foreground", draft.length > PASSAGE_MAX * 0.9 && "text-destructive-text")}>
                  {draft.length.toLocaleString()} / {PASSAGE_MAX.toLocaleString()}
                </span>
                <Button
                  disabled={busy || !draft.trim()}
                  onClick={() =>
                    void act(() => addPassage(story.id, last.id, draft)).then((ok) => {
                      if (ok) setDraft("")
                    })
                  }
                >
                  Add the next passage
                </Button>
              </div>
            </div>
          ) : null}
          {story.mine ? (
            <div className="mt-8 flex flex-wrap gap-2 border-t border-border pt-5">
              <Button variant="outline" disabled={busy} onClick={() => void act(() => finishRoundRobin(story.id))}>
                Finish it here
              </Button>
              <Button
                variant="ghost"
                className="text-destructive-text"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm("Take this story down? Every passage goes with it.")) return
                  void act(async () => {
                    await deleteRoundRobin(story.id)
                    router.push("/community/round-robin")
                  })
                }}
              >
                Take it down
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
