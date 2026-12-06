"use client"

// A writer's profile, as another member of the circle sees it. Profiles are for the circle's members;
// someone signed out never gets here (everything needs a sign-in).

import Link from "next/link"
import { Ban, MoreHorizontal, UserCog } from "lucide-react"
import { EmptyNote } from "@/components/community/community-shell"
import { accentButtonStyle, ProfileDisplay } from "@/components/community/profile-view"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { NameFollowButton } from "@/components/community/follow-button"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { ProfileView } from "@/lib/community/api"
import { notifyFailure } from "@/lib/notify"

function ProfileActions({ view }: { view: ProfileView }) {
  const community = getCommunity()
  const { user, relationship } = view
  const style = accentButtonStyle(user.profile.accent)

  // The circle's own account only brings reminders and news: there's nothing to follow or block.
  if (user.house) return null

  if (relationship === "self") {
    return (
      <Button size="sm" style={style} className="min-h-11" asChild>
        <Link href="/profile/edit">
          <UserCog className="mr-1.5 h-4 w-4" />
          Edit profile
        </Link>
      </Button>
    )
  }

  const run = (action: () => Promise<unknown>) => {
    action().catch((caught: unknown) => notifyFailure(caught))
  }

  if (relationship === "blocked") {
    return (
      <Button size="sm" variant="outline" className="min-h-11" onClick={() => run(() => community.unblock(user.id))}>
        Unblock {user.displayName}
      </Button>
    )
  }

  return (
    <>
      <NameFollowButton target={{ kind: "writer", id: user.id, name: user.displayName }} following={view.following} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full hover:bg-black/5" aria-label="More options">
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="min-h-11" onSelect={() => run(() => community.block(user.id))}>
            <Ban className="mr-2 h-4 w-4" />
            Block {user.displayName}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

export function ProfilePage({ handle }: { handle: string }) {
  const { data: view, loading } = useCloudQuery(() => getCommunity().getProfile(handle), [handle], { collections: ["users", "blocks", "follows", "published", "badgeAwards"] })

  if (!view) {
    return loading ? null : (
      <EmptyNote title="No writer by that name">
        They may have changed their handle or left the circle.{" "}
        <Link href="/community" className="underline-offset-2 hover:underline">
          Back to the circle
        </Link>
        .
      </EmptyNote>
    )
  }

  return (
    <div className="mx-auto max-w-4xl">
      <ProfileDisplay view={view} actions={<ProfileActions view={view} />} />
    </div>
  )
}
