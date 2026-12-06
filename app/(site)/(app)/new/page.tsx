"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowRight } from "lucide-react"
import { useSignedInUser } from "@/components/account/session-provider"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { BookCover, COVER_COLORS, StatusRibbon } from "@/components/lamplight"
import { Button } from "@/components/ui/button"
import { getProjectStore } from "@/lib/cloud/client"
import { notifyFailure } from "@/lib/notify"
import { STARTERS, buildStarterProject, type StarterKind } from "@/lib/project-starters"
import { DAILY_WORD_GOALS } from "@/lib/user-preferences"
import { cn } from "@/lib/utils"

const KIND_COVERS: Record<StarterKind, string> = {
  novel: COVER_COLORS[0],
  stories: COVER_COLORS[1],
  essays: COVER_COLORS[2],
  screenplay: COVER_COLORS[3],
  poems: COVER_COLORS[4],
  blank: COVER_COLORS[7],
}

// What the binder will hold, as a quick preview: [label, depth, is a folder].
const PREVIEW: Record<StarterKind, [string, number, boolean][]> = {
  novel: [["Part One", 0, true], ["Chapter 1", 1, true], ["Scene 1", 2, false], ["Notes", 0, true], ["Research", 0, true]],
  stories: [["Story one", 0, true], ["Opening", 1, false], ["Story two", 0, true], ["Opening", 1, false], ["Ideas drawer", 0, true]],
  essays: [["First essay", 0, false], ["Research", 0, true], ["Sources", 1, false], ["Quotes", 1, false]],
  screenplay: [["Act One", 0, true], ["Opening image", 1, false], ["Act Two", 0, true], ["Act Three", 0, true]],
  poems: [["Untitled poem", 0, false], ["Fragments", 0, true], ["Lines", 1, false]],
  blank: [["A blank page", 0, false]],
}

