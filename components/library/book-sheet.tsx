"use client"

// A Library book's details, from the ⋯ on its card. For any book: whether the reader wants to read it, is
// reading it or has finished, and which of their shelves it's on. For an upload of their own: its title,
// author, series, genres and cover, and who can see it. Sharing it with the circle asks them to say they may. For
// someone else's shared upload, the circle's owners can take it off the circle's shelf.

import { useRef, useState, type KeyboardEvent } from "react"
import { BookOpen, ImagePlus, Lock, Plus, Trash2, Users, X } from "lucide-react"
import { uploadImage } from "@/components/community/image-upload"
import { LibraryCover } from "@/components/library/library-cover"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatBytes } from "@/components/usage/format"
import { formatRelativeTime } from "@/lib/community/text"
import { addShelf, READING_STATUSES, SHELF_NAME_MAX, setLibraryEntry, type LibraryEntryView, type ReadingStatus, type ShelfView } from "@/lib/library"
import { percent, STATUS_LABELS, type LibraryItem } from "@/lib/library-view"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { deleteOwnBook, OWN_BOOK_GENRES_MAX, updateOwnBook, type OwnBookChange, type OwnBookView } from "@/lib/own-books"
import { cn } from "@/lib/utils"

export interface BookSheetProps {
  item: LibraryItem | null
  shelves: ShelfView[]
  canTakeDown: boolean
  onClose: () => void
  onRead: (item: LibraryItem) => void
  onSaved: (item: LibraryItem, change: { entry?: LibraryEntryView; upload?: OwnBookView }) => void
  onRemoved: (item: LibraryItem) => void
  onShelfAdded: (shelf: ShelfView) => void
}

