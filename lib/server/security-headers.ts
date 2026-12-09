// The headers every page and file from the server carries (server.ts adds them to each response):
// browsers keep to HTTPS, the site can't be framed by another one, files are taken as the type they
// say they are, nothing is listed by search engines (a circle is private), and pages may only run
// scripts and open connections to the places the app actually uses (a Content Security Policy).
//
// Pages are prerendered, so scripts can't carry a per-request nonce; inline scripts (the theme boot
// script and Next's own) stay allowed, and the policy's work is everything else: no scripts from
// other sites, no plugins, no <base> or form tricks, and connections only to the circle's own address,
// where sign-in and the writing rooms are too. Writers' research can link images and PDFs from
// anywhere, so those may load from any https: address.
//
// A pure function, so the tests check it without a server. No "server-only": server.ts imports it.

export interface PageAddress {
  // The address the page was asked for, as the browser sees it: "circle.up.railway.app" or "localhost:3000".
  host: string
  // Whether the browser came over HTTPS (the proxy in front says so in X-Forwarded-Proto).
  https: boolean
  // The path, such as "/write" or "/api/media/img_abc".
  path: string
  // The response's content type, when it's known.
  contentType?: string | null
  // Next's development server, whose React needs eval for its error overlay.
  dev?: boolean
}

// The Content Security Policy for a page. Writing rooms are WebSockets on the page's own address
// (/collab/), so connections go there and nowhere else. WebAssembly may run ('wasm-unsafe-eval' lets a
// page compile it, and nothing else: no eval of scripts) for Listen's Paradee voice, which runs on the
// device (lib/read-aloud/paradee.worker.ts).
export function contentSecurityPolicy({ host, https, dev = false }: Pick<PageAddress, "host" | "https" | "dev">): string {
  const rooms = `${https ? "wss:" : "ws:"}//${host}`
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    `connect-src 'self' ${rooms}`,
    "frame-src 'self' https: data: blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ")
}

// Uploaded images are served as plain images: nothing in one can run, even opened on its own.
export const MEDIA_POLICY = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"

const isHtml = (contentType: string | null | undefined) => String(contentType ?? "").toLowerCase().includes("text/html")

// The headers for one response. The policy goes on pages and on uploaded images; scripts, styles and
// data don't need one.
export function securityHeaders(page: PageAddress): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    // Everything in a circle is for its members, so nothing is offered to search engines.
    "X-Robots-Tag": "noindex, nofollow",
  }
  // Only over HTTPS, and only for this address: an owner's own domain may have other sites under it
  // that aren't on HTTPS.
  if (page.https) headers["Strict-Transport-Security"] = "max-age=31536000"
  // Uploaded images, and the pictures in readers' own books (app/api/books/[id]/pictures).
  if (page.path.startsWith("/api/media/") || /^\/api\/books\/[^/]+\/pictures\//.test(page.path)) headers["Content-Security-Policy"] = MEDIA_POLICY
  else if (isHtml(page.contentType)) headers["Content-Security-Policy"] = contentSecurityPolicy(page)
  return headers
}
