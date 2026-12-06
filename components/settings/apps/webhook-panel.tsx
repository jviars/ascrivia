"use client"

// Chat (Discord, Slack, Telegram), on its page in Settings → Apps. For the owner: the steps, then the list of chats (up
// to three, with the Discord, Slack, Telegram or plain web hook details for each), then which news gets posted, the
// Send a test line button and turning it on. Everyone else sees that it's on, and what it sends, from the page around
// this. The server code is lib/server/apps/webhook.ts.

import { ChatsEditor } from "@/components/settings/apps/chats-editor"
import { DefaultControls, OwnerControls } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"

export default function WebhookPanel(props: AppPanelProps) {
  if (!props.canManage) return <DefaultControls {...props} />
  return (
    <OwnerControls def={props.def} state={props.state} set={props.set}>
      <ChatsEditor def={props.def} state={props.state} set={props.set} />
    </OwnerControls>
  )
}
