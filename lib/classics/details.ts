import "server-only"

// The parts of a classic only its own page needs: kept off the catalog that Discover sends to browsers.

import type { ClassicDetails } from "./catalog"
import details from "./details.json"

const DETAILS: Record<string, ClassicDetails> = details

export const getClassicDetails = (id: string): ClassicDetails | null => DETAILS[id] ?? null
