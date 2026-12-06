// The browser's side of phone and browser notifications: the circle's public key, this writer's devices, and a test
// message to them. Errors come back as AuthError with the server's words (lib/auth/circle-access.ts).

import { send } from "./circle-access"

export interface PushDevice {
  id: string
  label: string
  addedAt: string
  lastSentAt: string | null
}

/** Whether the owner has the app on, and this writer's devices. */
export const getPushDevices = () => send<{ available: boolean; devices: PushDevice[] }>("/api/apps/push/devices", { method: "GET", signedIn: true })

/** The circle's public key, which the browser needs to ask its push service for a subscription. */
export const getPushKey = () => send<{ publicKey: string }>("/api/apps/push/key", { method: "GET", signedIn: true })

/** Turns notifications on for the device that made this subscription (the browser's own `subscription.toJSON()`). */
export const addPushDevice = (subscription: unknown, label: string) =>
  send<{ device: PushDevice; devices: PushDevice[] }>("/api/apps/push/devices", { method: "POST", body: { subscription, label }, signedIn: true })

export const removePushDevice = (id: string) => send<{ devices: PushDevice[] }>("/api/apps/push/devices", { method: "DELETE", body: { id }, signedIn: true })

/** Sends a short test message to this writer's devices. Says how many it reached. */
export const sendPushTest = () => send<{ delivered: number; devices: number }>("/api/apps/push/test", { method: "POST", body: {}, signedIn: true })

/** The same short name for an address the server and the browser can both work out: SHA-256 in hex, 32 characters (lib/server/push-service.ts deviceIdOf). */
export async function deviceIdOf(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32)
}

/** A public key as the bytes the browser's subscribe() takes. */
export function keyBytes(publicKey: string): Uint8Array<ArrayBuffer> {
  const padded = publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (publicKey.length % 4)) % 4)
  const raw = atob(padded)
  const bytes = new Uint8Array(raw.length)
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index)
  return bytes
}
