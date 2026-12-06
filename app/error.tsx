"use client"

import { ErrorScreen } from "@/components/error-screen"

// A page outside the signed-in app (the landing, features, legal pages) that broke while showing.
export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorScreen error={error} retry={retry} />
}
