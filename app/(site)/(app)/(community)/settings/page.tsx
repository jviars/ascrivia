"use client"

// Settings: one page for your account and how Ascrivia looks for you, and, for the circle's owner and
// co-owners, for running the circle (components/settings/sections.ts lists every section).

import { Suspense } from "react"
import { SettingsShell } from "@/components/settings/settings-shell"

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsShell />
    </Suspense>
  )
}
