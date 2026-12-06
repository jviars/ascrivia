"use client"

// A book's readers, for its writer on the book page: followers over the last twelve weeks, and how many
// readers reached and finished each chapter. Counts only; nobody's name.

import { Users } from "lucide-react"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { BookReport } from "@/lib/community/api"

const shortDate = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })

// Followers week by week: one bar per week, the running total, newest on the right.
function FollowerWeeks({ weekly }: { weekly: BookReport["followers"]["weekly"] }) {
  const top = Math.max(1, ...weekly.map((entry) => entry.total))
  return (
    <figure className="m-0">
      <div className="flex h-16 items-end gap-[2px]" role="img" aria-label={`Followers each week, from ${weekly[0]?.total ?? 0} to ${weekly[weekly.length - 1]?.total ?? 0}`}>
        {weekly.map((entry) => (
          <div key={entry.week} className="group relative flex h-full flex-1 items-end" title={`Week of ${shortDate(entry.week)}: ${entry.total} ${entry.total === 1 ? "follower" : "followers"}`}>
            <div className="w-full rounded-t-[4px] bg-primary/80 transition-colors group-hover:bg-primary" style={{ height: `${Math.max(entry.total > 0 ? 6 : 2, (entry.total / top) * 100)}%` }} />
          </div>
        ))}
      </div>
      <figcaption className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span>{weekly[0] ? shortDate(weekly[0].week) : ""}</span>
        <span>This week</span>
      </figcaption>
    </figure>
  )
}

function ChapterReads({ report }: { report: BookReport }) {
  const top = Math.max(1, ...report.chapters.map((chapter) => chapter.reached))
  if (report.readers === 0) {
    return <p className="text-sm text-muted-foreground">No signed-in readers have opened it yet. Counts start with the next one.</p>
  }
  return (
    <div>
      <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-[2px] bg-primary/25" aria-hidden="true" />
          Opened
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-[2px] bg-primary" aria-hidden="true" />
          Finished
        </span>
      </p>
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Readers who opened and finished each chapter</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Chapter</th>
            <th scope="col">Opened and finished</th>
          </tr>
        </thead>
        <tbody>
          {report.chapters.map((chapter, index) => (
            <tr key={chapter.id} className="border-t border-border/70">
              <th scope="row" className="w-[40%] max-w-0 truncate py-2 pr-3 text-left font-normal">
                <span className="mr-2 tabular-nums text-muted-foreground">{index + 1}</span>
                {chapter.title}
              </th>
              <td className="py-2">
                <div className="flex items-center gap-2.5">
                  <div className="relative h-2.5 flex-1" title={`${chapter.reached} opened, ${chapter.finished} finished`}>
                    <div className="absolute inset-y-0 left-0 rounded-r-[4px] bg-primary/25" style={{ width: `${(chapter.reached / top) * 100}%` }} />
                    <div className="absolute inset-y-0 left-0 rounded-r-[4px] bg-primary" style={{ width: `${(chapter.finished / top) * 100}%` }} />
                  </div>
                  <span className="w-[4.5rem] shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">
                    {chapter.reached} · {chapter.finished}
                  </span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function BookReadersPanel({ workId, followerCount }: { workId: string; followerCount: number }) {
  const { data: report, error } = useCloudQuery(() => getCommunity().getBookReport(workId), [workId], {
    collections: ["follows", "bookReads", "published"],
  })
  return (
    <section aria-labelledby="readers-title" className="flex flex-col gap-4 rounded-[20px] border border-border/80 bg-card p-5 sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="readers-title" className="font-serif text-3xl font-medium">
          Your readers
        </h2>
        <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <Users className="h-4 w-4" aria-hidden="true" />
          {followerCount.toLocaleString()} following
        </span>
      </div>
      {error ? (
        <p className="text-sm text-destructive-text">{error.message}</p>
      ) : report ? (
        <>
          <div>
            <p className="mb-2 text-sm">
              <span className="font-semibold">{report.followers.total.toLocaleString()}</span> following the book
              {report.followers.byName > 0 ? `, ${report.followers.byName.toLocaleString()} following you` : ""}.
            </p>
            {report.followers.total > 0 ? (
              <FollowerWeeks weekly={report.followers.weekly} />
            ) : (
              <p className="text-sm text-muted-foreground">Readers follow it from this page, and see your new chapters on their Following shelf.</p>
            )}
          </div>
          <div>
            <p className="mb-2 text-sm">
              <span className="font-semibold">{report.readers.toLocaleString()}</span> {report.readers === 1 ? "reader has" : "readers have"} opened it.
            </p>
            <ChapterReads report={report} />
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
    </section>
  )
}
