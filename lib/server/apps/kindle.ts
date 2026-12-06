// Send to Kindle, on the server. The owner has nothing to set up beyond Email; each writer saves their own Kindle
// address (sealed, by the registry's `private`), and the book goes out through app/api/apps/kindle/send
// (lib/server/kindle.ts).

import { AppProblem } from "../apps"
import { kindleSetup } from "../kindle"
import type { ServerApp } from "./types"

// Amazon's own domains for a Send-to-Kindle address. Anything else would make this a way to email a file to anyone.
const KINDLE_DOMAINS = new Set(["kindle.com", "free.kindle.com", "kindle.cn", "pbsync.com"])

/** Whether this is an address Amazon gives a Kindle for documents. */
export const isKindleAddress = (address: string): boolean => KINDLE_DOMAINS.has(address.slice(address.lastIndexOf("@") + 1).toLowerCase())

const app: ServerApp = {
  ready: true,
  preparePersonal({ values }) {
    const address = values.address
    if (typeof address === "string" && !isKindleAddress(address)) {
      throw new AppProblem("That isn’t a Kindle address. They end in @kindle.com, and Amazon shows yours in Manage Your Content and Devices, under Preferences.")
    }
    return values
  },
  // The circle's from address, to put on Amazon's list, and where books go (the address with most of it hidden).
  async describePersonal(context) {
    const setup = await kindleSetup(context, context.userId)
    return { from: setup.from, sentTo: setup.sentTo }
  },
}

export default app
