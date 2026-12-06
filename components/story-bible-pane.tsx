"use client"

import { useMemo, useState, type ReactNode } from "react"
import { BookCopy, MapPin, Package, Plus, Trash2, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  STORY_ENTITY_TYPE_LABELS,
  STORY_ENTITY_TYPE_VALUES,
  STORY_FACT_LABEL_MAX,
  STORY_FACT_VALUE_MAX,
  STORY_FACTS_MAX,
  type StoryEntity,
  type StoryEntityType,
  type StoryFact,
} from "@/lib/project-types"
import { listStoryEntities } from "@/lib/story-bible"
import { cn } from "@/lib/utils"

interface StoryBiblePaneProps {
  entities: Record<string, StoryEntity>
  selectedEntityId: string | null
  onSelectEntity: (id: string | null) => void
  onCreateEntity: (type: StoryEntityType) => void
  onUpdateEntity: (id: string, patch: Partial<StoryEntity>) => void
  onDeleteEntity: (id: string) => void
  // Sheets from the book's series bible (lib/cloud/series.ts), listed beside the book's own.
  seriesEntityIds?: ReadonlySet<string>
  // The series bible can only be read here: the book is a co-writer's, not theirs.
  seriesReadOnly?: boolean
  // Moves one of the book's own sheets into the series bible, when there's one to move it to.
  onMoveToSeries?: (id: string) => void
  // The series this book is in, above the sheets.
  header?: ReactNode
}

const TYPE_ICONS: Record<StoryEntityType, typeof Users> = {
  character: Users,
  location: MapPin,
  item: Package,
}

