"use client"

import { useState } from "react"
import { ErrorScreen } from "@/components/error-screen"
import { FeedbackDialog } from "@/components/support/feedback-dialog"

// A page in the app that broke while showing. The session is still here (app/(site)/layout.tsx), so the
// writer can report it on the spot, and the report carries the error.
export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const [reporting, setReporting] = useState(false)
  return (
    <ErrorScreen error={error} retry={retry}>
      <button
        type="button"
        onClick={() => setReporting(true)}
        className="inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold hover:bg-secondary"
      >
        Report a problem
      </button>
      <FeedbackDialog open={reporting} onOpenChange={setReporting} />
    </ErrorScreen>
  )
}
