"use client"

// The series bible beside a book's own (lib/cloud/series.ts). Edits show at once and are saved a sheet at
// a time a moment after typing stops; the series' own record is never part of the book's saves.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getProjectStore } from "@/lib/cloud/client"
import type { SeriesView } from "@/lib/cloud/series"
import { notifyFailure } from "@/lib/notify"
import type { StoryEntity } from "@/lib/project-types"

const SAVE_AFTER_MS = 700

export interface SeriesBible {
  series: SeriesView | null
  // The series' sheets, with edits not yet saved.
  entities: Record<string, StoryEntity>
  canEdit: boolean
  update: (id: string, patch: Partial<StoryEntity>) => void
  // Puts a sheet into the series bible now, for moving one from the book.
  add: (entity: StoryEntity) => Promise<boolean>
  remove: (id: string) => void
  reload: () => void
}

export function useSeriesBible(projectId: string, enabled = true): SeriesBible {
  const { data, reload } = useCloudQuery(() => getProjectStore().getSeriesFor(projectId), [projectId], { collections: ["series"], enabled })
  const series = data ?? null
  // Sheets changed here and not yet saved; null for one taken out.
  const [local, setLocal] = useState<Record<string, StoryEntity | null>>({})
  const timers = useRef(new Map<string, number>())
  const pending = useRef(new Map<string, StoryEntity>())
  const seriesId = series?.id ?? null

  const entities = useMemo(() => {
    const merged: Record<string, StoryEntity> = { ...(series?.entities ?? {}) }
    for (const [id, entity] of Object.entries(local)) {
      if (entity === null) delete merged[id]
      else merged[id] = entity
    }
    return merged
  }, [series, local])

  // Once the series says what this device changed, the local copy can go, unless it holds a fact row
  // still being filled in, which the server leaves out until it says something.
  useEffect(() => {
    if (!series) return
    const blankFact = (entity: StoryEntity) => (entity.facts ?? []).some((fact) => !fact.label.trim() && !fact.value.trim())
    setLocal((current) => {
      let changed = false
      const next = { ...current }
      for (const [id, entity] of Object.entries(current)) {
        const saved = series.entities[id]
        if ((entity === null && !saved) || (entity && saved && saved.updatedAt >= entity.updatedAt && !pending.current.has(id) && !blankFact(entity))) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [series])

  const send = useCallback(
    async (id: string) => {
      const entity = pending.current.get(id)
      timers.current.delete(id)
      if (!entity || !seriesId) return
      pending.current.delete(id)
      try {
        await getProjectStore().saveSeriesEntity(seriesId, entity)
      } catch (caught) {
        notifyFailure(caught)
      }
    },
    [seriesId],
  )

  // Anything still waiting is saved on the way out.
  useEffect(
    () => () => {
      for (const [id, timer] of timers.current) {
        window.clearTimeout(timer)
        void send(id)
      }
    },
    [send],
  )

  const update = useCallback(
    (id: string, patch: Partial<StoryEntity>) => {
      const current = entities[id]
      if (!current || !series?.canEdit) return
      const next: StoryEntity = { ...current, ...patch, id, updatedAt: new Date().toISOString() }
      setLocal((state) => ({ ...state, [id]: next }))
      pending.current.set(id, next)
      const existing = timers.current.get(id)
      if (existing) window.clearTimeout(existing)
      timers.current.set(
        id,
        window.setTimeout(() => void send(id), SAVE_AFTER_MS),
      )
    },
    [entities, series, send],
  )

  const add = useCallback(
    async (entity: StoryEntity) => {
      if (!seriesId || !series?.canEdit) return false
      try {
        const saved = await getProjectStore().saveSeriesEntity(seriesId, entity)
        setLocal((state) => ({ ...state, [entity.id]: saved.entities[entity.id] ?? entity }))
        return true
      } catch (caught) {
        notifyFailure(caught)
        return false
      }
    },
    [series, seriesId],
  )

  const remove = useCallback(
    (id: string) => {
      if (!seriesId || !series?.canEdit) return
      const timer = timers.current.get(id)
      if (timer) window.clearTimeout(timer)
      timers.current.delete(id)
      pending.current.delete(id)
      setLocal((state) => ({ ...state, [id]: null }))
      void getProjectStore()
        .deleteSeriesEntity(seriesId, id)
        .catch((caught: unknown) => {
          notifyFailure(caught)
          setLocal((state) => {
            const next = { ...state }
            delete next[id]
            return next
          })
        })
    },
    [series, seriesId],
  )

  return { series, entities, canEdit: Boolean(series?.canEdit), update, add, remove, reload }
}
