"use client"

import { useEffect, useState } from "react"
import { NO_WRITING_TOOLS, type WritingTools } from "@/lib/apps/writing-tools"
import { getWritingTools } from "@/lib/auth/writing-apps"

// Which writing tools to offer this writer: Word lookup, Grammar and spelling, Send to Kindle. Nothing until the
// server has said, and nothing if it can't (not signed in, circle starting up), so a tool never shows up that
// isn't on.
export function useWritingTools(): WritingTools {
  const [tools, setTools] = useState<WritingTools>(NO_WRITING_TOOLS)
  useEffect(() => {
    let alive = true
    getWritingTools()
      .then((next) => {
        if (alive) setTools(next)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return tools
}
