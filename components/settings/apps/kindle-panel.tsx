"use client"

// Send to Kindle, on its page in Settings → Apps. The owner turns it on (Email has to be on first); each writer saves
// their own Kindle address and turns it on for themselves, and sees the address the circle's email comes from, to put
// on Amazon's Approved Personal Document E-mail List. The sending is on the Publish page, beside the EPUB download
// (components/publish/send-to-kindle.tsx).

import { Panel } from "@/components/community/community-shell"
import { DefaultControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"
import { useMyExtra } from "@/components/settings/apps/use-my-extra"

export default function KindlePanel(props: AppPanelProps) {
  const extra = useMyExtra(props.def.id, props.state)
  const from = typeof extra?.from === "string" ? extra.from : null
  return (
    <div className="space-y-6">
      <DefaultControls {...props} />
      {props.state.on && props.state.mine?.on ? (
        <Panel className="space-y-2">
          <h3 className="font-serif text-xl font-medium">Before your first book</h3>
          <p className="text-sm text-muted-foreground">
            Amazon drops documents from any address that isn’t on your Approved Personal Document E-mail List, without telling anyone. In your Amazon account, under Preferences, Personal Document Settings, add
            this address to that list:
          </p>
          {from ? <p className="break-all rounded-xl bg-overlay/[0.05] px-3 py-2.5 font-mono text-sm">{from}</p> : <p className="text-sm text-muted-foreground">The circle’s email isn’t connected right now.</p>}
          <p className="text-sm text-muted-foreground">Then open a book, go to Publish, choose EPUB and press Send to Kindle. It asks first, every time.</p>
        </Panel>
      ) : null}
    </div>
  )
}