export function BookSheet(props: BookSheetProps) {
  return (
    <Dialog open={props.item !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">{props.item ? <SheetBody key={props.item.key} {...props} item={props.item} /> : null}</DialogContent>
    </Dialog>
  )
}

const sameSet = (left: string[], right: string[]) => left.length === right.length && left.every((entry) => right.includes(entry))

const pill = (on: boolean) =>
  cn("min-h-10 rounded-[9px] px-3 text-sm", on ? "bg-card font-semibold shadow-[0_1px_2px_rgb(60_40_20/0.18)]" : "font-medium text-muted-foreground hover:text-foreground")

function SheetBody({ item, shelves, canTakeDown, onClose, onRead, onSaved, onRemoved, onShelfAdded }: BookSheetProps & { item: LibraryItem }) {
  const upload = item.upload
  const editable = upload?.mine === true
  const [status, setStatus] = useState<ReadingStatus | null>(item.entry?.status ?? null)
  const [shelfIds, setShelfIds] = useState<string[]>(item.entry?.shelfIds ?? [])
  const [title, setTitle] = useState(upload?.title ?? "")
  const [author, setAuthor] = useState(upload?.author ?? "")
  const [genres, setGenres] = useState<string[]>(upload?.genres ?? [])
  const [series, setSeries] = useState(upload?.series ?? "")
  const [seriesIndex, setSeriesIndex] = useState(upload?.seriesIndex?.toString() ?? "")
  const [genreDraft, setGenreDraft] = useState("")
  const [coverId, setCoverId] = useState<string | null>(upload?.coverId ?? null)
  const [shared, setShared] = useState(upload?.shared ?? false)
  const [rights, setRights] = useState(false)
  const [newShelf, setNewShelf] = useState<string | null>(null)
  const [busy, setBusy] = useState<"save" | "cover" | "shelf" | null>(null)
  const [confirm, setConfirm] = useState<"remove" | "take-down" | null>(null)
  const coverInput = useRef<HTMLInputElement>(null)

  const sharing = editable && shared && !upload.shared
  const saveBlocked = (sharing && !rights) || (editable && !title.trim()) || busy !== null

  const addGenre = () => {
    const name = genreDraft.trim().replace(/\s+/g, " ")
    setGenreDraft("")
    if (!name || genres.length >= OWN_BOOK_GENRES_MAX || genres.some((entry) => entry.toLowerCase() === name.toLowerCase())) return
    setGenres([...genres, name])
  }

  const onGenreKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault()
      addGenre()
    }
  }

  const changeCover = async (file: File) => {
    setBusy("cover")
    try {
      setCoverId(await uploadImage(file, "cover"))
    } catch (error) {
      notifyFailure(error, "That picture couldn’t be used as a cover. Try another.")
    } finally {
      setBusy(null)
    }
  }

  const makeShelf = async () => {
    const name = (newShelf ?? "").trim()
    if (!name) return setNewShelf(null)
    setBusy("shelf")
    try {
      const shelf = await addShelf(name)
      onShelfAdded(shelf)
      setShelfIds((current) => [...current, shelf.id])
      setNewShelf(null)
    } catch (error) {
      notifyFailure(error, "That shelf couldn’t be made. Try again.")
    } finally {
      setBusy(null)
    }
  }

  const save = async () => {
    setBusy("save")
    try {
      const change: { entry?: LibraryEntryView; upload?: OwnBookView } = {}
      if (editable) {
        const edit: OwnBookChange = {}
        if (title.trim() !== upload.title) edit.title = title
        if (author.trim() !== upload.author) edit.author = author
        if (!sameSet(genres, upload.genres)) edit.genres = genres
        if (series.trim() !== (upload.series ?? "")) edit.series = series.trim() || null
        if (seriesIndex.trim() !== (upload.seriesIndex?.toString() ?? "")) edit.seriesIndex = seriesIndex.trim() ? Number(seriesIndex) : null
        if (coverId !== upload.coverId) edit.coverId = coverId
        if (shared !== upload.shared) edit.shared = shared
        if (sharing) edit.rights = rights
        if (Object.keys(edit).length > 0) change.upload = await updateOwnBook(upload.id, edit)
      }
      if (status !== (item.entry?.status ?? null) || !sameSet(shelfIds, item.entry?.shelfIds ?? [])) {
        change.entry = await setLibraryEntry(item.key, { status, shelfIds })
      }
      onSaved(item, change)
      onClose()
    } catch (error) {
      notifyFailure(error, `Couldn’t save ${item.title}. Try again.`)
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    try {
      if (confirm === "remove") {
        await deleteOwnBook(item.id)
        notifySuccess(`${item.title} is out of the Library.`)
        onRemoved(item)
      } else if (upload) {
        const book = await updateOwnBook(item.id, { shared: false })
        notifySuccess(`${item.title} is off the circle’s shelf. ${upload.ownerName ?? "Whoever added it"} still has it.`)
        onSaved(item, { upload: book })
      }
      onClose()
    } catch (error) {
      notifyFailure(error, `Couldn’t change ${item.title}. Try again.`)
    }
  }

  const facts = [
    item.author,
    item.format === "book" ? null : item.format.toUpperCase(),
    upload ? formatBytes(upload.bytes) : null,
    upload ? `added ${formatRelativeTime(upload.createdAt)}` : null,
  ].filter(Boolean)
  const reading = item.entry?.status === "reading" ? `Reading · ${percent(item.entry.fraction)}` : item.entry?.status ? STATUS_LABELS[item.entry.status] : null

  return (
    <>
      <DialogHeader className="sr-only">
        <DialogTitle>{item.title}</DialogTitle>
        <DialogDescription>Your reading and shelves for this book{editable ? ", its details, and who can see it" : ""}.</DialogDescription>
      </DialogHeader>

      <div className="flex gap-5">
        <div className="w-24 shrink-0 sm:w-28">
          <LibraryCover item={item} coverId={editable ? coverId : undefined} />
          {editable ? (
            <>
              <Button variant="ghost" size="sm" className="mt-2 w-full" disabled={busy === "cover"} onClick={() => coverInput.current?.click()}>
                <ImagePlus />
                {busy === "cover" ? "Adding…" : "Change cover"}
              </Button>
              <input
                ref={coverInput}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  if (file) void changeCover(file)
                }}
              />
            </>
          ) : null}
        </div>
        <div className="min-w-0 flex-1 pt-1">
          <p className="font-serif text-2xl leading-tight">{item.title}</p>
          <p className="mt-1 text-sm text-muted-foreground">{facts.join(" · ")}</p>
          <p className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
            {item.private ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            {item.label}
          </p>
          {reading ? <p className="mt-1 text-sm font-semibold text-primary">{reading}</p> : null}
        </div>
      </div>

      {editable ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="book-title">Title</Label>
            <Input id="book-title" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="book-author">Author</Label>
            <Input id="book-author" value={author} maxLength={200} onChange={(event) => setAuthor(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="book-series">Series</Label>
            <Input id="book-series" value={series} maxLength={200} placeholder="None" onChange={(event) => setSeries(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="book-series-index">Number in the series</Label>
            <Input
              id="book-series-index"
              inputMode="decimal"
              value={seriesIndex}
              maxLength={7}
              placeholder="1"
              disabled={!series.trim()}
              onChange={(event) => setSeriesIndex(event.target.value.replace(/[^\d.]/g, ""))}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="book-genre">Genres</Label>
            <div className="flex flex-wrap items-center gap-1.5">
              {genres.map((genre) => (
                <span key={genre} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-brand-soft pl-3 pr-1 text-[13px] font-medium text-primary dark:bg-primary/20">
                  {genre}
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-primary/10"
                    aria-label={`Take off ${genre}`}
                    onClick={() => setGenres(genres.filter((entry) => entry !== genre))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
              {genres.length < OWN_BOOK_GENRES_MAX ? (
                <Input
                  id="book-genre"
                  className="h-9 w-40"
                  placeholder="Add a genre"
                  value={genreDraft}
                  maxLength={40}
                  onChange={(event) => setGenreDraft(event.target.value)}
                  onKeyDown={onGenreKey}
                  onBlur={addGenre}
                />
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Your reading</legend>
        <div className="inline-flex flex-wrap gap-1 rounded-xl bg-overlay/[0.06] p-1">
          {[...READING_STATUSES, null].map((entry) => (
            <button key={entry ?? "none"} type="button" aria-pressed={status === entry} className={pill(status === entry)} onClick={() => setStatus(entry)}>
              {entry ? STATUS_LABELS[entry] : "None"}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Shelves</legend>
        <p className="mb-2 text-[13px] text-muted-foreground">Only you see your shelves.</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {shelves.map((shelf) => (
            <label key={shelf.id} className="flex min-h-10 items-center gap-2 text-sm">
              <Checkbox
                checked={shelfIds.includes(shelf.id)}
                onCheckedChange={(checked) => setShelfIds(checked === true ? [...shelfIds, shelf.id] : shelfIds.filter((entry) => entry !== shelf.id))}
              />
              {shelf.name}
            </label>
          ))}
          {newShelf === null ? (
            <Button variant="ghost" size="sm" className="min-h-10" onClick={() => setNewShelf("")}>
              <Plus />
              New shelf
            </Button>
          ) : (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void makeShelf()
              }}
            >
              <Input aria-label="New shelf’s name" className="h-10 w-48" autoFocus maxLength={SHELF_NAME_MAX} value={newShelf} onChange={(event) => setNewShelf(event.target.value)} />
              <Button type="submit" size="sm" disabled={busy === "shelf"}>
                Add
              </Button>
            </form>
          )}
        </div>
      </fieldset>

      {editable ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">Who can see it</legend>
          {(
            [
              [false, "Only me", "Nobody else can see or open it, the circle’s owner included.", Lock],
              [true, "Everyone in the circle", "It shows in everyone’s Library under The circle, with your name. They can read it here.", Users],
            ] as const
          ).map(([value, label, note, Icon]) => (
            <label
              key={label}
              className={cn(
                "flex cursor-pointer gap-3 rounded-xl p-3.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                shared === value ? "bg-card shadow-[inset_0_0_0_2px_hsl(var(--primary))]" : "shadow-[inset_0_0_0_1px_hsl(var(--border))]",
              )}
            >
              <input type="radio" name="book-audience" className="sr-only" checked={shared === value} onChange={() => setShared(value)} />
              <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", shared === value ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
              <span>
                <span className="block text-sm font-semibold">{label}</span>
                <span className="block text-[13px] text-muted-foreground">{note}</span>
              </span>
            </label>
          ))}
          {sharing ? (
            <label className="flex items-start gap-3 rounded-xl bg-brand-soft/60 p-3.5 text-[13.5px] dark:bg-primary/10">
              <Checkbox className="mt-0.5" checked={rights} onCheckedChange={(checked) => setRights(checked === true)} />
              <span>I wrote this book, it’s in the public domain, or I’m allowed to share it with these readers. The circle’s owner can take a shared book down.</span>
            </label>
          ) : null}
        </fieldset>
      ) : null}

      <DialogFooter className="flex-row flex-wrap items-center gap-2 sm:justify-between">
        <div className="flex gap-1">
          {editable ? (
            <Button variant="ghost" className="text-destructive-text" onClick={() => setConfirm("remove")}>
              <Trash2 />
              Remove book
            </Button>
          ) : upload && canTakeDown ? (
            <Button variant="ghost" className="text-destructive-text" onClick={() => setConfirm("take-down")}>
              Take it off the shelf
            </Button>
          ) : null}
        </div>
        <div className="ml-auto flex gap-2">
          {upload ? (
            <Button
              variant="outline"
              onClick={() => {
                onClose()
                onRead(item)
              }}
            >
              <BookOpen />
              Read
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saveBlocked} onClick={() => void save()}>
            {busy === "save" ? "Saving…" : "Save"}
          </Button>
        </div>
      </DialogFooter>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "remove" ? `Remove ${item.title}?` : `Take ${item.title} off the circle’s shelf?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "remove"
                ? upload?.shared
                  ? "It comes out of everyone’s Library, and Ascrivia deletes its file. Your own copy on your computer isn’t touched."
                  : "It comes off your shelf, and Ascrivia deletes its file. Your own copy on your computer isn’t touched."
                : `Nobody else can open it any more. ${upload?.ownerName ?? "Whoever added it"} keeps it, as a book only they can see.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void remove()}>
              {confirm === "remove" ? "Remove book" : "Take it down"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
