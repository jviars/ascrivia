import type { MetadataRoute } from "next"

// A circle is private, so no crawler is asked in: every page says noindex too (app/layout.tsx), and the
// server sends X-Robots-Tag: noindex, nofollow on every response (lib/server/security-headers.ts).
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] }
}
