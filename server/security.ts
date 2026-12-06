// Puts the security headers (lib/server/security-headers.ts) on every response this server sends,
// Next's and the gateway's alike. Which ones a response gets depends on its content type, which is
// only settled when its headers are written, so they're added then.

import type { IncomingMessage, ServerResponse } from "node:http"
import { securityHeaders } from "../lib/server/security-headers"
import { pathOf } from "./http"

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim() || undefined

// A header's value as text: Node keeps some as lists or numbers.
const asText = (value: unknown): string | null => (value === undefined || value === null ? null : String(Array.isArray(value) ? value[0] : value))

// The content type among writeHead's arguments, which may carry the headers as an object or a flat list.
const contentTypeIn = (args: unknown[]): string | null => {
  for (const arg of args) {
    if (Array.isArray(arg)) {
      for (let index = 0; index + 1 < arg.length; index += 2) if (String(arg[index]).toLowerCase() === "content-type") return asText(arg[index + 1])
    } else if (arg && typeof arg === "object") {
      for (const [name, value] of Object.entries(arg)) if (name.toLowerCase() === "content-type") return asText(value)
    }
  }
  return null
}

export function secureResponse(request: IncomingMessage, response: ServerResponse, dev: boolean) {
  const page = {
    host: first(request.headers["x-forwarded-host"]) ?? request.headers.host ?? "localhost",
    https: first(request.headers["x-forwarded-proto"]) === "https",
    path: pathOf(request.url),
    dev,
  }
  const writeHead = response.writeHead as (...args: unknown[]) => ServerResponse
  // Every way of sending a response (res.end, res.write, a stream) writes its headers through here.
  response.writeHead = function (this: ServerResponse, ...args: unknown[]) {
    if (!this.headersSent) {
      const contentType = contentTypeIn(args.slice(1)) ?? asText(this.getHeader("content-type"))
      for (const [name, value] of Object.entries(securityHeaders({ ...page, contentType }))) this.setHeader(name, value)
      this.removeHeader("x-powered-by")
    }
    return writeHead.apply(this, args)
  } as ServerResponse["writeHead"]
}
