// The address the circle lives at. Each circle has its own, so it's read when it's needed, never built
// in: Railway sets APP_URL to the circle's public address (and RAILWAY_PUBLIC_DOMAIN besides), and in
// the browser it's simply the page's own.

const blank = (value: string | undefined) => !value || !value.trim()

// What a request says about where it was sent: the proxy in front names the scheme and host it was
// asked for.
export const requestOrigin = (request: { url: string; headers: Headers }): string | null => {
  try {
    const url = new URL(request.url)
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "")
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || url.host
    return `${proto}://${host}`
  } catch {
    return null
  }
}

/**
 * The circle's address, without a trailing slash, for links that leave the page (emails, invites).
 * In the browser, the page's own origin. On the server, APP_URL, then https://RAILWAY_PUBLIC_DOMAIN,
 * then the address `request` was sent to; empty when none of them is known.
 */
export function siteUrl(request?: { url: string; headers: Headers }): string {
  if (typeof window !== "undefined" && window.location) return window.location.origin
  const env: Record<string, string | undefined> = typeof process === "undefined" ? {} : process.env
  if (!blank(env.APP_URL)) return env.APP_URL!.trim().replace(/\/+$/, "")
  if (!blank(env.RAILWAY_PUBLIC_DOMAIN)) return `https://${env.RAILWAY_PUBLIC_DOMAIN!.trim()}`
  return (request && requestOrigin(request)) ?? ""
}

/** An address on the circle's site, such as circleUrl("/books/b_1"). */
export const circleUrl = (path: string, request?: { url: string; headers: Headers }): string => {
  const base = siteUrl(request)
  return base ? new URL(path, `${base}/`).toString() : path
}
