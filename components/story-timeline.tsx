"use client"

// The story's timeline (Plan → Timeline): the manuscript's scenes laid out by when they happen in the story
// rather than where they sit in the binder, a column a day, so flashbacks and threads told side by side can
// be seen in the order they happen. Each card says where it comes in the story and in the book, marked when
// the two differ. Scenes not placed yet wait in a row below, each a tap away from a day. When a scene happens
// is kept with it (DocumentData.storyTime, lib/project-types.ts).

import { useMemo, useState } from "react"
import { CalendarClock, Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { DocumentData, StoryTime, TreeNode } from "@/lib/project-types"
import { cn } from "@/lib/utils"

interface StoryTimelineProps {
  treeData: TreeNode[]
  documents: Record<string, DocumentData>
  selectedNode: string | null
  onNodeSelect: (id: string) => void
  onDocumentUpdate: (id: string, data: Partial<DocumentData>) => void
  onOpenDocument: (id: string) => void
}

interface Scene {
  node: TreeNode
  document: DocumentData
  // Where it comes in the book, from 1.
  book: number
}

// Pages of the story itself: not notes, research, or the front and back matter.
const LEFT_OUT = new Set(["notes", "research", "front-matter", "back-matter"])

export function storyScenes(tree: TreeNode[], documents: Record<string, DocumentData>): Scene[] {
  const scenes: Scene[] = []
  const walk = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.sectionType && LEFT_OUT.has(node.sectionType)) continue
      const document = documents[node.id]
      if (node.type === "document" && document && !document.research) scenes.push({ node, document, book: scenes.length + 1 })
      if (node.children) walk(node.children)
    }
  }
  walk(tree)
  return scenes
}

/** The placed scenes in the order they happen: by day, then time (a time that day comes after the timed ones), then the book. */
export function storyOrder(scenes: Scene[]): Scene[] {
  return scenes
    .filter((scene) => scene.document.storyTime)
    .sort((left, right) => {
      const a = left.document.storyTime as StoryTime
      const b = right.document.storyTime as StoryTime
      return a.day - b.day || (a.time || "99:99").localeCompare(b.time || "99:99") || left.book - right.book
    })
}

export const dayName = (day: number) => (day >= 1 ? `Day ${day}` : `${1 - day} ${day === 0 ? "day" : "days"} before Day 1`)

const timeName = (time: string) => {
  if (!time) return "Some time that day"
  const [hours, minutes] = time.split(":").map(Number)
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
}

// When a scene happens: a placed scene changes as it's edited; one not placed yet goes on the day chosen.
function WhenEditor({ value, suggestedDay, onChange }: { value: StoryTime | undefined; suggestedDay: number; onChange: (next: StoryTime | undefined) => void }) {
  const [draft, setDraft] = useState<StoryTime>(value ?? { day: suggestedDay, time: "", label: "" })
  const current = value ?? draft
  const set = (change: Partial<StoryTime>) => {
    const next = { ...current, ...change }
    if (value) onChange(next)
    else setDraft(next)
  }
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Day in the story</span>
        <div className="flex items-center gap-1.5">
          <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label="A day earlier" onClick={() => set({ day: current.day - 1 })}>
            <Minus className="h-3.5 w-3.5" />
          </Button>
          <Input
            type="number"
            inputMode="numeric"
            aria-label="Day in the story"
            className="h-8 w-20 text-center tabular-nums"
            value={current.day}
            onChange={(event) => {
              const day = Math.round(Number(event.target.value))
              if (Number.isFinite(day)) set({ day })
            }}
          />
          <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label="A day later" onClick={() => set({ day: current.day + 1 })}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
        <span className="text-[11px] text-muted-foreground">Day 1 is the story&apos;s first. 0 or less is before it, for a flashback.</span>
      </div>
      <label className="grid gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Time, if it matters</span>
        <Input type="time" className="h-8 w-36" value={current.time} onChange={(event) => set({ time: event.target.value })} />
      </label>
      <label className="grid gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">What you call that moment</span>
        <Input className="h-8" maxLength={80} placeholder="Midsummer’s Eve" value={current.label} onChange={(event) => set({ label: event.target.value })} />
      </label>
      {value ? (
        <Button type="button" variant="ghost" size="sm" className="justify-self-start px-2 text-muted-foreground" onClick={() => onChange(undefined)}>
          Take it off the timeline
        </Button>
      ) : (
        <Button type="button" size="sm" className="justify-self-start" onClick={() => onChange(current)}>
          Put it on {dayName(current.day)}
        </Button>
      )}
    </div>
  )
}

