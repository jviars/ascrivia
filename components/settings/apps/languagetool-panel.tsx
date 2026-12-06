"use client"

// Grammar and spelling (LanguageTool), on its page in Settings → Apps. The owner's server address and Test, and each
// writer's language and switch; a writer who turned it on is told where their scenes go. The check itself is in the
// writing room, only when they press the button (components/apps/grammar-check-control.tsx).

import { Panel } from "@/components/community/community-shell"
import { DefaultControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"
import { useMyExtra } from "@/components/settings/apps/use-my-extra"

const WHERE: Record<string, (host: string) => string> = {
  private: () => "The circle’s own LanguageTool, over Railway’s private network. Scenes never cross the internet.",
  public: (host) => `LanguageTool’s public server (${host}), over the internet. Each scene you check is sent to the company that runs it.`,
  other: (host) => `The LanguageTool server the circle’s owner chose (${host}).`,
}

export default function LanguageToolPanel(props: AppPanelProps) {
  const extra = useMyExtra(props.def.id, props.state)
  const where = typeof extra?.where === "string" && typeof extra.host === "string" ? WHERE[extra.where]?.(extra.host) : null
  return (
    <div className="space-y-6">
      <DefaultControls {...props} />
      {props.state.on && props.state.mine?.on ? (
        <Panel className="space-y-1.5">
          <h3 className="font-serif text-xl font-medium">Where your scenes go</h3>
          <p className="text-sm text-muted-foreground">{where ?? "To the LanguageTool server the circle’s owner chose."}</p>
          <p className="text-sm text-muted-foreground">Only when you press Check this scene in the writing room: never while you type, and never in the background.</p>
        </Panel>
      ) : null}
    </div>
  )
}
