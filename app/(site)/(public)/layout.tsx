import type { ReactNode } from "react"
import { CommunityShell } from "@/components/community/community-shell"

// The one page that opens without signing in, besides signing in itself: an invite link, so whoever
// holds it can see whose it is before they sign in. Everything else in a circle is behind sign-in.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return <CommunityShell>{children}</CommunityShell>
}
