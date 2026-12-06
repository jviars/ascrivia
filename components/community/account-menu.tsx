"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Award, BookOpen, CalendarRange, FolderOpen, Home, KeyRound, LifeBuoy, Lightbulb, LogOut, Settings, Store, Trophy, User as UserIcon, type LucideIcon, Send } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { UserAvatar } from "@/components/community/user-avatar"
import { FeedbackDialog } from "@/components/support/feedback-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { getAuth } from "@/lib/cloud/client"
import { notifyError } from "@/lib/notify"
import { ACCOUNT_SETTINGS_HREF, SETTINGS_HREF } from "@/lib/settings-links"
import { FEATURE_REQUEST_URL } from "@/lib/support/feedback"
import { cn } from "@/lib/utils"

interface AccountMenuProps {
  // Runs before leaving the current page (the editor saves first). Returning false stays put.
  beforeLeave?: () => Promise<boolean>
  // The editor opens its own Settings, with the project's sections; elsewhere the menu opens the app's.
  onOpenSettings?: () => void
  className?: string
  // "spine" sits on the bookcloth navigation: an avatar with a ring, and a menu that opens toward the page.
  variant?: "default" | "spine"
  // Phones label the avatar in the bottom bar.
  showLabel?: boolean
  // What the navigation beside the menu already shows (its sections, and whether it has its own Settings
  // button), so the menu doesn't repeat it.
  alongside?: { hrefs: string[]; settings?: boolean }
}

interface MenuPage {
  href: string
  label: string
  icon: LucideIcon
  badge?: number
}

export function AccountMenu({ beforeLeave, onOpenSettings, className, variant = "default", showLabel = false, alongside }: AccountMenuProps) {
  const { user } = useSession()
  const router = useRouter()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  // Set while the menu closes to open a feedback dialog, so the menu leaves focus in the dialog's text box.
  const openingDialog = useRef(false)
  const openFeedback = () => {
    openingDialog.current = true
    setFeedbackOpen(true)
  }

  if (!user) return null

  const leave = async (action: () => void | Promise<void>) => {
    if (beforeLeave && !(await beforeLeave())) {
      notifyError("Your latest changes aren't saved yet, so you're staying here. Try Save first.")
      return
    }
    await action()
  }

  const go = (href: string) => void leave(() => router.push(href))

  // Editing your profile starts from the profile itself.
  const pages: MenuPage[] = [
    { href: "/home", label: "Home", icon: Home },
    { href: "/projects", label: "Your projects", icon: FolderOpen },
    { href: "/submissions", label: "Submissions", icon: Send },
    { href: "/shared", label: "Shared with you", icon: BookOpen },
    { href: "/challenges", label: "Challenges", icon: Trophy },
    { href: `/u/${user.handle}`, label: "Your profile", icon: UserIcon },
    { href: "/badges", label: "Keepsakes", icon: Award },
    { href: "/year", label: "Your year in writing", icon: CalendarRange },
    { href: "/stationer", label: "Stationer", icon: Store },
  ].filter((page) => !alongside?.hrefs.includes(page.href))

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {variant === "spine" ? (
            <button
              type="button"
              className={cn(
                "flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-spine-muted transition-colors hover:bg-spine-active hover:text-spine-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-foreground/70 data-[state=open]:bg-spine-active",
                className,
              )}
              aria-label={`Account menu for ${user.displayName}`}
            >
              <UserAvatar user={user} size="sm" className="ring-2 ring-spine ring-offset-0 shadow-[0_0_0_3.5px_hsl(var(--ribbon-draft))]" />
              {showLabel ? <span aria-hidden="true">You</span> : null}
            </button>
          ) : (
            <button
              type="button"
              className={cn("soft-hover-box inline-flex items-center rounded-full p-0.5", className)}
              aria-label={`Account menu for ${user.displayName}`}
            >
              <UserAvatar user={user} size="sm" />
            </button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          side={variant === "spine" && !showLabel ? "right" : undefined}
          sideOffset={variant === "spine" ? 10 : undefined}
          className="w-60"
          onCloseAutoFocus={(event) => {
            if (!openingDialog.current) return
            openingDialog.current = false
            event.preventDefault()
          }}
        >
          <DropdownMenuLabel className="flex items-center gap-3 py-2">
            <UserAvatar user={user} size="md" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{user.displayName}</span>
              <span className="block truncate text-xs font-normal text-muted-foreground">@{user.handle}</span>
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {pages.map(({ href, label, icon: Icon, badge }) => (
            <DropdownMenuItem key={href} onSelect={() => go(href)}>
              <Icon className="mr-2 h-4 w-4" />
              {label}
              {badge ? <span className="ml-auto rounded-full bg-primary px-1.5 text-[11px] font-bold leading-5 text-primary-foreground">{badge}</span> : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {alongside?.settings ? null : (
            <DropdownMenuItem onSelect={() => (onOpenSettings ? onOpenSettings() : go(SETTINGS_HREF))}>
              <Settings className="mr-2 h-4 w-4" />
              Settings and themes
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => go(ACCOUNT_SETTINGS_HREF)}>
            <KeyRound className="mr-2 h-4 w-4" />
            Account and sign-in
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={openFeedback}>
            <LifeBuoy className="mr-2 h-4 w-4" />
            Report a problem
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={FEATURE_REQUEST_URL} target="_blank" rel="noreferrer">
              <Lightbulb className="mr-2 h-4 w-4" />
              Request a feature
            </a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() =>
              void leave(async () => {
                await getAuth().signOut()
                router.push("/")
              })
            }
          >
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    </>
  )
}

export function SignInLinks({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Button variant="ghost" size="sm" className="min-h-11 rounded-full" asChild>
        <Link href="/login">Sign in</Link>
      </Button>
    </div>
  )
}
