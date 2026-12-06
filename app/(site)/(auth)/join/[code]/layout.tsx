import type { Metadata } from "next"
import type { ReactNode } from "react"

export const metadata: Metadata = { title: "Join your circle" }

export default function JoinLayout({ children }: { children: ReactNode }) {
  return children
}
