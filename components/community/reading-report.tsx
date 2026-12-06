"use client"

import { useMemo } from "react"
import { BookOpenCheck } from "lucide-react"
import { UserAvatar } from "@/components/community/user-avatar"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { ReadingReport as Report, ReadingReportReader } from "@/lib/community/api"
import { formatRelativeTime } from "@/lib/community/text"
import type { ReactionKind } from "@/lib/community/types"
import { cn } from "@/lib/utils"

const BUCKETS = 24

export const REACTION_STYLES: Record<ReactionKind, { label: string; dot: string }> = {
  loved: { label: "Loved", dot: "bg-primary" },
  laughed: { label: "Laughed", dot: "bg-ribbon-draft" },
  confused: { label: "Lost", dot: "bg-[#6a4a78] dark:bg-[#b994c9]" },
  slow: { label: "Dragging", dot: "bg-foreground/45" },
}

// Whether a reader got at least this far into a chapter. Reading on into a later chapter means
// they passed through this one.
const reached = (reader: ReadingReportReader, chapterIndex: number, order: string[], point: number) => {
  if ((reader.chapters[order[chapterIndex]] ?? 0) >= point) return true
  return order.slice(chapterIndex + 1).some((id) => (reader.chapters[id] ?? 0) > 0)
}

function ChapterStrip({ report, chapterIndex }: { report: Report; chapterIndex: number }) {
  const chapter = report.chapters[chapterIndex]
  const order = report.chapters.map((entry) => entry.id)
  const readers = report.readers
  const reactions = report.reactions.filter((entry) => entry.reaction.chapterId === chapter.id)
  const started = readers.filter((reader) => reached(reader, chapterIndex, order, 0.001)).length
  const finished = readers.filter((reader) => reached(reader, chapterIndex, order, 0.95)).length
  const buckets = Array.from({ length: BUCKETS }, (_, index) => {
    const point = (index + 0.5) / BUCKETS
    return readers.length === 0 ? 0 : readers.filter((reader) => reached(reader, chapterIndex, order, point)).length / readers.length
  })
  const counts = reactions.reduce<Partial<Record<ReactionKind, number>>>((all, entry) => {
    all[entry.reaction.kind] = (all[entry.reaction.kind] ?? 0) + 1
    return all
  }, {})
  const summary = [
    readers.length > 0 ? `${finished} of ${readers.length} finished` : null,
    started > finished ? `${started - finished} partway` : null,
    reactions.length > 0 ? `${reactions.length} ${reactions.length === 1 ? "reaction" : "reactions"}` : null,
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <li className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] font-semibold">{chapter.title}</span>
        <span className="shrink-0 text-[11px] text-muted-foreground">{summary || "Not read yet"}</span>
      </div>
      <div className="relative pt-2.5">
        {/* Where readers reacted, along the chapter. */}
        {reactions.map(({ reaction, author, position }) =>
          position === null ? null : (
            <span
              key={reaction.id}
              title={`${author.displayName}: ${REACTION_STYLES[reaction.kind].label.toLowerCase()} “${reaction.quote}”`}
              className={cn("absolute top-0 h-2 w-2 -translate-x-1/2 rounded-full ring-2 ring-card", REACTION_STYLES[reaction.kind].dot)}
              style={{ left: `${Math.min(98, Math.max(2, position * 100))}%` }}
            />
          ),
        )}
        {/* How many readers got this far: darker where more of them did. */}
        <div aria-hidden="true" className="flex h-2.5 overflow-hidden rounded-full bg-overlay/[0.07]">
          {buckets.map((share, index) => (
            <span key={index} className="h-full flex-1 bg-spine dark:bg-ribbon-final" style={{ opacity: share === 0 ? 0 : 0.18 + share * 0.82 }} />
          ))}
        </div>
      </div>
      {Object.keys(counts).length > 0 ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {(Object.keys(REACTION_STYLES) as ReactionKind[])
            .filter((kind) => counts[kind])
            .map((kind) => (
              <span key={kind} className="inline-flex items-center gap-1">
                <span className={cn("h-1.5 w-1.5 rounded-full", REACTION_STYLES[kind].dot)} aria-hidden="true" />
                {counts[kind]} {REACTION_STYLES[kind].label.toLowerCase()}
              </span>
            ))}
        </div>
      ) : null}
    </li>
  )
}

const whereNow = (report: Report, reader: ReadingReportReader) => {
  if (reader.finished) return "Finished"
  const index = report.chapters.findIndex((chapter) => chapter.id === reader.lastChapterId)
  if (index < 0) return "Just started"
  const fraction = reader.chapters[report.chapters[index].id] ?? 0
  return `${report.chapters[index].title} · ${Math.round(fraction * 100)}%`
}

// How the people you shared with are reading a shared manuscript: how far each got, and where they reacted.
export function ReadingReport({ projectId }: { projectId: string }) {
  const { data: report } = useCloudQuery(() => getCommunity().getReadingReport(projectId), [projectId], {
    collections: ["readingProgress", "readerReactions", "shares", "users", "projects"],
  })
  const quiet = useMemo(() => !report || (report.readers.length === 0 && report.reactions.length === 0), [report])

  if (!report) return null

  return (
    <section aria-labelledby="reading-report-title" className="space-y-3 rounded-xl bg-overlay/[0.035] p-3">
      <h3 id="reading-report-title" className="flex items-center gap-1.5 text-[13px] font-semibold">
        <BookOpenCheck className="h-3.5 w-3.5" aria-hidden="true" />
        How they’re reading
      </h3>
      {quiet ? (
        <p className="text-xs text-muted-foreground">
          When the people you shared with read, you’ll see how far each of them gets, and the words they loved, laughed at, got lost in or found slow.
        </p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {report.readers.map((reader) => (
              <li key={reader.reader.id} className="flex items-center gap-2 text-xs">
                <UserAvatar user={reader.reader} size="xs" />
                <span className="min-w-0 flex-1 truncate font-semibold">{reader.reader.displayName}</span>
                <span className="shrink-0 truncate text-muted-foreground">
                  {whereNow(report, reader)} · {formatRelativeTime(reader.updatedAt)}
                </span>
              </li>
            ))}
          </ul>
          <ol className="space-y-3 border-t border-border pt-3">
            {report.chapters.map((chapter, index) => (
              <ChapterStrip key={chapter.id} report={report} chapterIndex={index} />
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
