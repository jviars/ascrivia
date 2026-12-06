import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"

// Which build is running, for /api/health and problem reports (lib/support/report-context.ts): the
// release number when the image build passes one in (ASCRIVIA_VERSION, from the version tag), or else
// package.json's; and ASCRIVIA_COMMIT when the image build passes it in, the commit Railway built from,
// or else ask git.
const commit = (() => {
  const named = process.env.ASCRIVIA_COMMIT || process.env.RAILWAY_GIT_COMMIT_SHA
  if (named) return named.slice(0, 12)
  try {
    return execSync("git rev-parse --short=12 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim()
  } catch {
    return ""
  }
})()
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"))

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: {
    ASCRIVIA_VERSION: process.env.ASCRIVIA_VERSION?.trim() || version,
    ASCRIVIA_COMMIT: commit,
    ASCRIVIA_BUILT_AT: new Date().toISOString(),
  },
  images: { unoptimized: true },
  // The database driver holds sockets open and runs on Node's own net and tls, so the routes load it
  // from node_modules (which ships with the server) instead of each bundling a copy.
  serverExternalPackages: ["postgres"],
  // The server adds the security headers (lib/server/security-headers.ts, server.ts); nothing needs to
  // know what built the site.
  poweredByHeader: false,
  // Admin became Settings → People, Circle and Inbox. The same ?tab= names work, so an old link or a
  // bookmark lands on the right section (and ?kind= on the Inbox) with its query kept.
  async redirects() {
    return [
      { source: "/admin", destination: "/settings?tab=people", permanent: false, missing: [{ type: "query", key: "tab" }] },
      { source: "/admin", destination: "/settings", permanent: false },
      { source: "/admin/:path*", destination: "/settings?tab=people", permanent: false },
    ]
  },
  async headers() {
    return [
      {
        // Classics' text and covers. Ascrivia asks for them with ?v=<version> (lib/classics/catalog.ts),
        // so a changed file gets a new address and browsers can keep each one for a year.
        source: "/classics/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ]
  },
  turbopack: {
    resolveAlias: {
      // html-to-docx imports Node builtins. Webpack polyfilled these by default;
      // Turbopack does not yet honor experimental.fallbackNodePolyfills.
      fs: { browser: "./empty.ts" },
      crypto: { browser: "next/dist/compiled/crypto-browserify" },
      path: { browser: "next/dist/compiled/path-browserify" },
      util: { browser: "next/dist/compiled/util" },
      events: { browser: "next/dist/compiled/events" },
      stream: { browser: "next/dist/compiled/stream-browserify" },
      http: { browser: "next/dist/compiled/stream-http" },
      https: { browser: "next/dist/compiled/https-browserify" },
      url: { browser: "next/dist/compiled/native-url" },
      punycode: { browser: "next/dist/compiled/punycode" },
      zlib: { browser: "next/dist/compiled/browserify-zlib" },
      buffer: { browser: "next/dist/compiled/buffer" },
      process: { browser: "next/dist/build/polyfills/process.js" },
    },
  },
}

export default nextConfig
