"use client"

// Library → Your books: EPUBs and PDFs a writer added to read, only theirs. An EPUB opens in the e-reader
// (its text was made from the file as it was added), a PDF in the PDF reader page by page.

import { useCallback, useEffect, useRef, useState } from "react"
import { BookOpen, FileText, Trash2, Upload } from "lucide-react"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { LibraryTabs } from "@/components/community/library-tabs"
import { EReader } from "@/components/e-reader"
import { PdfReader } from "@/components/pdf-reader"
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
import { formatBytes } from "@/components/usage/format"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { readEpub } from "@/lib/epub-import"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { addOwnBook, deleteOwnBook, listOwnBooks, OWN_BOOK_ACCEPT, ownBookFile, ownBookText, type OwnBookView } from "@/lib/own-books"
import { pdfDetails } from "@/lib/pdf-view"
import type { ReaderBook } from "@/lib/reader-book"

// "the-hobbit_v2.pdf" → "the hobbit v2", for a book that doesn't say its own name.
const nameOf = (file: File) => file.name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_-]+/g, " ").trim() || "Untitled"

// What word processors write as a PDF's title when nobody gave it one.
const madeUpTitle = (title: string) => !title || /^(untitled|microsoft word - )|\.(docx?|pages|odt|rtf|txt|pdf|indd|tex)$/i.test(title)

type Open = { kind: "epub"; book: ReaderBook; id: string } | { kind: "pdf"; title: string; id: string }

export default function YourBooksPage() {
  const { data: shared } = useCloudQuery(() => getCommunity().listSharedWithMe(), [], { collections: ["shares", "projects", "users", "blocks"] })
  const [books, setBooks] = useState<OwnBookView[] | null>(null)
  const [maxBytes, setMaxBytes] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [open, setOpen] = useState<Open | null>(null)
  const [removing, setRemoving] = useState<OwnBookView | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    listOwnBooks()
      .then((reply) => {
        setBooks(reply.books)
        setMaxBytes(reply.maxBytes)
      })
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : "Your books couldn’t be listed. Try again in a moment."))
  }, [])

  const add = async (file: File) => {
    const kind = /\.pdf$/i.test(file.name) || file.type === "application/pdf" ? "pdf" : /\.epub$/i.test(file.name) || file.type === "application/epub+zip" ? "epub" : null
    if (!kind) return notifyFailure(null, "Choose an EPUB or a PDF.")
    if (maxBytes > 0 && file.size > maxBytes) return notifyFailure(null, `${file.name} is ${formatBytes(file.size)}. This circle takes books up to ${formatBytes(maxBytes)}.`)
    setAdding(file.name)
    try {
      let made: Parameters<typeof addOwnBook>[1]
      if (kind === "epub") made = { text: await readEpub(file, nameOf(file)) }
      else {
        const details = await pdfDetails(file).catch(() => {
          throw new Error("That PDF couldn’t be opened. It may be damaged, or locked with a password.")
        })
        made = { title: madeUpTitle(details.title) ? nameOf(file) : details.title, author: details.author }
      }
      const book = await addOwnBook(file, made)
      setBooks((current) => [book, ...(current ?? [])])
      notifySuccess(`${book.title} is on your shelf.`)
    } catch (error) {
      notifyFailure(error, `Couldn’t add ${file.name}. Try again.`)
    } finally {
      setAdding(null)
    }
  }

  const read = async (book: OwnBookView) => {
    if (book.format === "pdf") return setOpen({ kind: "pdf", title: book.title, id: book.id })
    setOpening(book.id)
    try {
      setOpen({ kind: "epub", book: await ownBookText(book.id), id: book.id })
    } catch (error) {
      notifyFailure(error, `Couldn’t open ${book.title}. Try again.`)
    } finally {
      setOpening(null)
    }
  }

  const remove = async (book: OwnBookView) => {
    try {
      await deleteOwnBook(book.id)
      setBooks((current) => (current ?? []).filter((entry) => entry.id !== book.id))
    } catch (error) {
      notifyFailure(error, `Couldn’t remove ${book.title}. Try again.`)
    }
  }

  const pdfId = open?.kind === "pdf" ? open.id : null
  const loadPdf = useCallback(() => ownBookFile(pdfId ?? ""), [pdfId])

  return (
    <div>
      <PageHeader
        title="Library"
        description="Books of your own to read here: an EPUB or a PDF from your computer. Only you can see them."
        actions={
          <Button disabled={adding !== null || books === null} onClick={() => input.current?.click()}>
            <Upload />
            {adding ? "Adding…" : "Add a book"}
          </Button>
        }
      />
      <input
        ref={input}
        type="file"
        accept={OWN_BOOK_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void add(file)
        }}
      />
      <LibraryTabs sharedCount={shared?.length} />
      {problem ? (
        <p className="text-sm text-destructive-text">{problem}</p>
      ) : books === null ? null : books.length === 0 ? (
        <EmptyNote icon={<BookOpen className="h-6 w-6" />} title="Nothing on your shelf yet">
          Add an EPUB or a PDF you own, up to {formatBytes(maxBytes)}, and read it here, on any device you sign in on. Books locked to a shop’s own app (DRM) can’t be opened.
        </EmptyNote>
      ) : (
        <ul className="m-0 list-none border-t border-border p-0">
          {adding ? (
            <li className="flex min-h-16 items-center gap-4 border-b border-border px-1 py-3 text-sm text-muted-foreground">Adding {adding}…</li>
          ) : null}
          {books.map((book) => (
            <li key={book.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-1 py-3">
              <span className="rounded-md bg-overlay/[0.07] px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{book.format}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-serif text-[19px]">{book.title}</p>
                <p className="text-[13px] text-muted-foreground">
                  {book.author ? `${book.author} · ` : ""}
                  {book.format === "epub" ? `${book.words.toLocaleString()} words` : formatBytes(book.bytes)}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <Button variant="outline" disabled={opening === book.id} onClick={() => void read(book)}>
                  {book.format === "pdf" ? <FileText /> : <BookOpen />}
                  {opening === book.id ? "Opening…" : "Read"}
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Remove ${book.title}`} onClick={() => setRemoving(book)}>
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={removing !== null} onOpenChange={(isOpen) => !isOpen && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.title}?</AlertDialogTitle>
            <AlertDialogDescription>It comes off your shelf, and Ascrivia deletes its file. Your own copy on your computer isn’t touched.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (removing) void remove(removing)
                setRemoving(null)
              }}
            >
              Remove book
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {open?.kind === "epub" ? <EReader book={open.book} progressKey={`own:${open.id}`} onClose={() => setOpen(null)} /> : null}
      {open?.kind === "pdf" ? <PdfReader title={open.title} load={loadPdf} progressKey={`own:${open.id}`} onClose={() => setOpen(null)} /> : null}
    </div>
  )
}
