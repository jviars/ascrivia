import { Feather } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatHours, typedShare, type WritingRecordSummary } from "@/lib/writing-record"

const formatDay = (dayKey: string) =>
  new Date(`${dayKey}T12:00:00Z`).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })

const percent = (share: number) => {
  const value = share * 100
  return value > 99 && value < 100 ? ">99" : value < 1 && value > 0 ? "<1" : String(Math.round(value))
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <div className="font-serif text-[1.9rem] font-medium leading-none tabular-nums">{value}</div>
      <div className="mt-1.5 text-[13px] text-muted-foreground">{label}</div>
    </div>
  )
}

// How a book came to be written, from the editor's own record: days, sittings, hours, and how much
// was typed here. Shown on a published book when its writer chooses, and previewed before that.
export function WritingRecordPanel({ summary, className }: { summary: WritingRecordSummary; className?: string }) {
  const share = typedShare(summary)
  const span =
    summary.firstDay && summary.lastDay && summary.firstDay !== summary.lastDay
      ? `between ${formatDay(summary.firstDay)} and ${formatDay(summary.lastDay)}`
      : summary.firstDay
        ? `on ${formatDay(summary.firstDay)}`
        : ""

  return (
    <section aria-labelledby="writing-record-title" className={cn("rounded-[20px] bg-card p-6 shadow-[0_0_0_1px_hsl(var(--border))]", className)}>
      <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <Feather className="h-3.5 w-3.5" aria-hidden="true" />
        Written in Ascrivia
      </div>
      <h2 id="writing-record-title" className="font-serif text-[1.7rem] font-medium leading-tight">
        How this book was written
      </h2>
      <div className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-4">
        <Figure value={summary.daysWritten.toLocaleString()} label={summary.daysWritten === 1 ? "day of writing" : "days of writing"} />
        <Figure value={summary.sessions.toLocaleString()} label={summary.sessions === 1 ? "sitting" : "sittings"} />
        <Figure value={formatHours(summary.minutes).split(" ")[0]} label={formatHours(summary.minutes).split(" ")[1] ?? "hours"} />
        {share !== null ? <Figure value={`${percent(share)}%`} label="typed here" /> : null}
      </div>
      <p className="mt-5 text-[15px] leading-relaxed text-foreground/85">
        {span ? `Written ${span}. ` : ""}
        {share !== null
          ? `Of the ${(summary.typedWords + summary.broughtInWords).toLocaleString()} words added${summary.recordSince && summary.recordSince !== summary.firstDay ? ` since ${formatDay(summary.recordSince)}` : ""}, ${percent(share)}% were typed in Ascrivia and ${percent(1 - share)}% were pasted or brought in.`
          : ""}
        {summary.earlierWords > 0 ? ` ${summary.earlierWords.toLocaleString()} more were written before this record began.` : ""}
      </p>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        Kept by Ascrivia’s editor while the book was written. It counts days, sittings and words, never the text, and shows how the
        work happened rather than proving who did it.
      </p>
    </section>
  )
}
