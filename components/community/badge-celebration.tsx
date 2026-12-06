"use client"

import Link from "next/link"
import { motion, useReducedMotion } from "framer-motion"
import { getCommunity } from "@/lib/cloud/client"
import { getBadge } from "@/lib/community/badges"
import { deliverKeepsakes } from "@/lib/lucy/courier"
import { BadgeMedal } from "@/components/community/badge-icon"

// The plain notice for a new keepsake, for writers who turned Lucy's visits off.
export function BadgeToast({ badgeId, onDismiss }: { badgeId: string; onDismiss: () => void }) {
  const badge = getBadge(badgeId)
  const reduceMotion = useReducedMotion()
  if (!badge) return null
  return (
    <div className="flex w-[min(360px,calc(100vw-2rem))] items-center gap-3.5 rounded-2xl border border-border bg-card p-3.5 text-card-foreground shadow-[0_20px_40px_-20px_rgb(20_12_4/0.45)]">
      <motion.div
        initial={reduceMotion ? false : { scale: 0.4, rotate: -25, opacity: 0 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 380, damping: 16 }}
      >
        <BadgeMedal badgeId={badgeId} size="md" />
      </motion.div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-primary">A new keepsake</p>
        <p className="truncate font-serif text-lg font-medium leading-tight">{badge.name}</p>
        <p className="text-xs text-muted-foreground">{badge.description}</p>
      </div>
      <Link href="/badges" className="shrink-0 text-xs font-medium underline-offset-2 hover:underline" onClick={onDismiss}>
        See all
      </Link>
    </div>
  )
}

// One check for the whole app, so calls close together from anywhere are checked once, and closing
// the dialog or leaving the page that asked doesn't cancel it.
let pendingCheck: number | null = null

const checkKeepsakes = () => {
  if (pendingCheck !== null) window.clearTimeout(pendingCheck)
  pendingCheck = window.setTimeout(() => {
    pendingCheck = null
    getCommunity()
      .syncBadges()
      .then(deliverKeepsakes)
      .catch((error: unknown) => {
        console.error("Could not check badges:", error)
      })
  }, 1200)
}

// Checks for newly earned badges a moment after something happens (a save, a post, a cheer), and
// Lucy brings each one.
export function useBadgeCelebration(): () => void {
  return checkKeepsakes
}
