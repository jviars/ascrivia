"use client"

// The writer's side of phone and browser notifications: this device's permission, the button that turns
// notifications on for it (asking the browser, adding the service worker and subscribing), and the list of every
// device they turned them on for, each of which they can remove. Only they see and change it.
//
// An iPhone only allows notifications from a site added to its Home Screen (iOS 16.4 or later), so there the page
// says that first and doesn't offer a button that can't work.

import { useCallback, useEffect, useState } from "react"
import { BellRing, Smartphone } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { Done, Problem } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"
import { Button } from "@/components/ui/button"
import { addPushDevice, deviceIdOf, getPushDevices, getPushKey, keyBytes, removePushDevice, sendPushTest, type PushDevice } from "@/lib/auth/push-client"
import { formatRelativeTime } from "@/lib/community/text"
import { notifyFailure, notifySuccess } from "@/lib/notify"

type Support = "checking" | "ok" | "home-screen" | "unsupported"

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)

const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

/** What this browser can do about notifications, and what to tell the writer if it can't yet. */
function supportNow(): Support {
  if (typeof window === "undefined") return "checking"
  // iPhones and iPads only have it once the site is on the Home Screen.
  if (isApple() && !isInstalled()) return "home-screen"
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window ? "ok" : "unsupported"
}

/** A short name for this device, for the list ("Safari on iPhone"). */
function deviceLabel(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser"
  const system = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "this device"
  return `${browser} on ${system}`
}

