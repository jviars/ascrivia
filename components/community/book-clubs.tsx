"use client"

// The circle's book clubs (lib/book-clubs.ts): the list in the Library, a club's page with a thread for
// each chapter, the clubs on a book's page and starting one. A chapter's thread shows once you've read it
// (the server sends it no sooner); before that, only how many notes wait there.

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BookOpen, ChevronDown, Lock, MessageCircle, Trash2, Users } from "lucide-react"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { UserText } from "@/components/community/user-text"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import {
  addClubPost,
  CLUB_PACES,
  CLUB_POST_MAX,
  endBookClub,
  getBookClub,
  getClubThread,
  joinBookClub,
  leaveBookClub,
  listBookClubs,
  removeClubPost,
  setClubReadThrough,
  startBookClub,
  type BookClubSummary,
  type BookClubView,
  type ClubChapter,
  type ClubPost,
} from "@/lib/book-clubs"
import { formatRelativeTime } from "@/lib/community/text"
import { notifyFailure } from "@/lib/notify"
import { cn } from "@/lib/utils"

const day = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" })
const pace = (perWeek: number) => (perWeek === 1 ? "a chapter a week" : perWeek === 7 ? "a chapter a day" : `${perWeek} chapters a week`)
const inAWeek = () => {
  const date = new Date(Date.now() + 7 * 86_400_000)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

/** Loads with `load` whenever `key` changes, and again on `reload`. */
function useLoaded<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    let live = true
    loadRef
      .current()
      .then((value) => {
        if (!live) return
        setData(value)
        setError(null)
      })
      .catch((caught: unknown) => {
        if (live) setError(caught instanceof Error ? caught.message : "Couldn't load the book clubs.")
      })
    return () => {
      live = false
    }
  }, [key, version])
  const reload = useCallback(() => setVersion((current) => current + 1), [])
  return { data, setData, error, reload }
}

