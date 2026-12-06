"use client"

// "What's new in this version", in Settings → About: the version's section of the CHANGELOG, cut down to a few plain
// lines (GET /api/changelog, lib/changelog.ts). It is where the "Ascrivia was updated" note from Lucy leads.

import { useEffect, useState } from "react"
import { ExternalLink } from "lucide-react"
import { SettingsSection } from "@/components/settings/settings-primitives"
import type { ShortSection } from "@/lib/changelog"

interface Reply {
  version: string
  section: ShortSection | null
  exact: boolean
  url: string
}

export function WhatsNew() {
  // undefined while it loads, null if the server couldn't say.
  const [reply, setReply] = useState<Reply | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    fetch("/api/changelog", { cache: "no-store" })
      .then((response) => response.json() as Promise<Reply & { ok?: boolean }>)
      .then((body) => {
        if (alive) setReply(body.ok === false ? null : body)
      })
      .catch(() => {
        if (alive) setReply(null)
      })
    return () => {
      alive = false
    }
  }, [])

  if (reply === undefined) return null
  if (reply === null || !reply.section) {
    return reply?.url ? (
      <SettingsSection title="What’s new">
        <p className="px-4 py-3 text-sm">
          <a href={reply.url} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
            Read what changed in each version
          </a>
        </p>
      </SettingsSection>
    ) : null
  }
  const { section } = reply
  return (
    <SettingsSection
      title={reply.exact ? `What’s new in ${section.version}` : "What’s new"}
      description={reply.exact ? undefined : "This version isn’t listed yet, so this is the newest list of changes."}
    >
      <div className="space-y-4 px-4 py-3 text-sm leading-relaxed">
        {section.groups.map((group) => (
          <div key={group.title} className="space-y-1.5">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.title}</h4>
            <ul className="m-0 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
              {group.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
        <a href={reply.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-2">
          {section.omitted > 0 ? `Read the full list, with ${section.omitted} more` : "Read the full list"}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
    </SettingsSection>
  )
}
