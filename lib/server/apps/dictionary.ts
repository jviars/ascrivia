// Word lookup, on the server. Nothing to set up: the owner turns it on and anyone in the circle can look up a word.
// The lookup is app/api/apps/dictionary/lookup (lib/server/word-lookup.ts); here is the owner's Test button.

import { testWordLookup } from "../word-lookup"
import type { ServerApp } from "./types"

const app: ServerApp = {
  ready: true,
  test: () => testWordLookup(),
}

export default app
