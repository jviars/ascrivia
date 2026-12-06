"use client"

import { useEffect, useState } from "react"

// The version of Ascrivia the circle's server says it runs (app/api/health), or null until it answers.
export function useServerVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    fetch("/api/health", { cache: "no-store" })
      .then((response) => response.json() as Promise<{ version?: unknown }>)
      .then((health) => {
        if (alive && typeof health.version === "string") setVersion(health.version)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return version
}
