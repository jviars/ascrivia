// What the setup page does with the circle's setup code, apart from drawing it (so the checks can run it):
// finding the code in a setup link, and which help fits where the circle runs. The code itself is
// checked by the server (lib/server/setup-code.ts); nothing here can tell if it's right.

import type { SetupStatus } from "@/hooks/use-setup-status"

/** The code in a setup link's # part (setup#code=XXXX-XXXX-XXXX), or null when there isn't one. */
export function codeFromHash(hash: string): string | null {
  const code = new URLSearchParams(hash.replace(/^#/, "")).get("code")?.trim()
  return code && code.length <= 64 ? code : null
}

export type CodeHelp = "railway-variable" | "railway-derived" | "compose" | "other"

/** Which "Where do I find it?" help fits this circle: where it runs, and whether its code is a variable or made from JWT_SECRET. */
export function codeHelpFor(status: Pick<SetupStatus, "platform" | "codeSource">): CodeHelp {
  if (status.platform === "railway") return status.codeSource === "variable" ? "railway-variable" : "railway-derived"
  return status.platform === "compose" ? "compose" : "other"
}
