"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Bell } from "lucide-react"
import { UserAvatar } from "@/components/community/user-avatar"
import { Lucy } from "@/components/lucy/lucy"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { NotificationView } from "@/lib/community/api"
import { notificationHref } from "@/lib/community/notification-text"
import { formatRelativeTime } from "@/lib/community/text"
import { deliverNotifications } from "@/lib/lucy/courier"
import { cn } from "@/lib/utils"

const destinationFor = (view: NotificationView): string => notificationHref(view.notification, view.actor.handle)

// "spine" sits on the bookcloth navigation and opens toward the page.
export function NotificationsBell({ variant = "default" }: { variant?: "default" | "spine" }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const { data, reload } = useCloudQuery(() => getCommunity().listNotifications(), [], { collections: ["notifications", "users"] })
  // Replies, mentions and sprint reminders arrive while the page sits open, not only on the next visit.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reload()
    }, 90_000)
    return () => window.clearInterval(timer)
  }, [reload])
  // Lucy brings the important ones over as they arrive (lib/lucy/courier.ts).
  useEffect(() => {
    if (data) deliverNotifications(data, destinationFor)
  }, [data])
  const notifications = data ?? []
  const unread = notifications.filter((view) => !view.notification.read).length

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next && unread > 0) void getCommunity().markNotificationsRead()
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "relative inline-flex items-center justify-center",
            variant === "spine"
              ? "h-11 w-11 rounded-xl text-spine-muted transition-colors hover:bg-spine-active hover:text-spine-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-foreground/70 data-[state=open]:bg-spine-active data-[state=open]:text-spine-foreground"
              : "soft-hover-box h-9 w-9 rounded-full",
          )}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <Bell className={variant === "spine" ? "h-[21px] w-[21px]" : "h-4 w-4"} strokeWidth={variant === "spine" ? 1.6 : 2} />
          {unread > 0 ? (
            <span
              className={cn(
                "absolute inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-4 text-primary-foreground",
                variant === "spine" ? "right-1.5 top-1.5 ring-2 ring-spine" : "right-1 top-1",
              )}
            >
              {unread > 9 ? "9+" : unread}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side={variant === "spine" ? "right" : undefined}
        sideOffset={variant === "spine" ? 10 : undefined}
        className="w-[min(380px,calc(100vw-1.5rem))] p-0"
      >
        <div className="border-b border-border px-4 py-3">
          <p className="font-serif text-lg font-medium">Notifications</p>
        </div>
        <ul className="max-h-[60vh] overflow-y-auto py-1">
          {notifications.length === 0 ? (
            <li className="flex flex-col items-center gap-3 px-4 py-7 text-center text-sm text-muted-foreground">
              <Lucy pose="sleep" scale={2} />
              Nothing yet. Replies, mentions, cheers, shares and new chapters of books you follow show up here.
            </li>
          ) : (
            notifications.map((view) => (
              <li key={view.notification.id}>
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-start gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-overlay/5",
                    !view.notification.read && "bg-primary/5",
                  )}
                  onClick={() => {
                    handleOpenChange(false)
                    router.push(destinationFor(view))
                  }}
                >
                  <UserAvatar user={view.actor} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{view.actor.displayName}</span> {view.notification.label}
                    <span className="mt-0.5 block text-xs text-muted-foreground">{formatRelativeTime(view.notification.createdAt)}</span>
                  </span>
                  {!view.notification.read ? <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" /> : null}
                </button>
              </li>
            ))
          )}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
