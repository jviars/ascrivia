import type { Metadata } from "next"
import type { ReactNode } from "react"

export const metadata: Metadata = { title: "A private circle" }

export default function SignupLayout({ children }: { children: ReactNode }) {
  return children
}
