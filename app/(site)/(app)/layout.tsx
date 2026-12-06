import type { Metadata } from "next"
import type { ReactNode } from "react"
import { RequireSession } from "@/components/account/require-session"

// Pages behind sign-in. Until the browser has checked the sign-in, they show only "Opening Ascrivia…".
export const metadata: Metadata = {
  title: { absolute: "Ascrivia" },
}

export default function SignedInLayout({ children }: { children: ReactNode }) {
  return <RequireSession>{children}</RequireSession>
}
