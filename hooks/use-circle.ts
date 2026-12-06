"use client"

import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { MyAccess } from "@/lib/community/api"
import { DEFAULT_CIRCLE_NAME } from "@/lib/community/site"

// What the circle is called, for headings and welcome lines. The owner names it when setting it up
// (CommunityApi.setCircleName); until then, and while it loads, it's DEFAULT_CIRCLE_NAME.
export function useCircleName(): string {
  const { data } = useCloudQuery(() => getCommunity().getSiteInfo(), [], { collections: ["siteSettings"] })
  return data?.circleName ?? DEFAULT_CIRCLE_NAME
}

// Whether the viewer looks after the circle (owner or co-owner), and which of the two they are.
export function useCircleAccess(): MyAccess & { loading: boolean } {
  const { data, loading } = useCloudQuery(() => getCommunity().getMyAccess(), [], { collections: ["siteRoles"] })
  return { admin: data?.admin ?? false, role: data?.role ?? null, loading }
}
