"use client"

// Sunday recap, on its page in Settings → Apps. The owner turns it on (after Email) and each writer turns it on for
// themselves; the only thing they set is the switch, and their timezone, which the page sends from the browser so
// the recap comes on their own Sunday morning. The default page draws all of that. The server code is
// lib/server/apps/weekly-recap.ts.

import { DefaultControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"

export default function WeeklyRecapPanel(props: AppPanelProps) {
  return <DefaultControls {...props} />
}
