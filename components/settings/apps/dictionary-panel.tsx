"use client"

// Word lookup, on its page in Settings → Apps. The owner's one switch (and a Test that looks up a word); for everyone,
// where to find it once it's on. The lookup itself is in the writing room (components/apps/word-lookup-control.tsx).

import { Panel } from "@/components/community/community-shell"
import { DefaultControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"
import { useMyExtra } from "@/components/settings/apps/use-my-extra"

export default function DictionaryPanel(props: AppPanelProps) {
  // Tells the writing room to ask again which tools are on, since this page may just have changed that.
  useMyExtra(props.def.id, props.state)
  return (
    <div className="space-y-6">
      <DefaultControls {...props} />
      {props.state.on ? (
        <Panel className="space-y-1.5">
          <h3 className="font-serif text-xl font-medium">Using it</h3>
          <p className="text-sm text-muted-foreground">
            In the writing room, select a word and press Look up in the toolbar. Only that word is sent, when you press the button. Pick a similar word to put it on the page in place of the one you looked up.
          </p>
        </Panel>
      ) : null}
    </div>
  )
}
