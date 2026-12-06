import type { Metadata } from "next"
import type { ReactNode } from "react"

export const metadata: Metadata = { title: "About Ascrivia" }

export default function AboutLayout({ children }: { children: ReactNode }) {
  return children
}
