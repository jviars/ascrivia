import type React from "react"
import type { Metadata, Viewport } from "next"
import { preload } from "react-dom"
import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { THEME_BOOT_SCRIPT } from "@/lib/appearance/theme-boot"
import { APP_NAME, STORAGE_KEYS } from "@/lib/brand"

// A circle is private: every page is for the people in it, so none of them belongs in search results
// (the server also says so on every response, lib/server/security-headers.ts).
export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "A writing and reading app that a circle of friends runs for themselves.",
  applicationName: APP_NAME,
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  // Matches Lamplight's background so the browser chrome blends into the app.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4efe6" },
    { media: "(prefers-color-scheme: dark)", color: "#171512" },
  ],
}

// The app's providers (session, appearance, sounds) live in app/(site)/layout.tsx.
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // Every page uses these two; the Latin Extended files load only when such letters appear.
  preload("/fonts/ui/hanken-grotesk-latin-wght-normal.woff2", { as: "font", type: "font/woff2", crossOrigin: "" })
  preload("/fonts/page/newsreader-latin-opsz-normal.woff2", { as: "font", type: "font/woff2", crossOrigin: "" })

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies light/dark and the saved theme pack before the first paint; see lib/appearance/theme-boot.ts. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      {/* Extensions such as Grammarly add attributes to <body> before React hydrates. */}
      <body className="font-sans antialiased" suppressHydrationWarning>
        {/* next-themes keeps the light/dark/system choice; AppearanceProvider (app/(site)/layout.tsx) owns
            the .dark class, because a one-sided theme pack can keep the app dark in light mode. */}
        <ThemeProvider
          attribute="data-mode"
          defaultTheme="system"
          enableSystem
          enableColorScheme={false}
          disableTransitionOnChange
          storageKey={STORAGE_KEYS.theme}
          themes={["light", "dark", "system"]}
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  )
}
