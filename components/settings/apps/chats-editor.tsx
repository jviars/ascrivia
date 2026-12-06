"use client"

// Chat's list of chats, for the owner: up to three, each a Discord, Slack or Telegram chat or a plain web hook. A chat's
// address or token is a secret: the page is only told its name and the last four characters, and leaving the
// address empty while editing keeps the one that's saved. Saving sends the whole list through the same route as
// every app's settings (PUT /api/apps/webhook); what's posted, and Send a test line, are on the page around it.

import { useId, useState } from "react"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { ChatIcon } from "@/components/settings/apps/app-icon"
import { Done, Problem } from "@/components/settings/apps/parts"
import type { AppPanelProps } from "@/components/settings/apps/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { saveApp } from "@/lib/auth/circle-settings"
import { notifySuccess } from "@/lib/notify"

type Preset = "discord" | "slack" | "telegram" | "json"

interface SavedChat {
  id: string
  preset: Preset
  name: string
  hint: string
}

// What the page is typing: a new chat (no id) or one being changed.
interface Draft {
  id?: string
  preset: Preset
  name: string
  url: string
  token: string
  chatId: string
}

const PRESETS: { value: Preset; label: string }[] = [
  { value: "discord", label: "Discord" },
  { value: "slack", label: "Slack" },
  { value: "telegram", label: "Telegram" },
  { value: "json", label: "Another service (a plain JSON web hook)" },
]

const LABEL: Record<Preset, string> = { discord: "Discord", slack: "Slack", telegram: "Telegram", json: "Web hook" }

const SELECT_CLASS = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

const blank = (): Draft => ({ preset: "discord", name: "", url: "", token: "", chatId: "" })

const asChats = (extra: Record<string, unknown> | null): SavedChat[] => (Array.isArray(extra?.chats) ? (extra.chats as SavedChat[]) : [])

export function ChatsEditor({ def, state, set }: Pick<AppPanelProps, "def" | "state" | "set">) {
  const saved = asChats(state.extra)
  const max = typeof state.extra?.maxChats === "number" ? state.extra.maxChats : 3
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const id = useId()

  // Saved chats go back as just their id, name and kind, which keeps their secrets; the one being edited, or a new one, carries what was typed.
  const keep = (chat: SavedChat) => ({ id: chat.id, preset: chat.preset, name: chat.name })
  const entry = (current: Draft) => ({
    ...(current.id ? { id: current.id } : {}),
    preset: current.preset,
    name: current.name,
    ...(current.preset === "telegram" ? { token: current.token, chatId: current.chatId } : { url: current.url }),
  })

  const save = async (chats: unknown[], message: string) => {
    setBusy(true)
    setProblem(null)
    setDone(null)
    try {
      const result = await saveApp(def.id, { config: { chats } })
      set(result.app)
      setDraft(null)
      setDone(message)
      notifySuccess(message)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn’t save. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const submit = () => {
    if (!draft) return
    const others = saved.filter((chat) => chat.id !== draft.id).map(keep)
    const edited = draft.id ? saved.map((chat) => (chat.id === draft.id ? entry(draft) : keep(chat))) : [...others, entry(draft)]
    void save(edited, draft.id ? "Chat saved." : "Chat added.")
  }

  const change = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch } : current))

  return (
    <div className="space-y-4" aria-label="Your chats">
      <div className="space-y-1">
        <h4 className="text-sm font-semibold">Your chats</h4>
        <p className="text-xs text-muted-foreground">Up to {max}. Their addresses are kept encrypted and are never shown again, only the last four characters.</p>
      </div>

      {saved.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-border/60 p-0">
          {saved.map((chat) => (
            <li key={chat.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="flex min-w-0 items-center gap-3">
                <ChatIcon preset={chat.preset} size="sm" />
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {chat.name} <span className="font-normal text-muted-foreground">· {LABEL[chat.preset]}</span>
                  </p>
                  <p className="break-all text-xs text-muted-foreground">{chat.hint}</p>
                </div>
              </div>
              <div className="flex gap-1">
                <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setDraft({ id: chat.id, preset: chat.preset, name: chat.name, url: "", token: "", chatId: "" })}>
                  <Pencil aria-hidden="true" />
                  Change
                </Button>
                <Button type="button" variant="ghost" className="min-h-11 text-destructive-text" disabled={busy} onClick={() => void save(saved.filter((other) => other.id !== chat.id).map(keep), "Chat removed.")}>
                  <Trash2 aria-hidden="true" />
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No chats yet.</p>
      )}

      {draft ? (
        <form
          className="space-y-4 rounded-xl border border-border/70 p-4"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-preset`}>Kind of chat</Label>
              <select id={`${id}-preset`} value={draft.preset} disabled={busy || Boolean(draft.id)} className={SELECT_CLASS} onChange={(event) => change({ preset: event.target.value as Preset, url: "", token: "", chatId: "" })}>
                {PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-name`}>Name, to tell your chats apart</Label>
              <Input id={`${id}-name`} value={draft.name} maxLength={40} disabled={busy} placeholder="Writers’ channel" className="min-h-11" onChange={(event) => change({ name: event.target.value })} />
            </div>
          </div>
          {draft.preset === "telegram" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-token`}>Bot token</Label>
                <Input id={`${id}-token`} type="password" autoComplete="off" spellCheck={false} value={draft.token} disabled={busy} className="min-h-11 font-mono" onChange={(event) => change({ token: event.target.value })} />
                <p className="text-xs text-muted-foreground">{draft.id ? "Leave empty to keep the one that’s saved. " : ""}@BotFather gives it to you when you make the bot.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-chat`}>Chat number</Label>
                <Input id={`${id}-chat`} value={draft.chatId} disabled={busy} autoComplete="off" spellCheck={false} placeholder="-1001234567890 or @yourchannel" className="min-h-11 font-mono" onChange={(event) => change({ chatId: event.target.value })} />
                <p className="text-xs text-muted-foreground">{draft.id ? "Leave empty to keep the one that’s saved. " : ""}Add the bot to the chat first. Groups have a minus sign in front.</p>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-url`}>Web hook address</Label>
              <Input
                id={`${id}-url`}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={draft.url}
                disabled={busy}
                placeholder={draft.preset === "discord" ? "https://discord.com/api/webhooks/…" : draft.preset === "slack" ? "https://hooks.slack.com/services/…" : "https://"}
                className="min-h-11 font-mono"
                onChange={(event) => change({ url: event.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                {draft.id ? "Leave empty to keep the one that’s saved. " : ""}
                {draft.preset === "json" ? "Ascrivia posts a small piece of JSON to it. It has to be a public https address." : "Anyone with this address can post to the chat, so keep it to yourself."}
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="min-h-11" disabled={busy}>
              {busy ? "Saving…" : draft.id ? "Save chat" : "Add chat"}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : saved.length < max ? (
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => setDraft(blank())}>
          <Plus aria-hidden="true" />
          Add a chat
        </Button>
      ) : null}

      {problem ? <Problem>{problem}</Problem> : null}
      {done && !draft ? <Done>{done}</Done> : null}
    </div>
  )
}
