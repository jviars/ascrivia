"use client"

import { useSyncExternalStore } from "react"

const unchanging = () => () => {}

// The circle's own address without https:// (such as our-circle.up.railway.app), for showing writers
// where a link will live. Each circle has its own, so it's the page's; empty while drawn on the server.
export const useCircleHost = (): string =>
  useSyncExternalStore(
    unchanging,
    () => window.location.host,
    () => "",
  )