const toBase64Url = (buffer: ArrayBuffer | null): string => {
  if (!buffer) return ""
  let binary = ""
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function PushDevices({ state, set }: Pick<AppPanelProps, "state" | "set">) {
  const [support, setSupport] = useState<Support>("checking")
  const [permission, setPermission] = useState<NotificationPermission | null>(null)
  const [devices, setDevices] = useState<PushDevice[] | null>(null)
  // The id of this browser's own subscription, if it has one.
  const [thisId, setThisId] = useState<string | null>(null)
  const [busy, setBusy] = useState<"on" | "off" | "test" | string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [tested, setTested] = useState<string | null>(null)

  const load = useCallback(async () => {
    const now = supportNow()
    setSupport(now)
    if (now === "ok") setPermission(Notification.permission)
    try {
      setDevices((await getPushDevices()).devices)
    } catch (error) {
      setDevices([])
      setProblem(error instanceof Error ? error.message : "Couldn’t read your devices just now.")
    }
    if (now !== "ok") return
    try {
      const registration = await navigator.serviceWorker.getRegistration("/")
      const subscription = await registration?.pushManager.getSubscription()
      setThisId(subscription ? await deviceIdOf(subscription.endpoint) : null)
    } catch {
      setThisId(null)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const mine = Boolean(thisId && devices?.some((device) => device.id === thisId))
  // The card says "On for you" while any device is on, and "Off" when the last is removed.
  const showCard = (list: PushDevice[]) => set({ ...state, mine: { on: list.length > 0 } })

  const turnOn = async () => {
    setBusy("on")
    setProblem(null)
    setTested(null)
    try {
      // The browser's question has to be asked from the click itself.
      const answer = await Notification.requestPermission()
      setPermission(answer)
      if (answer !== "granted") throw new Error("Your browser didn’t allow notifications. If you said no by mistake, allow them for this site in your browser’s settings, then try again.")
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" })
      await navigator.serviceWorker.ready
      const { publicKey } = await getPushKey()
      let subscription = await registration.pushManager.getSubscription()
      // One made for other keys (the circle's were made again) can't be sent to.
      if (subscription && toBase64Url(subscription.options.applicationServerKey) !== publicKey) {
        await subscription.unsubscribe()
        subscription = null
      }
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
      const added = await addPushDevice(subscription.toJSON(), deviceLabel())
      setDevices(added.devices)
      setThisId(await deviceIdOf(subscription.endpoint))
      showCard(added.devices)
      notifySuccess("Notifications are on for this device.")
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn’t turn notifications on for this device. Try again.")
    } finally {
      setBusy(null)
    }
  }

  const remove = async (id: string, isThis: boolean) => {
    setBusy(id)
    setProblem(null)
    setTested(null)
    try {
      if (isThis) {
        const registration = await navigator.serviceWorker.getRegistration("/")
        await (await registration?.pushManager.getSubscription())?.unsubscribe()
        setThisId(null)
      }
      const left = await removePushDevice(id)
      setDevices(left.devices)
      showCard(left.devices)
      notifySuccess(isThis ? "Notifications are off for this device." : "That device was removed.")
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn’t work. Try again.")
    } finally {
      setBusy(null)
    }
  }

  const test = async () => {
    setBusy("test")
    setProblem(null)
    setTested(null)
    try {
      const result = await sendPushTest()
      setTested(result.delivered > 0 ? `A test went to ${result.delivered === 1 ? "your device" : `${result.delivered} of your ${result.devices} devices`}. It should show up in a moment.` : "The test didn’t reach any device. Your browser’s notification service may be slow. Try again in a minute.")
    } catch (error) {
      notifyFailure(error instanceof Error ? error.message : "The test didn’t go through.")
    } finally {
      setBusy(null)
    }
  }

  if (support === "checking" || devices === null) return <div className="h-32 animate-pulse rounded-2xl bg-overlay/5" aria-hidden="true" />

  return (
    <Panel className="space-y-5">
      <div>
        <h3 className="font-serif text-xl font-medium">For you</h3>
        <p className="mt-1 text-sm text-muted-foreground">Notes from Lucy on the devices you choose, even when Ascrivia isn’t open. Only you can change this. Nothing is sent to a device you didn’t turn it on for.</p>
      </div>

      {support === "home-screen" ? (
        <div className="space-y-2 rounded-xl bg-warning/12 px-3 py-3 text-sm text-warning-text">
          <p className="flex items-center gap-2 font-semibold">
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            On an iPhone or iPad, add Ascrivia to your Home Screen first
          </p>
          <p>Open Ascrivia in Safari, press the Share button, then Add to Home Screen, and open Ascrivia from there. Notifications only work from the Home Screen app, and need iOS 16.4 or later. Then come back to this page and turn them on.</p>
        </div>
      ) : null}
      {support === "unsupported" ? <Problem>This browser can’t show notifications from a website. Try another browser on this device, or turn them on from your phone.</Problem> : null}
      {support === "ok" && permission === "denied" ? <Problem>Notifications are blocked for this site in your browser’s settings. Allow them there, then reload this page.</Problem> : null}

      {devices.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-border/60 p-0" aria-label="Your devices">
          {devices.map((device) => {
            const isThis = device.id === thisId
            return (
              <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {device.label}
                    {isThis ? <span className="text-muted-foreground"> · this device</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Added {formatRelativeTime(device.addedAt)}
                    {device.lastSentAt ? `. Last note ${formatRelativeTime(device.lastSentAt)}.` : "."}
                  </p>
                </div>
                <Button type="button" variant="ghost" className="min-h-11" disabled={busy !== null} onClick={() => void remove(device.id, isThis)}>
                  {busy === device.id ? "Removing…" : isThis ? "Turn off here" : "Remove"}
                </Button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No device yet.</p>
      )}

      {problem ? <Problem>{problem}</Problem> : null}
      {tested ? <Done>{tested}</Done> : null}

      <div className="flex flex-wrap items-center gap-2">
        {support === "ok" && !mine ? (
          <Button type="button" className="min-h-11" disabled={busy !== null || permission === "denied"} onClick={() => void turnOn()}>
            <BellRing aria-hidden="true" />
            {busy === "on" ? "Turning on…" : "Turn on for this device"}
          </Button>
        ) : null}
        {devices.length > 0 ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null} onClick={() => void test()}>
            {busy === "test" ? "Sending…" : "Send me a test"}
          </Button>
        ) : null}
      </div>
    </Panel>
  )
}
