import type { ReactNode } from "react"
import { AuthAside } from "@/components/auth/auth-aside"

// Signing in sits beside a bookcloth panel: the desk is waiting on the other side of the form. Setting
// the circle up and joining it say something of their own there (components/auth/auth-aside.tsx).
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-wrap bg-background">
      <AuthAside />
      <main className="flex flex-[1_1_440px] items-center justify-center px-5 py-12">
        <div className="w-full max-w-[420px]">{children}</div>
      </main>
    </div>
  )
}
