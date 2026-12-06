"use client"

// Email me, on its page in Settings → Apps. The owner turns it on (after Email), and each writer chooses for
// themselves: as it happens or a daily digest in their own morning, and which kinds of news. Both are in the
// registry's fields, so the default page draws them; the "Stop these emails" link is at the bottom of every email
// (lib/server/email-stop.ts), not here. The server code is lib/server/apps/email-notifications.ts.

import { DefaultControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"

export default function EmailNotificationsPanel(props: AppPanelProps) {
  return <DefaultControls {...props} />
}
