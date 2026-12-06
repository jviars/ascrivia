"use client"

import "./globals.css"
import { ErrorScreen } from "@/components/error-screen"

// The root layout itself broke, so this draws its own page, in Ascrivia's light look: the writer's
// saved theme comes from the layout that failed.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">
        <title>Something went wrong · Ascrivia</title>
        <ErrorScreen error={error} retry={retry} />
      </body>
    </html>
  )
}
