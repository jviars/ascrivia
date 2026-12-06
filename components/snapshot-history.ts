"use client"

// A page's snapshots for the History panel. The account keeps them apart from the project
// (lib/cloud/project-storage.ts), so the panel lists them without their text, adds any taken here
// that haven't been sent yet, and reads one snapshot's text when it's chosen.

import { useEffect, useMemo, useState } from "react"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getProjectStore } from "@/lib/cloud/client"
import type { DocumentSnapshot, PageSnapshot, SnapshotSummary } from "@/lib/project-types"

// A snapshot's text never changes, so a few read already are kept for going back and forth.
const TEXT_CACHE_SIZE = 40
const textCache = new Map<string, string>()

const cacheText = (key: string, content: string) => {
  textCache.delete(key)
  textCache.set(key, content)
  while (textCache.size > TEXT_CACHE_SIZE) textCache.delete(textCache.keys().next().value as string)
}

export interface SnapshotHistory {
  // Newest first.
  entries: SnapshotSummary[]
  loading: boolean
  error: Error | null
  reload: () => void
}

export function useSnapshotHistory(projectId: string, documentId: string | null, pending: PageSnapshot[], enabled: boolean): SnapshotHistory {
  const { data, error, loading, reload } = useCloudQuery(
    () => (documentId ? getProjectStore().listSnapshots(projectId, documentId) : Promise.resolve([])),
    [projectId, documentId],
    { collections: ["snapshots"], enabled: enabled && Boolean(documentId) },
  )
  const entries = useMemo(() => {
    const byId = new Map<string, SnapshotSummary>()
    for (const entry of data ?? []) byId.set(entry.id, entry)
    for (const { documentId: page, snapshot } of pending) {
      if (page !== documentId || byId.has(snapshot.id)) continue
      const { content: _content, ...summary } = snapshot
      byId.set(snapshot.id, summary)
    }
    return Array.from(byId.values()).sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id))
  }, [data, pending, documentId])
  return { entries, loading: loading && !data, error, reload }
}

export interface SnapshotText {
  snapshot: DocumentSnapshot | null
  loading: boolean
  error: string | null
}

// One snapshot with its text: from this device if it hasn't been sent yet, otherwise from the account.
export function useSnapshotText(projectId: string, documentId: string | null, summary: SnapshotSummary | null, pending: PageSnapshot[]): SnapshotText {
  const local = summary ? pending.find((entry) => entry.documentId === documentId && entry.snapshot.id === summary.id)?.snapshot ?? null : null
  const key = documentId && summary ? `${projectId}\u0000${documentId}\u0000${summary.id}` : null
  const [loaded, setLoaded] = useState<{ key: string; content: string | null; error: string | null } | null>(null)

  useEffect(() => {
    if (!key || !documentId || !summary || local) return
    const cached = textCache.get(key)
    if (cached !== undefined) {
      setLoaded({ key, content: cached, error: null })
      return
    }
    let cancelled = false
    setLoaded({ key, content: null, error: null })
    getProjectStore()
      .getSnapshot(projectId, documentId, summary.id)
      .then((snapshot) => {
        if (cancelled) return
        if (!snapshot) {
          setLoaded({ key, content: null, error: "That snapshot isn't in the account anymore." })
          return
        }
        cacheText(key, snapshot.content)
        setLoaded({ key, content: snapshot.content, error: null })
      })
      .catch((caught: unknown) => {
        if (!cancelled) setLoaded({ key, content: null, error: caught instanceof Error ? caught.message : "Couldn't read that snapshot." })
      })
    return () => {
      cancelled = true
    }
  }, [key, projectId, documentId, summary, local])

  if (local) return { snapshot: local, loading: false, error: null }
  if (!summary || !key) return { snapshot: null, loading: false, error: null }
  const current = loaded?.key === key ? loaded : null
  const cached = current?.content ?? textCache.get(key) ?? null
  return {
    snapshot: cached !== null ? { ...summary, content: cached } : null,
    loading: cached === null && !current?.error,
    error: current?.error ?? null,
  }
}
