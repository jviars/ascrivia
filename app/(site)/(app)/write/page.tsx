"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AscriviaLogo } from "@/components/ascrivia-logo"
import { getProjectStore } from "@/lib/cloud/client"

// One lookup at a time, so a double-run effect can't create two first projects.
let opening: Promise<string> | null = null

const latestOrNewProject = () => {
  if (!opening) {
    opening = (async () => {
      const store = getProjectStore()
      const [latest] = await store.list()
      return latest?.id ?? (await store.create("Untitled Project")).id
    })().finally(() => {
      opening = null
    })
  }
  return opening
}

// Opens the project edited most recently, or starts a first one.
export default function WriteRedirectPage() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    latestOrNewProject()
      .then((projectId) => {
        if (alive) router.replace(`/write/${projectId}`)
      })
      .catch((caught: unknown) => {
        if (alive) setError(caught instanceof Error ? caught.message : "Could not open your projects.")
      })
    return () => {
      alive = false
    }
  }, [router])

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <AscriviaLogo className="h-10 w-10 animate-pulse opacity-60" />
      {error ? (
        <>
          <p className="text-sm text-muted-foreground">{error}</p>
          <Link href="/projects" className="text-sm font-medium underline-offset-2 hover:underline">
            Go to your projects
          </Link>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Opening your latest project…</p>
      )}
    </div>
  )
}
