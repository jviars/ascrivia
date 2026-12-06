"use client"

// Shelf feed, on its page in Settings → Apps. The owner turns it on (nothing else to set up) and each writer turns it on
// for themselves; then their private address, as Atom and as RSS, with steps for a feed reader, appears under their
// switch (components/settings/apps/feed-address.tsx). The feed itself is lib/server/feed-service.ts.

import { FeedAddressPanel } from "@/components/settings/apps/feed-address"
import { DefaultControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"

export default function RssPanel(props: AppPanelProps) {
  return (
    <div className="space-y-6">
      <DefaultControls {...props} />
      <FeedAddressPanel app="rss" state={props.state} />
    </div>
  )
}
