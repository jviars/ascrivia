"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { subscribeCloudChanges, type CloudCollection } from "@/lib/cloud/local-db"

// Other people change things on the server too. Coming back to the tab reloads, at most this often.
const REFOCUS_RELOAD_MS = 15_000

interface CloudQueryOptions {
  // Reload when these collections change, here or in another tab. Leave empty to reload on any change.
  collections?: CloudCollection[]
  enabled?: boolean
}

export interface CloudQuery<T> {
  data: T | undefined
  error: Error | null
  loading: boolean
  reload: () => void
}

// Loads data from the account services and keeps it fresh as it changes, like a live server feed.
// Earlier data stays on screen while a reload runs, so lists don't flash empty.
export function useCloudQuery<T>(load: () => Promise<T>, deps: unknown[], options: CloudQueryOptions = {}): CloudQuery<T> {
  const { collections, enabled = true } = options
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<Error | null>(null)
  const [loading, setLoading] = useState(enabled)
  const loadRef = useRef(load)
  loadRef.current = load
  const runRef = useRef(0)
  const collectionKey = collections?.join(",") ?? ""

  const run = useCallback(() => {
    const runId = ++runRef.current
    setLoading(true)
    loadRef
      .current()
      .then((result) => {
        if (runId !== runRef.current) return
        setData(result)
        setError(null)
      })
      .catch((caught: unknown) => {
        if (runId !== runRef.current) return
        setError(caught instanceof Error ? caught : new Error(String(caught)))
      })
      .finally(() => {
        if (runId === runRef.current) setLoading(false)
      })
  }, [])

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return
    }
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- callers list what the query depends on
  }, [enabled, run, ...deps])

  useEffect(() => {
    if (!enabled) return
    const watched = collectionKey ? new Set(collectionKey.split(",")) : null
    let timer: number | null = null
    const unsubscribe = subscribeCloudChanges((changed) => {
      if (watched && !changed.some((collection) => watched.has(collection))) return
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(run, 60)
    })
    return () => {
      unsubscribe()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [collectionKey, enabled, run])

  useEffect(() => {
    if (!enabled) return
    let lastRun = Date.now()
    const onReturn = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastRun < REFOCUS_RELOAD_MS) return
      lastRun = Date.now()
      run()
    }
    window.addEventListener("focus", onReturn)
    document.addEventListener("visibilitychange", onReturn)
    return () => {
      window.removeEventListener("focus", onReturn)
      document.removeEventListener("visibilitychange", onReturn)
    }
  }, [enabled, run])

  return { data, error, loading, reload: run }
}
