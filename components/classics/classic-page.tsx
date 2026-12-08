"use client"

// A classic's page: the book, where its edition comes from, and the reader. The text is a static file
// (lib/classics), fetched when the reader opens it; where the reader got to stays on their device and,
// signed in, in their Library (components/library/use-library-place.ts). ?read=1 opens the reader.

import { useEffect, useRef, useState } from "react"
import { BookOpen, ExternalLink } from "lucide-react"
import { ClassicCover } from "@/components/classics/classic-card"
import { Panel } from "@/components/community/community-shell"
import { EReader } from "@/components/e-reader"
import { openOnArrival, useLibraryPlace } from "@/components/library/use-library-place"
import { Button } from "@/components/ui/button"
import { classicBookUrl, type ClassicDetails, type ClassicSummary } from "@/lib/classics/catalog"
import { notifyFailure } from "@/lib/notify"
import type { ReaderBook } from "@/lib/reader-book"
import { cn } from "@/lib/utils"

// Long collections (Whitman's poems, O. Henry's stories) list this many entries until asked for the rest.
const CONTENTS_AT_FIRST = 40

const minutes = (words: number) => Math.max(1, Math.round(words / 230))

const readingTime = (words: number) => {
  const total = minutes(words)
  if (total < 60) return `about ${total} minutes`
  const hours = Math.round(total / 60)
  return hours === 1 ? "about an hour" : `about ${hours} hours`
}

export function ClassicPage({ classic, details }: { classic: ClassicSummary; details: ClassicDetails }) {
  const [book, setBook] = useState<ReaderBook | null>(null)
  const [opening, setOpening] = useState(false)
  const [reading, setReading] = useState(false)
  const [allContents, setAllContents] = useState(false)
  const library = useLibraryPlace(`classic:${classic.id}`)
  const startedRef = useRef(false)

  const startReading = async () => {
    if (book) {
      setReading(true)
      return
    }
    setOpening(true)
    try {
      const response = await fetch(classicBookUrl(classic))
      if (!response.ok) throw new Error(`The book answered ${response.status}`)
      setBook((await response.json()) as ReaderBook)
      setReading(true)
    } catch {
      notifyFailure(null, `Couldn't open ${classic.title}. Check your connection and try again.`)
    } finally {
      setOpening(false)
    }
  }

  // "Continue reading" in the Library comes here with ?read=1.
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    if (openOnArrival()) void startReading()
  })

  const contents = allContents ? details.contents : details.contents.slice(0, CONTENTS_AT_FIRST)
  const chapterWord = classic.chapterCount === 1 ? "chapter" : "chapters"

  return (
    <>
      <div className="space-y-12">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 pt-4 md:grid-cols-[18rem_minmax(0,1fr)] lg:gap-14">
          <div className="mx-auto w-52 md:w-full">
            <ClassicCover classic={classic} sizes="(min-width: 768px) 288px, 208px" priority />
          </div>
          <div className="space-y-5">
            <div>
              <span className="mb-3 inline-block rounded-full bg-overlay/[0.07] px-3 py-1 text-xs font-semibold">
                Classic{classic.published ? ` · first published ${classic.published}` : ""}
              </span>
              <h1 className="font-serif text-[2.75rem] font-medium leading-[1.02] tracking-[-0.02em] sm:text-[4rem]">{classic.title}</h1>
              <p className="mt-3 text-base">
                by <span className="font-semibold">{classic.author}</span>
                {details.translator ? <span className="text-muted-foreground"> · translated by {details.translator}</span> : null}
              </p>
            </div>
            {classic.blurb ? <p className="max-w-2xl font-serif text-[21px] leading-relaxed text-foreground/85">{classic.blurb}</p> : null}
            <div className="flex flex-wrap gap-1.5">
              {classic.genres.map((genre) => (
                <span key={genre} className="rounded-full bg-overlay/[0.07] px-3 py-1 text-[13px] font-semibold">
                  {genre}
                </span>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {classic.chapterCount} {chapterWord} · {classic.wordCount.toLocaleString()} words · {readingTime(classic.wordCount)}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={opening} onClick={() => void startReading()}>
                <BookOpen />
                {opening ? "Opening…" : library.entry?.fraction ? "Continue reading" : "Start reading"}
              </Button>
              <span className="text-sm text-muted-foreground">Free to read, no account needed.</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <section aria-labelledby="contents-title" className="min-w-0">
            <h2 id="contents-title" className="mb-3 font-serif text-3xl font-medium">
              Contents
            </h2>
            <ol className="m-0 list-none border-t border-border p-0">
              {contents.map((entry) => (
                <li key={entry.id} className="border-b border-border">
                  <button
                    type="button"
                    onClick={() => void startReading()}
                    className={cn(
                      "flex w-full items-baseline gap-4 rounded-lg px-3 py-3 text-left transition-colors hover:bg-card",
                      entry.depth > 0 && "pl-8",
                    )}
                  >
                    <span className={cn("flex-1 font-serif text-[19px]", entry.wordCount === 0 && "font-semibold")}>{entry.title}</span>
                    {entry.wordCount > 0 ? <span className="shrink-0 text-[13px] text-muted-foreground">{minutes(entry.wordCount)} min</span> : null}
                  </button>
                </li>
              ))}
            </ol>
            {contents.length < details.contents.length ? (
              <Button variant="outline" className="mt-5" onClick={() => setAllContents(true)}>
                Show all {details.contents.length} entries
              </Button>
            ) : null}
          </section>

          <Panel>
            <h2 className="mb-4 font-serif text-3xl font-medium">About this book</h2>
            {details.description.length > 0 ? (
              <div className="space-y-3 font-serif text-[17px] leading-relaxed text-foreground/90">
                {details.description.map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            ) : null}
            <h3 className="mb-2 mt-7 text-sm font-semibold">About this edition</h3>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>
                This edition comes from Standard Ebooks, whose volunteers carefully proofread public-domain books and give their own work to the public domain too. The book is in
                the public domain in the US, and wherever copyright ends 70 years after its author’s death, so you’re free to read, copy and share it.
              </p>
              {classic.cover && details.coverCredit ? <p>{details.coverCredit.replace(/^The cover page is adapted/, "The cover is adapted")}</p> : null}
              {details.source ? (
                <p>
                  <a href={details.source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline">
                    See it on Standard Ebooks
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </p>
              ) : null}
            </div>
          </Panel>
        </div>
      </div>
      {/* Outside the spaced column above, whose margins would push the full-screen reader down. */}
      {reading && book ? <EReader book={book} progressKey={`classic:${classic.id}`} library={library} onClose={() => setReading(false)} /> : null}
    </>
  )
}
