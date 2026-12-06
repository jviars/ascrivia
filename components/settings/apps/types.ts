// What an app's panel (components/settings/apps/<id>-panel.tsx) is given by the app's page.

import type { AppDef } from "@/lib/apps/registry"
import type { AppState } from "@/lib/apps/views"

export interface AppPanelProps {
  def: AppDef
  state: AppState
  // This person is the owner, who is the only one who changes an app. Everyone else sees a circle app read-only.
  canManage: boolean
  // Swap in the app after a change the panel made (what the owner's routes answer with).
  set: (app: AppState) => void
  // Read the apps again (after a change that isn't a swap, like email's own form).
  reload: () => void
}
