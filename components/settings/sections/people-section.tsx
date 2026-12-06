"use client"

// Settings → People. The owner and co-owners make invite links and look after who is in the circle: roles,
// handing over ownership, a one-time link for someone who forgot their password, and removing someone.
// Everyone else sees who is in the circle and nothing to change. (This was Admin → People.)

import { useState } from "react"
import Link from "next/link"
import { Crown, MoreHorizontal } from "lucide-react"
import { DeleteAccountDialog } from "@/components/account/delete-account-dialog"
import { useSession } from "@/components/account/session-provider"
import { EmailInviteButton } from "@/components/circle/email-invite"
import { InviteLinks } from "@/components/circle/invite-links"
import { ResetLinkButton } from "@/components/circle/reset-link"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { useEmailState } from "@/hooks/use-email-state"
import { usePagedQuery } from "@/hooks/use-paged-query"
import { getCommunity } from "@/lib/cloud/client"
import type { AdminWriterView, CircleMemberView, MyAccess } from "@/lib/community/api"
import { canMakeResetLink, SITE_ROLE_LABELS } from "@/lib/community/site"
import { formatRelativeTime } from "@/lib/community/text"
import type { SiteRole } from "@/lib/community/types"
import { ACCOUNT_DELETION_DAYS } from "@/lib/grace-periods"
import { notifyFailure, notifySuccess } from "@/lib/notify"

const RoleBadge = ({ role }: { role: SiteRole | null }) =>
  role ? (
    <span className="settings-badge">
      {role === "owner" ? <Crown className="mr-1 h-3 w-3" aria-hidden="true" /> : null}
      {SITE_ROLE_LABELS[role].label}
    </span>
  ) : null

const activeLine = (lastActiveAt: string | null) => (lastActiveAt ? `last wrote ${formatRelativeTime(lastActiveAt)}` : "hasn’t saved any writing yet")

const joinedLine = (createdAt: string) => `joined ${formatRelativeTime(createdAt)}`

/* ---------- what the owner can do to someone ----------------------------------- */

