// The visitor's address, for rate limits and for what the gateway tells the sign-in service. Only what
// this deployment's own proxy says counts: anyone can send X-Real-IP or X-Forwarded-For, and a proxy
// passes on (or adds to) whatever it was sent. (From Crewtavo's lib/visitor.ts.)
//
//   On Railway   X-Real-IP, which Railway's edge sets on every request in place of the visitor's.
//                Nothing reaches a Railway service from the internet without going through it.
//   Elsewhere    the last X-Forwarded-For entry, which the web server in front adds, but only on
//                connections from this machine or a private network, where that web server connects
//                from. A connection from anywhere else came straight to the port, so its own address
//                counts.

import type { IncomingMessage } from "node:http"
import { BlockList, isIP } from "node:net"
import type { Platform } from "../lib/server/stack"

const PRIVATE = new BlockList()
for (const [network, prefix] of [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10], ["169.254.0.0", 16]] as const) {
  PRIVATE.addSubnet(network, prefix, "ipv4")
}
for (const [network, prefix] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) PRIVATE.addSubnet(network, prefix, "ipv6")

const isPrivate = (ip: string) => PRIVATE.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4")

// An address as one spelling (no port, brackets or IPv4-in-IPv6 prefix), or null when it isn't one.
export function normalizedIp(value: string | undefined): string | null {
  if (!value) return null
  let ip = value.trim()
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip)
  if (bracketed) ip = bracketed[1]
  else if (/^[\d.]+:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"))
  if (/^::ffff:[\d.]+$/i.test(ip)) ip = ip.slice(7)
  return isIP(ip) ? ip.toLowerCase() : null
}

const headerValue = (value: string | string[] | undefined) => (Array.isArray(value) ? value.join(",") : (value ?? ""))

export function visitorIp(request: Pick<IncomingMessage, "headers" | "socket">, platform: Platform): string {
  const own = normalizedIp(request.socket?.remoteAddress)
  if (platform === "railway") {
    const real = normalizedIp(headerValue(request.headers["x-real-ip"]).split(",")[0])
    if (real) return real
  } else if (own && isPrivate(own)) {
    const entries = headerValue(request.headers["x-forwarded-for"]).split(",").map((entry) => entry.trim()).filter(Boolean)
    const last = normalizedIp(entries[entries.length - 1])
    if (last) return last
  }
  return own ?? "unknown"
}
