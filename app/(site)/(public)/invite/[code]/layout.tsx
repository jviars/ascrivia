import type { Metadata } from "next"
import type { ReactNode } from "react"

// Invite links are for the people they're sent to, not for search results.
export const metadata: Metadata = {
  title: "You’re invited",
  robots: { index: false, follow: false },
}

export default function InviteLayout({ children }: { children: ReactNode }) {
  return children
}
