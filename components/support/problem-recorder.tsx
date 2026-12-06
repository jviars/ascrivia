"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { installProblemSender } from "@/lib/support/problem-sender"
import { installProblemRecorder, recordVisit, setReportContext } from "@/lib/support/report-context"

// Keeps the last few pages visited and errors seen, so a problem report sent later can say how the
// writer got there, and sends errors and failed saves to the team as they happen. Mounted once in
// app/(site)/layout.tsx; draws nothing.
export function ProblemRecorder() {
  const pathname = usePathname()

  useEffect(() => {
    const stopRecording = installProblemRecorder()
    const stopSending = installProblemSender()
    return () => {
      stopSending()
      stopRecording()
    }
  }, [])

  useEffect(() => {
    recordVisit()
  }, [pathname])

  return null
}

// Adds what a screen is showing to any problem report sent while it's open, and takes it away
// when the screen closes. Keep values small and plain: titles and ids, never manuscript text.
export function useReportContext(name: string, value: Record<string, unknown> | null) {
  const serialized = value ? JSON.stringify(value) : null

  useEffect(() => {
    setReportContext(name, serialized ? (JSON.parse(serialized) as Record<string, unknown>) : null)
    return () => setReportContext(name, null)
  }, [name, serialized])
}