export function StartBookClubDialog({ workId, title, open, onOpenChange }: { workId: string; title: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const [startsOn, setStartsOn] = useState(inAWeek)
  const [perWeek, setPerWeek] = useState("1")
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    try {
      const club = await startBookClub({ workId, startsOn, chaptersPerWeek: Number(perWeek) })
      onOpenChange(false)
      router.push(`/library/clubs/${club.id}`)
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Start a book club</DialogTitle>
          <DialogDescription>
            Read <em>{title}</em> with the circle at a pace you set. Each chapter has a thread that opens for each of you once you&rsquo;ve read it, so nobody&rsquo;s spoiled.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="club-starts">First chapter read by</Label>
            <Input id="club-starts" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="club-pace">Then</Label>
            <Select value={perWeek} onValueChange={setPerWeek}>
              <SelectTrigger id="club-pace">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CLUB_PACES.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {pace(value)}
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
          <Button disabled={busy || !startsOn} onClick={() => void start()}>
            Start the club
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ClubRow({ club }: { club: BookClubSummary }) {
  return (
    <li>
      <Link href={`/library/clubs/${club.id}`} className="flex items-center gap-4 rounded-[18px] bg-card p-4 shadow-[0_0_0_1px_hsl(var(--border))] transition-colors hover:bg-secondary/60">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-soft text-primary dark:bg-primary/20">
          <BookOpen className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-serif text-xl font-medium leading-tight">{club.title}</span>
          <span className="block truncate text-[13px] text-muted-foreground">
            {club.bookHere ? `${pace(club.chaptersPerWeek)} from ${day(club.startsOn)}` : "The book is off the shelf for now"} · {club.memberCount} {club.memberCount === 1 ? "reader" : "readers"} · started by {club.startedBy.displayName}
          </span>
        </span>
        {club.joined ? <span className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium">You&rsquo;re in it</span> : null}
      </Link>
    </li>
  )
}

/** Every club in the circle, the ones you're in first. */
export function BookClubsList() {
  const { data, error } = useLoaded(() => listBookClubs(), "all")
  return (
    <div>
      {error ? <p className="text-sm text-destructive-text">{error}</p> : null}
      {data?.length === 0 ? (
        <EmptyNote icon={<Users className="h-6 w-6" />} title="No book clubs yet">
          Start one from any book on the shelf: pick a pace, and each chapter gets a thread that opens for each reader once they&rsquo;ve read it.
        </EmptyNote>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {data?.map((club) => (
            <ClubRow key={club.id} club={club} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** On a book's page: its clubs, and starting one. */
export function BookClubsPanel({ workId, title }: { workId: string; title: string }) {
  const { data } = useLoaded(() => listBookClubs(workId), workId)
  const [starting, setStarting] = useState(false)
  return (
    <Panel>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-2xl font-medium">Book clubs</h2>
        <Button size="sm" variant="outline" onClick={() => setStarting(true)}>
          Start one
        </Button>
      </div>
      {data && data.length > 0 ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {data.map((club) => (
            <ClubRow key={club.id} club={club} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Read it with others: each chapter gets a thread that opens once you&rsquo;ve read it.</p>
      )}
      <StartBookClubDialog workId={workId} title={title} open={starting} onOpenChange={setStarting} />
    </Panel>
  )
}

function ChapterThread({ club, chapter, onPosted }: { club: BookClubView; chapter: ClubChapter; onPosted: () => void }) {
  const [posts, setPosts] = useState<ClubPost[] | null>(null)
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    getClubThread(club.id, chapter.index)
      .then(setPosts)
      .catch((caught: unknown) => notifyFailure(caught))
  }, [club.id, chapter.index])
  const send = async () => {
    setBusy(true)
    try {
      const post = await addClubPost(club.id, chapter.index, draft)
      setPosts((current) => [...(current ?? []), post])
      setDraft("")
      onPosted()
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (post: ClubPost) => {
    try {
      await removeClubPost(club.id, post.id)
      setPosts((current) => (current ?? []).filter((each) => each.id !== post.id))
      onPosted()
    } catch (caught) {
      notifyFailure(caught)
    }
  }
  return (
    <div className="space-y-4 px-1 pb-5 pt-1">
      {posts === null ? <p className="text-sm text-muted-foreground">Opening the thread…</p> : null}
      {posts?.length === 0 ? <p className="text-sm text-muted-foreground">Nothing said yet. What stayed with you?</p> : null}
      <ul className="m-0 list-none space-y-4 p-0">
        {posts?.map((post) => (
          <li key={post.id} className="flex gap-3">
            <UserAvatar user={post.author} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs">
                <Link href={`/u/${post.author.handle}`} className="font-semibold hover:underline">
                  {post.author.displayName}
                </Link>{" "}
                <span className="text-muted-foreground">{formatRelativeTime(post.createdAt)}</span>
              </p>
              <UserText text={post.body} className="mt-1 font-serif text-[17px] leading-snug" />
            </div>
            {post.removable ? (
              <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground" aria-label="Take this down" onClick={() => void remove(post)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {club.joined ? (
        <div className="space-y-2">
          <Textarea value={draft} maxLength={CLUB_POST_MAX} rows={3} placeholder={`What did you make of ${chapter.title}?`} aria-label={`Say something about ${chapter.title}`} onChange={(event) => setDraft(event.target.value)} />
          <div className="flex justify-end">
            <Button size="sm" disabled={busy || !draft.trim()} onClick={() => void send()}>
              Post
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** A club's page: who's in it, how far you've read, and a thread for each chapter. */
export function BookClubPage({ id }: { id: string }) {
  const router = useRouter()
  const { data: club, setData, error, reload } = useLoaded(() => getBookClub(id), id)
  const [openChapter, setOpenChapter] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const act = async (run: () => Promise<BookClubView | void>) => {
    setBusy(true)
    try {
      const next = await run()
      if (next) setData(next)
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }

  if (error && !club) return <p className="text-sm text-destructive-text">{error}</p>
  if (!club) return <p className="text-sm text-muted-foreground">Opening the club…</p>

  const nextDue = club.chapters.find((chapter) => chapter.index > club.readThrough)
  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <Link href="/library/clubs" className="hover:underline">
          Book clubs
        </Link>
      </p>
      <h1 className="mt-1 font-serif text-4xl font-medium leading-tight">{club.title}</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">
        {club.bookHere ? `Reading ${pace(club.chaptersPerWeek)}, from ${day(club.startsOn)}` : "The book is off the shelf for now"} · started by {club.startedBy.displayName}
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {club.joined ? (
          club.bookHere ? (
            <Button asChild>
              <Link href={`/books/${club.workId}`}>
                <BookOpen />
                Read the book
              </Link>
            </Button>
          ) : null
        ) : (
          <Button disabled={busy} onClick={() => void act(() => joinBookClub(club.id))}>
            Join the club
          </Button>
        )}
        <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <span className="flex -space-x-2">
            {club.members.slice(0, 6).map((member) => (
              <UserAvatar key={member.id} user={member} size="xs" className="ring-2 ring-background" />
            ))}
          </span>
          {club.memberCount} {club.memberCount === 1 ? "reader" : "readers"}
        </span>
        <span className="flex-1" />
        {club.mine ? (
          <Button
            variant="ghost"
            className="text-destructive-text"
            disabled={busy}
            onClick={() => {
              if (!window.confirm("End this book club? Its threads go with it.")) return
              void act(async () => {
                await endBookClub(club.id)
                router.push("/library/clubs")
              })
            }}
          >
            End the club
          </Button>
        ) : club.joined ? (
          <Button variant="ghost" disabled={busy} onClick={() => void act(async () => (await leaveBookClub(club.id), reload()))}>
            Leave
          </Button>
        ) : null}
      </div>

      {club.joined && club.chapters.length > 0 ? (
        <Panel className="mt-6">
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="club-read-through" className="text-[15px]">
              I&rsquo;ve read through
            </Label>
            <Select value={String(club.readThrough)} onValueChange={(value) => void act(() => setClubReadThrough(club.id, Number(value)))}>
              <SelectTrigger id="club-read-through" className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="-1">Not started yet</SelectItem>
                {club.chapters.map((chapter) => (
                  <SelectItem key={chapter.id} value={String(chapter.index)}>
                    {chapter.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Chapters you finish in the reader count on their own.{nextDue ? ` Next: ${nextDue.title}, by ${day(nextDue.due)}.` : " You've read the whole book."}
          </p>
        </Panel>
      ) : null}

      <ol className="m-0 mt-6 list-none border-t border-border p-0">
        {club.chapters.map((chapter) => {
          const expanded = openChapter === chapter.index && chapter.open
          return (
            <li key={chapter.id} className="border-b border-border">
              <button
                type="button"
                className={cn("flex w-full items-center gap-4 py-4 text-left", !chapter.open && "cursor-default")}
                aria-expanded={chapter.open ? expanded : undefined}
                disabled={!chapter.open}
                onClick={() => setOpenChapter(expanded ? null : chapter.index)}
              >
                <span className="w-6 shrink-0 text-sm tabular-nums text-muted-foreground">{chapter.index + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-serif text-xl">{chapter.title}</span>
                  <span className="block text-[13px] text-muted-foreground">by {day(chapter.due)}</span>
                </span>
                {chapter.open ? (
                  <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                    <MessageCircle className="h-4 w-4" />
                    {chapter.postCount}
                    <ChevronDown className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")} />
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-right text-[13px] text-muted-foreground">
                    <Lock className="h-3.5 w-3.5" />
                    {club.joined
                      ? chapter.postCount > 0
                        ? `${chapter.postCount} ${chapter.postCount === 1 ? "note waits" : "notes wait"} until you've read it`
                        : "Opens once you've read it"
                      : "Join to talk about it"}
                  </span>
                )}
              </button>
              {expanded ? <ChapterThread club={club} chapter={chapter} onPosted={reload} /> : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