export default function NewProjectPage() {
  const user = useSignedInUser()
  const router = useRouter()
  const { dailyWordGoal, setDailyWordGoal } = useAppearance()
  const [kind, setKind] = useState<StarterKind>("novel")
  const [title, setTitle] = useState("")
  const [busy, setBusy] = useState(false)
  const starter = STARTERS.find((entry) => entry.id === kind) ?? STARTERS[0]
  const name = title.trim() || "Untitled"

  const create = async () => {
    setBusy(true)
    try {
      const store = getProjectStore()
      const record = await store.create(name)
      await store.save(record.id, buildStarterProject(kind, name), { baseRevision: record.revision })
      router.push(`/write/${record.id}`)
    } catch (caught) {
      notifyFailure(caught, "Could not start that project.")
      setBusy(false)
    }
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <Link href="/home" className="text-xl" aria-label="Back to your desk">
          <AscriviaWordmark markClassName="h-7 w-7" />
        </Link>
        <Button variant="ghost" asChild>
          <Link href="/projects">Import a project instead</Link>
        </Button>
      </header>

      <main className="mx-auto flex max-w-[1200px] flex-wrap items-start gap-10 px-5 pb-16 pt-4 sm:px-8">
        <form
          className="flex min-w-0 flex-[1.4_1_520px] flex-col gap-8"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void create()
          }}
        >
          <div>
            <div className="text-sm font-semibold text-primary">Welcome, {user.displayName.split(" ")[0]}</div>
            <h1 className="mt-1.5 font-serif text-[2.6rem] font-medium leading-[1.05] tracking-[-0.02em] sm:text-[3.25rem]">What are you working on?</h1>
            <p className="mt-2.5 max-w-xl text-[17px] text-foreground/80">
              Pick the nearest thing. We’ll lay out the desk to match, and you can move anything around later.
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              Already writing it in Scrivener?{" "}
              <Link href="/projects" className="font-semibold text-foreground underline-offset-2 hover:underline">
                Bring the project in
              </Link>{" "}
              from Your projects → Import.
            </p>
          </div>

          <fieldset className="m-0 border-0 p-0">
            <legend className="sr-only">Kind of project</legend>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
              {STARTERS.map((entry) => (
                <label
                  key={entry.id}
                  className={cn(
                    "flex min-h-[112px] cursor-pointer flex-col items-start gap-1.5 rounded-2xl bg-card p-4 transition-shadow focus-within:ring-2 focus-within:ring-ring",
                    kind === entry.id
                      ? "shadow-[0_0_0_2px_hsl(var(--spine)),0_10px_24px_-16px_rgb(40_25_10/0.5)] dark:shadow-[0_0_0_2px_hsl(var(--ribbon-final))]"
                      : "shadow-[0_0_0_1px_hsl(var(--border))] hover:shadow-[0_0_0_1px_hsl(var(--input))]",
                  )}
                >
                  <input type="radio" name="kind" value={entry.id} checked={kind === entry.id} onChange={() => setKind(entry.id)} className="sr-only" />
                  <BookCover size="xs" color={KIND_COVERS[entry.id]} />
                  <span className="font-semibold">{entry.label}</span>
                  <span className="text-[13px] text-muted-foreground">{entry.note}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="flex flex-col gap-2 font-semibold">
            What should we call it?
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Untitled is fine for now"
              maxLength={120}
              className="min-h-[60px] rounded-2xl border border-input bg-card px-[18px] font-serif text-[26px] font-normal outline-none transition-shadow placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>

          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-1 p-0 font-semibold">A gentle daily goal</legend>
            <p className="mb-3 text-sm text-muted-foreground">Small is good. Small every day is how books get finished. This covers all your projects.</p>
            <div role="radiogroup" aria-label="Daily goal" className="flex flex-wrap gap-2">
              {DAILY_WORD_GOALS.filter((goal) => goal === 0 || goal <= 1000).map((goal) => (
                <button
                  key={goal}
                  type="button"
                  role="radio"
                  aria-checked={dailyWordGoal === goal}
                  onClick={() => setDailyWordGoal(goal)}
                  className={cn(
                    "min-h-11 rounded-full px-[18px] font-semibold transition-colors",
                    dailyWordGoal === goal ? "bg-spine text-spine-foreground dark:bg-ribbon-final dark:text-background" : "bg-card shadow-[inset_0_0_0_1px_hsl(var(--input))] hover:bg-secondary",
                  )}
                >
                  {goal === 0 ? "No goal yet" : `${goal.toLocaleString()} words`}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? "Laying out your desk…" : "Open my desk"}
              {busy ? null : <ArrowRight />}
            </Button>
            <span className="text-sm text-muted-foreground">Private to you until you decide otherwise.</span>
          </div>
        </form>

        <aside aria-label="What your binder will look like" className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5 rounded-[22px] bg-secondary p-6 shadow-[inset_0_0_0_1px_hsl(var(--border))]">
          <div className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">Your binder will start like this</div>
          <div className="rounded-2xl bg-background p-5 shadow-[0_0_0_1px_hsl(var(--border))]">
            <div className="mb-3.5 truncate font-serif text-2xl leading-tight">{name}</div>
            <ul className="m-0 list-none p-0">
              {PREVIEW[kind].map(([label, depth, isFolder], index) => (
                <li
                  key={`${label}-${index}`}
                  className={cn("flex min-h-8 items-center gap-2 text-sm", isFolder && depth === 0 && "font-serif italic text-muted-foreground")}
                  style={{ paddingLeft: depth * 14 }}
                >
                  {isFolder ? null : <StatusRibbon status={index === 0 || (depth > 0 && index < 3) ? "draft" : "to-do"} />}
                  {label}
                </li>
              ))}
            </ul>
          </div>
          <p className="m-0 text-sm text-foreground/80">{starter.tip}</p>
        </aside>
      </main>
    </div>
  )
}
