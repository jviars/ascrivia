"use client"

// Phone and browser notifications, on its page in Settings → Apps. The owner turns it on (the circle makes its own
// keys then); each writer then turns it on for each of their own devices, which is their switch, so this page has no
// separate "turn on for me". Server code: lib/server/apps/push.ts; the routes are under app/api/apps/push.

import { Panel } from "@/components/community/community-shell"
import { PushDevices } from "@/components/settings/apps/push-devices"
import { OwnerControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"

export default function PushPanel({ def, state, canManage, set }: AppPanelProps) {
  return (
    <div className="space-y-6">
      {canManage ? <OwnerControls def={def} state={state} set={set} /> : null}
      {state.on ? (
        <PushDevices state={state} set={set} />
      ) : !canManage ? (
        <Panel>
          <p className="text-sm text-muted-foreground">The circle’s owner hasn’t turned on {def.name} yet. Once they do, you can turn it on for each of your own devices here.</p>
        </Panel>
      ) : null}
    </div>
  )
}