// Handing the circle over: the other person becomes an owner, then the giver steps down to co-owner. They
// type the handle first, because the new owner could then do anything the giver could, including taking
// the giver's role away.
function HandOverDialog({ view, open, onOpenChange, myId }: { view: AdminWriterView; open: boolean; onOpenChange: (open: boolean) => void; myId: string }) {
  const { user } = view
  const circle = useCircleName()
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const matches = typed.trim().replace(/^@/, "").toLowerCase() === user.handle

  const handOver = async () => {
    if (!matches || busy) return
    setBusy(true)
    try {
      await getCommunity().setSiteRole(user.id, "owner")
    } catch (error) {
      notifyFailure(error)
      setBusy(false)
      return
    }
    try {
      await getCommunity().setSiteRole(myId, "admin")
      notifySuccess(`${user.displayName} is the owner of ${circle} now, and you’re a co-owner.`)
    } catch (error) {
      notifyFailure(error, `${user.displayName} is an owner now, but you couldn’t step down to co-owner. Try again from the People list.`)
    }
    setTyped("")
    setBusy(false)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>Hand {circle} over to {user.displayName}?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>
                {user.displayName} becomes the owner: they choose the co-owners, remove people and see everything in Settings. You become a co-owner, and keep inviting
                friends and looking after the circle with them.
              </p>
              <p>
                Only {user.displayName} can make you the owner again. The circle keeps running on the Railway account it was set up on, which this doesn’t move, and
                {" "}{user.displayName} can make their own spare keys in Your account.
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="hand-over-handle">
            Type <span className="font-semibold">@{user.handle}</span> to confirm
          </Label>
          <Input
            id="hand-over-handle"
            value={typed}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="min-h-11"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void handOver()
            }}
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" className="min-h-11" disabled={!matches || busy} onClick={() => void handOver()}>
            {busy ? "Handing over…" : "Hand over ownership"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ManagerRow({ view, myRole, myId }: { view: AdminWriterView; myRole: SiteRole | null; myId: string }) {
  const [handOverOpen, setHandOverOpen] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)
  const { user, role } = view
  const itsMe = user.id === myId
  const isOwner = myRole === "owner"

  const setRole = (next: SiteRole | null) =>
    void getCommunity()
      .setSiteRole(user.id, next)
      .then(() => notifySuccess(next === "admin" ? `${user.displayName} is a co-owner now.` : next === "owner" ? `${user.displayName} is an owner now.` : `${user.displayName} is a member again.`))
      .catch((error: unknown) => notifyFailure(error))

  const mayResetLink = !itsMe && canMakeResetLink(myRole, role)
  const mayManage = isOwner && !itsMe

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
      {/* Wide enough that on a phone the name takes its own line and the buttons wrap under it. */}
      <Link href={`/u/${user.handle}`} className="flex min-w-[min(100%,16rem)] flex-1 items-center gap-3 hover:underline">
        <UserAvatar user={user} size="sm" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">
            {user.displayName}
            {itsMe ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
          </span>
          <span className="block text-xs text-muted-foreground">
            @{user.handle} · {joinedLine(view.createdAt)} · {activeLine(view.lastActiveAt)}
            {view.deletionScheduledFor ? ` · deleting their account on ${new Date(view.deletionScheduledFor).toLocaleDateString()} unless they keep it` : ""}
          </span>
        </span>
      </Link>
      <RoleBadge role={role} />
      {mayResetLink ? <ResetLinkButton userId={user.id} name={user.displayName} /> : null}
      {mayManage ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="h-11 w-11" aria-label={`More for ${user.displayName}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {role !== "admin" ? <DropdownMenuItem onSelect={() => setRole("admin")}>Make co-owner</DropdownMenuItem> : null}
            {role !== null ? <DropdownMenuItem onSelect={() => setRole(null)}>Back to member</DropdownMenuItem> : null}
            {role !== "owner" ? <DropdownMenuItem onSelect={() => setHandOverOpen(true)}>Hand over ownership…</DropdownMenuItem> : null}
            {role === null ? (
              <DropdownMenuItem className="text-destructive-text focus:text-destructive-text" onSelect={() => setRemoveOpen(true)}>
                Remove from the circle…
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem disabled>Make them a member to remove them</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {mayManage ? <HandOverDialog view={view} open={handOverOpen} onOpenChange={setHandOverOpen} myId={myId} /> : null}
      {mayManage ? (
        <DeleteAccountDialog
          open={removeOpen}
          onOpenChange={setRemoveOpen}
          handle={user.handle}
          title={`Remove ${user.displayName} from the circle?`}
          confirmLabel="Remove from the circle"
          onConfirm={async (typed, options) => {
            await getCommunity().adminDeleteAccount(user.id, typed, options)
            notifySuccess(`${user.displayName} is out of the circle.`)
          }}
        >
          <p>
            This deletes their account for good, right now: their projects, books, images, notes and keepsakes go with it, and they can’t sign in. Nobody can bring it back.
          </p>
          <p>
            It isn’t like someone deleting their own account, who gets {ACCOUNT_DELETION_DAYS} days to change their mind. If they might want their writing, ask them to
            download a backup of each project first.
          </p>
        </DeleteAccountDialog>
      ) : null}
    </li>
  )
}

function ManagePeople({ access }: { access: MyAccess }) {
  const { user: me } = useSession()
  const circle = useCircleName()
  const { state: email } = useEmailState()
  const everyone = usePagedQuery((cursor) => getCommunity().adminListWriters({ cursor }), [], {
    collections: ["users", "siteRoles"],
    keyOf: (view: AdminWriterView) => view.user.id,
  })
  // The owner first, then the co-owners, then everyone else by when they joined.
  const rank = (role: SiteRole | null) => (role === "owner" ? 0 : role === "admin" ? 1 : 2)
  const people = [...everyone.items].sort((left, right) => rank(left.role) - rank(right.role) || left.createdAt.localeCompare(right.createdAt))

  return (
    <div className="space-y-6">
      <InviteLinks extraActions={email?.connected ? (view) => <EmailInviteButton view={view} /> : undefined} />
      {email?.connected ? null : (
        <p className="-mt-2 px-1 text-xs text-muted-foreground">
          Invites are links you copy and send by text or chat. To email them from here,{" "}
          <Link href="/settings?tab=apps&app=email" className="font-medium text-foreground underline-offset-2 hover:underline">
            connect email
          </Link>
          .
        </p>
      )}
      <Panel>
        <h2 className="text-[15px] font-semibold">Everyone in {circle}</h2>
        <p className="mb-1 text-sm text-muted-foreground">
          {access.role === "owner"
            ? "As the owner you choose the co-owners, hand the circle over, and remove people."
            : "Co-owners invite friends and make reset links for members. Only the owner changes roles or removes people."}
        </p>
        {everyone.error ? <p className="text-sm text-destructive-text">{everyone.error.message}</p> : null}
        {everyone.loaded && people.length === 0 ? <p className="text-sm text-muted-foreground">Nobody has joined yet.</p> : null}
        <ul className="m-0 list-none divide-y divide-border/70 p-0">
          {people.map((view) => (
            <ManagerRow key={view.user.id} view={view} myRole={access.role} myId={me?.id ?? ""} />
          ))}
        </ul>
        {everyone.hasMore ? (
          <Button variant="outline" className="mt-3 min-h-11" disabled={everyone.loadingMore} onClick={() => void everyone.loadMore()}>
            Load more
          </Button>
        ) : null}
      </Panel>
    </div>
  )
}

/* ---------- what everyone else sees ------------------------------------------------ */

function MemberRow({ member }: { member: CircleMemberView }) {
  const { user, role } = member
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
      <Link href={`/u/${user.handle}`} className="flex min-w-[min(100%,16rem)] flex-1 items-center gap-3 hover:underline">
        <UserAvatar user={user} size="sm" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{user.displayName}</span>
          <span className="block text-xs text-muted-foreground">
            @{user.handle} · {joinedLine(member.joinedAt)}
            {member.writingNow ? " · writing now" : member.currentlyWriting ? ` · last wrote ${formatRelativeTime(member.currentlyWriting.updatedAt)}` : ""}
          </span>
        </span>
      </Link>
      <RoleBadge role={role} />
    </li>
  )
}

function MemberPeople() {
  const { user: me } = useSession()
  const circle = useCircleName()
  const { data: members, error } = useCloudQuery(() => getCommunity().listCircleMembers(), [], { collections: ["users", "siteRoles"] })
  const { data: access } = useCloudQuery(() => getCommunity().getMyAccess(), [], { collections: ["siteRoles"] })
  const everyone: CircleMemberView[] = members ?? []
  return (
    <div className="space-y-6">
      <Panel>
        <h2 className="text-[15px] font-semibold">Everyone in {circle}</h2>
        <p className="mb-1 text-sm text-muted-foreground">
          {members ? `${everyone.length + 1} writers, you included.` : ""} The owner and co-owners let friends in and look after the circle. If you’d like to invite someone,
          ask one of them.
        </p>
        {error ? <p className="text-sm text-destructive-text">{error.message}</p> : null}
        <ul className="m-0 list-none divide-y divide-border/70 p-0">
          {me ? (
            <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <Link href={`/u/${me.handle}`} className="flex min-w-[min(100%,16rem)] flex-1 items-center gap-3 hover:underline">
                <UserAvatar user={me} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">
                    {me.displayName} <span className="font-normal text-muted-foreground">(you)</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">@{me.handle}</span>
                </span>
              </Link>
              <RoleBadge role={access?.role ?? null} />
            </li>
          ) : null}
          {everyone.map((member) => (
            <MemberRow key={member.user.id} member={member} />
          ))}
        </ul>
        {members && everyone.length === 0 ? <p className="text-sm text-muted-foreground">You’re the first one here. The owner can invite friends.</p> : null}
      </Panel>
    </div>
  )
}

export default function PeopleSection() {
  const { data: access, error } = useCloudQuery(() => getCommunity().getMyAccess(), [], { collections: ["users", "siteRoles"] })
  if (!access) {
    return error ? (
      <EmptyNote title="Couldn’t load the circle">{error.message}</EmptyNote>
    ) : null
  }
  return access.admin ? <ManagePeople access={access} /> : <MemberPeople />
}
