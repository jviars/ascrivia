"use client"

import { useCallback, useState } from "react"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import type { CloudCollection } from "@/lib/cloud/local-db"
import type { Page } from "@/lib/community/api"
import { notifyFailure } from "@/lib/notify"

interface PagedQueryOptions<T> {
  // Reload the first page when these change. Leave out anything that changes on every vote, or the
  // list would reshuffle under the reader.
  collections: CloudCollection[]
  keyOf: (item: T) => string
  enabled?: boolean
}

// A list read a page at a time: the first page stays fresh like any cloud query, and "Load more"
// adds the pages after it. Items that appear on two pages (because the list moved) show once.
export function usePagedQuery<T>(load: (cursor: string | null) => Promise<Page<T>>, deps: unknown[], options: PagedQueryOptions<T>) {
  const { collections, keyOf, enabled = true } = options
  const depsKey = JSON.stringify(deps)
  const first = useCloudQuery(() => load(null), deps, { collections, enabled })
  const [more, setMore] = useState<{ key: string; items: T[]; next: string | null } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const extra = more?.key === depsKey ? more : null
  const next = extra ? extra.next : first.data?.next ?? null

  const seen = new Set<string>()
  const items: T[] = []
  for (const item of [...(first.data?.items ?? []), ...(extra?.items ?? [])]) {
    const key = keyOf(item)
    if (seen.has(key)) continue
    seen.add(key)
    items.push(item)
  }

  const loadMore = useCallback(async () => {
    if (!next || loadingMore) return
    setLoadingMore(true)
    try {
      const page = await load(next)
      setMore((previous) => ({
        key: depsKey,
        items: [...(previous?.key === depsKey ? previous.items : []), ...page.items],
        next: page.next,
      }))
    } catch (error) {
      notifyFailure(error, "Couldn't load more.")
    } finally {
      setLoadingMore(false)
    }
  }, [depsKey, load, loadingMore, next])

  return {
    items,
    loaded: first.data !== undefined,
    error: first.error,
    hasMore: Boolean(next),
    loadMore,
    loadingMore,
    reload: first.reload,
  }
}
