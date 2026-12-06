"use client"

import { useCallback, useEffect, useState } from "react"
import { codeFromHash } from "./setup-code"

// A setup link carries the code after the # (/setup#code=XXXX-XXXX-XXXX), which the browser never sends
// to any server. It's taken out of the address as soon as the page opens, so it doesn't sit in the
// history or in a screenshot, and kept for this tab alone in case the page reloads (it does once, when
// the circle turns ready after the page opened). It's no use once the circle has an owner.
const KEY = "ascrivia.setup-code"

export function useLinkedCode() {
  const [code, setCode] = useState("")
  const [fromLink, setFromLink] = useState(false)

  useEffect(() => {
    const take = (fromStorage: boolean) => {
      let found = codeFromHash(window.location.hash)
      try {
        if (found) window.sessionStorage.setItem(KEY, found)
        else if (fromStorage) found = window.sessionStorage.getItem(KEY)
      } catch {
        // Private windows can refuse storage; the code just isn't kept across a reload.
      }
      if (window.location.hash) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`)
      if (found) {
        setCode(found)
        setFromLink(true)
      }
    }
    take(true)
    // A setup link opened in a tab that's already on this page changes only the part after the #.
    const onHashChange = () => take(false)
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  // The person is typing their own now.
  const edit = useCallback(() => setFromLink(false), [])
  // The circle has an owner, so the code has done its job.
  const forget = useCallback(() => {
    try {
      window.sessionStorage.removeItem(KEY)
    } catch {
      // Nothing was kept.
    }
  }, [])

  return { code, setCode, fromLink, edit, forget }
}
