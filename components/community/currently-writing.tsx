import { Feather } from "lucide-react"
import type { CurrentlyWriting } from "@/lib/community/api"
import { formatRelativeTime } from "@/lib/community/text"
import { cn } from "@/lib/utils"

// What someone is working on: title, genre, and progress. Never a word of the text itself.
export function CurrentlyWritingCard({
  writing,
  className,
  accent,
  showLabel = true,
}: {
  writing: CurrentlyWriting
  className?: string
  accent?: string
  // Off where the surrounding block already says "Currently writing".
  showLabel?: boolean
}) {
  const percent = writing.target > 0 ? Math.min(100, Math.round((writing.words / writing.target) * 100)) : 0
  return (
    <div className={cn("rounded-xl bg-[color-mix(in_srgb,currentColor_6%,transparent)] p-3.5", className)}>
      {showLabel ? (
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] opacity-70">
          <Feather className="h-3.5 w-3.5" />
          Currently writing
        </div>
      ) : null}
      <p className="truncate font-serif text-lg font-medium">{writing.title}</p>
      <p className="text-xs opacity-70">
        {writing.genre ? `${writing.genre} · ` : ""}
        {writing.words.toLocaleString()} of {writing.target.toLocaleString()} words · {formatRelativeTime(writing.updatedAt)}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)" }} role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Progress toward word target">
        <div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: accent ?? "hsl(var(--primary))" }} />
      </div>
    </div>
  )
}