export function StoryTimeline({ treeData, documents, selectedNode, onNodeSelect, onDocumentUpdate, onOpenDocument }: StoryTimelineProps) {
  const scenes = useMemo(() => storyScenes(treeData, documents), [treeData, documents])
  const ordered = useMemo(() => storyOrder(scenes), [scenes])
  const days = useMemo(() => {
    const groups: { day: number; scenes: Scene[] }[] = []
    for (const scene of ordered) {
      const day = (scene.document.storyTime as StoryTime).day
      const last = groups.at(-1)
      if (last?.day === day) last.scenes.push(scene)
      else groups.push({ day, scenes: [scene] })
    }
    return groups
  }, [ordered])
  const storyPlace = useMemo(() => new Map(ordered.map((scene, index) => [scene.node.id, index + 1])), [ordered])
  // Places a scene once it's placed, so the book's numbers count placed scenes only and compare like with like.
  const bookPlace = useMemo(
    () => new Map([...ordered].sort((left, right) => left.book - right.book).map((scene, index) => [scene.node.id, index + 1])),
    [ordered],
  )
  const waiting = scenes.filter((scene) => !scene.document.storyTime)
  const lastDay = days.at(-1)?.day ?? 1
  const [editing, setEditing] = useState<string | null>(null)

  const setWhen = (id: string, storyTime: StoryTime | undefined) => onDocumentUpdate(id, { storyTime })

  if (scenes.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center p-8 text-center text-muted-foreground">
        <h3 className="mb-2 text-lg font-medium text-foreground">No scenes yet</h3>
        <p className="max-w-sm text-sm">Write a scene or two, then come back to set out when each one happens in the story.</p>
      </div>
    )
  }

  const card = (scene: Scene) => {
    const when = scene.document.storyTime as StoryTime
    const story = storyPlace.get(scene.node.id) ?? 0
    const book = bookPlace.get(scene.node.id) ?? 0
    return (
      <li key={scene.node.id}>
        <div
          className={cn(
            "relative rounded-md bg-paper px-3.5 pb-3 pt-3 text-paper-foreground shadow-[0_1px_0_rgb(60_40_20/0.06),0_4px_12px_-8px_rgb(60_40_20/0.3)]",
            selectedNode === scene.node.id && "ring-2 ring-primary",
          )}
          onClick={() => onNodeSelect(scene.node.id)}
          onDoubleClick={() => onOpenDocument(scene.node.id)}
          data-timeline-id={scene.node.id}
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{timeName(when.time)}</p>
          <h3 className="mt-1 text-[14.5px] font-semibold leading-snug">{scene.node.label}</h3>
          {when.label ? <p className="mt-0.5 font-serif text-[13px] italic text-muted-foreground">{when.label}</p> : null}
          {scene.document.synopsis ? <p className="mt-1.5 line-clamp-3 text-[13px] leading-snug text-muted-foreground">{scene.document.synopsis}</p> : null}
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
            <span
              className={cn(story !== book ? "font-semibold text-primary" : "text-muted-foreground")}
              title={story !== book ? "It comes at a different place in the book than in the story" : undefined}
            >
              {story === book ? `${ordinal(story)} in the story and the book` : `${ordinal(story)} in the story, ${ordinal(book)} in the book`}
            </span>
            <Popover open={editing === scene.node.id} onOpenChange={(open) => setEditing(open ? scene.node.id : null)}>
              <PopoverTrigger asChild>
                <button type="button" className="rounded px-1.5 py-0.5 font-medium text-muted-foreground hover:bg-overlay/5 hover:text-foreground" onClick={(event) => event.stopPropagation()}>
                  Change
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72" onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
                <WhenEditor
                  value={when}
                  suggestedDay={when.day}
                  onChange={(next) => {
                    setWhen(scene.node.id, next)
                    if (!next) setEditing(null)
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>
      </li>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-6 pb-2 pt-3">
        <h2 className="font-serif text-xl font-medium">Timeline</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Your scenes in the order they happen in the story. Double-click one to open it.
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">
        {days.length === 0 ? (
          <p className="mt-6 max-w-md text-sm text-muted-foreground">
            Nothing is on the timeline yet. Put a scene on a day from the row below, and the rest of the story lines up around it.
          </p>
        ) : (
          <ol className="flex min-w-max items-start gap-4 pt-2" aria-label="The story, day by day">
            {days.map((group, index) => {
              const gap = index > 0 ? group.day - days[index - 1].day : 0
              const labels = [...new Set(group.scenes.map((scene) => scene.document.storyTime?.label).filter(Boolean))]
              return (
                <li key={group.day} className="flex items-start gap-4">
                  {gap > 1 ? (
                    <span className="mt-1 self-start whitespace-nowrap rounded-full border border-dashed border-border px-2.5 py-1 text-[11.5px] text-muted-foreground">
                      {gap - 1 === 1 ? "A day passes" : `${gap - 1} days pass`}
                    </span>
                  ) : null}
                  <section className="w-64 shrink-0" aria-label={dayName(group.day)}>
                    <header className="mb-2 border-b border-primary/30 pb-1.5">
                      <h3 className="font-serif text-[17px] font-medium">{dayName(group.day)}</h3>
                      {labels.length > 0 ? <p className="truncate text-[12.5px] text-muted-foreground">{labels.join(" · ")}</p> : null}
                    </header>
                    <ol className="grid gap-2.5">{group.scenes.map(card)}</ol>
                  </section>
                </li>
              )
            })}
          </ol>
        )}

        {waiting.length > 0 ? (
          <section className="mt-8" aria-label="Not on the timeline yet">
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Not on the timeline yet · {waiting.length}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {waiting.map((scene) => (
                <li key={scene.node.id}>
                  <Popover open={editing === scene.node.id} onOpenChange={(open) => setEditing(open ? scene.node.id : null)}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-[13px] hover:border-primary/50"
                        title={`${ordinal(scene.book)} in the book`}
                      >
                        <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                        {scene.node.label}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-72">
                      <WhenEditor
                        value={undefined}
                        suggestedDay={lastDay}
                        onChange={(next) => {
                          setWhen(scene.node.id, next)
                          setEditing(null)
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  )
}

const ordinal = (value: number) => {
  const tens = value % 100
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[value % 10] ?? "th"
  return `${value}${suffix}`
}
