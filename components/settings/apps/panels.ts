// Each app's page, in one map. An app's panel is the default export of components/settings/apps/<id>-panel.tsx,
// loaded when its page is opened. The map has all of them already, so building an app means filling in its own
// file and touching nothing else.

import type { ComponentType } from "react"
import type { AppId } from "@/lib/apps/registry"
import type { AppPanelProps } from "./types"

export const PANELS: Record<AppId, () => Promise<{ default: ComponentType<AppPanelProps> }>> = {
  email: () => import("./email-panel"),
  "email-notifications": () => import("./email-notifications-panel"),
  "weekly-recap": () => import("./weekly-recap-panel"),
  push: () => import("./push-panel"),
  webhook: () => import("./webhook-panel"),
  calendar: () => import("./calendar-panel"),
  rss: () => import("./rss-panel"),
  backups: () => import("./backups-panel"),
  kindle: () => import("./kindle-panel"),
  dictionary: () => import("./dictionary-panel"),
  languagetool: () => import("./languagetool-panel"),
}