export function StoryBiblePane({
  entities,
  selectedEntityId,
  onSelectEntity,
  onCreateEntity,
  onUpdateEntity,
  onDeleteEntity,
  seriesEntityIds,
  seriesReadOnly = false,
  onMoveToSeries,
  header,
}: StoryBiblePaneProps) {
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<"all" | StoryEntityType>("all")
  const allEntities = useMemo(() => listStoryEntities(entities), [entities])
  const visibleEntities = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return allEntities.filter((entity) => {
      if (filter !== "all" && entity.type !== filter) return false
      if (!normalized) return true
      return [entity.name, ...entity.aliases, entity.summary].join(" ").toLowerCase().includes(normalized)
    })
  }, [allEntities, filter, query])
  const selected = selectedEntityId ? entities[selectedEntityId] ?? null : null
  const selectedInSeries = Boolean(selected && seriesEntityIds?.has(selected.id))
  const locked = selectedInSeries && seriesReadOnly
  const facts = selected?.facts ?? []
  const setFacts = (next: StoryFact[]) => selected && onUpdateEntity(selected.id, { facts: next })

  const panelClass =
    "rounded-xl border border-overlay/10 bg-overlay/10 text-foreground shadow-none transition-all focus-visible:ring-1 focus-visible:ring-primary/35"

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {header}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {STORY_ENTITY_TYPE_VALUES.map((type) => {
            const Icon = TYPE_ICONS[type]
            return (
              <Button key={type} type="button" size="sm" variant="outline" className="h-8" onClick={() => onCreateEntity(type)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {STORY_ENTITY_TYPE_LABELS[type]}
              </Button>
            )
          })}
        </div>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search the story bible"
          className={panelClass}
        />
        <div className="flex flex-wrap gap-1">
          {(["all", ...STORY_ENTITY_TYPE_VALUES] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={cn(
                "rounded-full px-2.5 py-1 text-[11px] uppercase tracking-[0.12em]",
                filter === value ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-overlay/5",
              )}
              onClick={() => setFilter(value)}
            >
              {value === "all" ? "All" : STORY_ENTITY_TYPE_LABELS[value]}
            </button>
          ))}
        </div>
      </div>

      <ScrollArea className="max-h-48 rounded-xl border border-overlay/10">
        <div className="p-2">
          {visibleEntities.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
              Add characters, locations, and items, then type @ in the manuscript to tag them.
            </p>
          ) : (
            visibleEntities.map((entity) => {
              const Icon = TYPE_ICONS[entity.type]
              return (
                <button
                  key={entity.id}
                  type="button"
                  className={cn(
                    "flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm",
                    selectedEntityId === entity.id ? "bg-primary/15" : "hover:bg-overlay/5",
                  )}
                  onClick={() => onSelectEntity(entity.id)}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{entity.name}</span>
                    <span className="block text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                      {STORY_ENTITY_TYPE_LABELS[entity.type]}
                      {seriesEntityIds?.has(entity.id) ? <span className="ml-1.5 rounded-full bg-primary/15 px-1.5 py-px text-[10px] text-primary">Series</span> : null}
                    </span>
                  </span>
                </button>
              )
            })
          )}
        </div>
      </ScrollArea>

      {selected ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {STORY_ENTITY_TYPE_LABELS[selected.type]} sheet{selectedInSeries ? ", from the series bible" : ""}
            </Label>
            {locked ? null : (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 text-destructive-text"
                onClick={() => onDeleteEntity(selected.id)}
                aria-label={selectedInSeries ? "Delete from the series bible" : "Delete entity"}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
          {locked ? <p className="text-xs text-muted-foreground">The series bible is shared by every book in the series. Only its author changes it.</p> : null}
          {!selectedInSeries && onMoveToSeries ? (
            <Button type="button" size="sm" variant="outline" className="h-8 w-full" onClick={() => onMoveToSeries(selected.id)}>
              <BookCopy className="mr-1.5 h-3.5 w-3.5" />
              Move to the series bible
            </Button>
          ) : null}
          <div className="space-y-1">
            <Label className="text-xs">Name</Label>
            <Input
              className={panelClass}
              disabled={locked}
              value={selected.name}
              onChange={(event) => onUpdateEntity(selected.id, { name: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Aliases</Label>
            <Input
              className={panelClass}
              disabled={locked}
              value={selected.aliases.join(", ")}
              placeholder="Optional nicknames, comma-separated"
              onChange={(event) =>
                onUpdateEntity(selected.id, {
                  aliases: event.target.value.split(",").map((entry) => entry.trim()).filter(Boolean),
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Summary</Label>
            <Textarea
              className={`min-h-[88px] ${panelClass}`}
              disabled={locked}
              value={selected.summary}
              placeholder="One-line reminder that pops up from manuscript tags"
              onChange={(event) => onUpdateEntity(selected.id, { summary: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Notes</Label>
            <Textarea
              className={`min-h-[120px] ${panelClass}`}
              disabled={locked}
              value={selected.notes}
              placeholder="Backstory, appearance, secrets..."
              onChange={(event) => onUpdateEntity(selected.id, { notes: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Facts</Label>
            {facts.map((fact, index) => (
              <div key={index} className="flex items-center gap-1.5">
                <Input
                  className={`h-8 w-[38%] ${panelClass}`}
                  disabled={locked}
                  value={fact.label}
                  maxLength={STORY_FACT_LABEL_MAX}
                  placeholder="Eyes"
                  aria-label="What the fact is about"
                  onChange={(event) => setFacts(facts.map((entry, at) => (at === index ? { ...entry, label: event.target.value } : entry)))}
                />
                <Input
                  className={`h-8 min-w-0 flex-1 ${panelClass}`}
                  disabled={locked}
                  value={fact.value}
                  maxLength={STORY_FACT_VALUE_MAX}
                  placeholder="Green"
                  aria-label="What's true"
                  onChange={(event) => setFacts(facts.map((entry, at) => (at === index ? { ...entry, value: event.target.value } : entry)))}
                />
                {locked ? null : (
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label="Remove this fact" onClick={() => setFacts(facts.filter((_, at) => at !== index))}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ))}
            {locked || facts.length >= STORY_FACTS_MAX ? null : (
              <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => setFacts([...facts, { label: "", value: "" }])}>
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add a fact
              </Button>
            )}
            <p className="text-[11px] text-muted-foreground">Things that should stay true, like Eyes: green or Born: 1842. A series' continuity check looks for sentences that say otherwise.</p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Select an entity or type @ while writing to keep the story bible one click away.
        </p>
      )}
    </div>
  )
}
