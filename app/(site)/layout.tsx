import type { ReactNode } from "react"
import { AccountDeletionNotice } from "@/components/account/account-deletion-notice"
import { SessionProvider } from "@/components/account/session-provider"
import { AppearanceProvider } from "@/components/appearance/appearance-provider"
import { SoundRuntime } from "@/components/appearance/sound-runtime"
import { LucyCourier } from "@/components/lucy/lucy-courier"
import { ProblemRecorder } from "@/components/support/problem-recorder"
import { Toaster } from "@/components/ui/sonner"

// Everything a writer signs in to, plus the pages around it (opening the circle, sign-in, About),
// shares one session, one appearance and one sound runtime, so moving between them never reloads
// the theme or cuts off the room's sounds.
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <AppearanceProvider>
      <SessionProvider>
        {children}
        <AccountDeletionNotice />
      </SessionProvider>
      <SoundRuntime />
      <ProblemRecorder />
      <Toaster />
      <LucyCourier />
    </AppearanceProvider>
  )
}
