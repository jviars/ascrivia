"use client"

// "Apps this circle uses": each app that's on with what it sends and where, or "None". On /about, which anyone
// with the circle's address can open, and in Settings → About. Every member can see where the circle's writing
// goes, and a friend about to join can too.

import { useEffect, useState } from "react"
import type { AppInUse } from "@/lib/apps/views"
import { getAppsInUse } from "@/lib/auth/circle-settings"

export function AppsInUse() {
  // undefined while it loads, null if the server couldn't say.
  const [apps, setApps] = useState<AppInUse[] | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    getAppsInUse()
      .then((reply) => {
        if (alive) setApps(reply.apps)
      })
      .catch(() => {
        if (alive) setApps(null)
      })
    return () => {
      alive = false
    }
  }, [])

  if (apps === undefined) return <div className="h-12 animate-pulse rounded-xl bg-overlay/5" aria-hidden="true" />
  if (apps === null) return <p className="text-sm text-muted-foreground">Couldn’t check which apps are on just now. Reload the page to try again.</p>
  if (apps.length === 0) return <p className="text-sm text-muted-foreground">None. No app is turned on, so this circle sends nothing to any other service.</p>
  return (
    <ul className="m-0 list-none space-y-3 p-0">
      {apps.map((app) => (
        <li key={app.id} className="text-sm leading-relaxed">
          <span className="font-semibold">{app.name}</span>
          <span className="text-muted-foreground"> · {app.sends}</span>
          {app.personal ? <span className="text-muted-foreground"> Only for people who turn it on for themselves.</span> : null}
        </li>
      ))}
    </ul>
  )
}
