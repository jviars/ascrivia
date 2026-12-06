"use client"

// Settings → Inbox, for the owner and co-owners: the problems friends report from the account menu and the
// errors the app ran into in their browsers. They stay inside the circle: nothing here is sent to Ascrivia.
// (This was Admin → Inbox.)

import { useRouter, useSearchParams } from "next/navigation"
import { FeedbackInbox } from "@/components/support/feedback-inbox"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { FeedbackInboxKind } from "@/lib/community/types"

export default function InboxSection() {
  const router = useRouter()
  const params = useSearchParams()
  const { data: overview } = useCloudQuery(() => getCommunity().getAdminOverview(), [], { collections: ["feedback"] })
  const kind: FeedbackInboxKind = params.get("kind") === "error" ? "error" : "problem"
  return (
    <FeedbackInbox
      kind={kind}
      onKindChange={(next) => router.replace(`/settings?tab=inbox&kind=${next}`, { scroll: false })}
      counts={overview ? { problems: overview.problems, errors: overview.errors } : undefined}
    />
  )
}
