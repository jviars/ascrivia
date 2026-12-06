// What the Chat app posts and how each service wants it: the five kinds of news a circle can post (someone
// joined, a book or chapter on the shelf, a post on the board, a sprint planned or starting, a challenge
// started), put into a sentence, and the sentence put into the request each service takes (Discord's webhook,
// Slack's incoming webhook, a Telegram bot, or a plain JSON webhook).
//
// A line is a sentence and a link: who did it, a title, a time. It is never chapter text. Titles and names
// are written by people in the circle, so each service's own formatting is escaped (so a title can't bold
// the rest of the line or make a link), and an @everyone in a title can't ping anyone: Discord is told to
// allow no mentions, and Slack's angle brackets are escaped.
//
// Pure functions, so the tests can check the exact request for each service. No "server-only".

export type Preset = "discord" | "slack" | "telegram" | "json"

export const PRESETS: { value: Preset; label: string }[] = [
  { value: "discord", label: "Discord" },
  { value: "slack", label: "Slack" },
  { value: "telegram", label: "Telegram" },
  { value: "json", label: "Web hook" },
]

export const presetLabel = (preset: Preset): string => PRESETS.find((entry) => entry.value === preset)?.label ?? preset

/** What the owner can choose to post, by the registry's `events` values. */
export type ChatTopic = "joined" | "shelf" | "board" | "sprints" | "challenges"

export type ChatEvent = { circle: string; path: string } & (
  | { kind: "joined"; who: string }
  | { kind: "book"; who: string; title: string }
  | { kind: "chapters"; who: string; title: string; chapters: string[] }
  | { kind: "thread"; who: string; title: string }
  | { kind: "sprint-planned"; who: string; title: string; startsAt: string; minutes: number }
  | { kind: "sprint-starting"; title: string; minutes: number }
  | { kind: "challenge-started"; who: string; title: string; words: number; endsOn: string }
)

export const topicOf = (event: ChatEvent): ChatTopic => {
  switch (event.kind) {
    case "joined":
      return "joined"
    case "book":
    case "chapters":
      return "shelf"
    case "thread":
      return "board"
    case "sprint-planned":
    case "sprint-starting":
      return "sprints"
    case "challenge-started":
      return "challenges"
  }
}

/* ---------- the sentence --------------------------------------------------------------------------- */

// How a service writes a name, a title and a moment.
interface Style {
  name: (text: string) => string
  title: (text: string) => string
  time: (iso: string) => string
}

const plain = (text: string) => text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Fri 6 Nov, 20:00 UTC": for a service that can't show a time in each reader's own zone. */
export function utcTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const hh = String(date.getUTCHours()).padStart(2, "0")
  const mm = String(date.getUTCMinutes()).padStart(2, "0")
  return `${WEEKDAY[date.getUTCDay()]} ${date.getUTCDate()} ${MONTH[date.getUTCMonth()]}, ${hh}:${mm} UTC`
}

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000)

// Discord and Slack both turn a time into each reader's own, with their own markup.
const STYLES: Record<Preset, Style> = {
  discord: {
    name: (text) => `**${escapeDiscord(plain(text))}**`,
    title: (text) => `*${escapeDiscord(plain(text))}*`,
    time: (iso) => (Number.isFinite(unix(iso)) ? `<t:${unix(iso)}:f>` : utcTime(iso)),
  },
  slack: {
    name: (text) => `*${escapeSlack(plain(text))}*`,
    title: (text) => `_${escapeSlack(plain(text))}_`,
    time: (iso) => (Number.isFinite(unix(iso)) ? `<!date^${unix(iso)}^{date_short_pretty} at {time}|${utcTime(iso)}>` : utcTime(iso)),
  },
  telegram: { name: plain, title: (text) => `“${plain(text)}”`, time: utcTime },
  json: { name: plain, title: (text) => `“${plain(text)}”`, time: utcTime },
}

/** Backslashes before the characters Discord reads as formatting, so a title is only ever text. */
export const escapeDiscord = (text: string): string => text.replace(/([\\*_~|`>#[\]()<])/g, "\\$1")

/** Slack's three special characters as it wants them written. */
export const escapeSlack = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const minutesWord = (minutes: number) => `${minutes}-minute`

/** The sentence for an event, written for one service. */
export function sentence(event: ChatEvent, preset: Preset): string {
  const s = STYLES[preset]
  switch (event.kind) {
    case "joined":
      return `${s.name(event.who)} joined ${s.title(event.circle)}.`
    case "book":
      return `${s.name(event.who)} put a new book on the shelf: ${s.title(event.title)}.`
    case "chapters":
      return event.chapters.length === 1
        ? `${s.name(event.who)} added ${s.title(event.chapters[0])} to ${s.title(event.title)}.`
        : `${s.name(event.who)} added ${event.chapters.length} new chapters to ${s.title(event.title)}.`
    case "thread":
      return `${s.name(event.who)} started a new post on the board: ${s.title(event.title)}.`
    case "sprint-planned":
      return `${s.name(event.who)} planned a ${minutesWord(event.minutes)} sprint, ${s.title(event.title)}, for ${s.time(event.startsAt)}.`
    case "sprint-starting":
      return `The ${minutesWord(event.minutes)} sprint ${s.title(event.title)} is starting now.`
    case "challenge-started":
      return `${s.name(event.who)}’s challenge ${s.title(event.title)} has started: ${event.words.toLocaleString("en-US")} words by ${event.endsOn}.`
  }
}

/* ---------- the request ---------------------------------------------------------------------------- */

export interface Chat {
  id: string
  preset: Preset
  // What the owner calls it, to tell them apart in the app.
  name: string
  // Discord, Slack and JSON: the web hook's address. Secret: it lets anyone post.
  url?: string
  // Telegram: the bot's token (secret) and the chat to post to.
  token?: string
  chatId?: string
}

export interface ChatRequest {
  url: string
  method: "POST"
  headers: Record<string, string>
  body: string
}

const JSON_HEADERS = { "content-type": "application/json" }

/**
 * The request that posts `event` to `chat`. `link` is the whole address of the thing it's about, or empty when the
 * circle doesn't know its own address (the line then goes without one).
 */
export function chatRequest(chat: Chat, event: ChatEvent, link: string, at: Date): ChatRequest {
  const { circle, path: _path, ...details } = event
  return build(chat, sentence(event, chat.preset), link, circle, { event: topicOf(event), details }, at)
}

/** The test line: no event, just proof the chat is set up. */
export function testRequest(chat: Chat, circle: string, at: Date): ChatRequest {
  return build(chat, `This is a test line from ${STYLES[chat.preset].title(circle)}. If you can read it, the chat is set up.`, "", circle, { event: "test", details: {} }, at)
}

function build(chat: Chat, text: string, link: string, circle: string, json: Record<string, unknown>, at: Date): ChatRequest {
  switch (chat.preset) {
    case "discord":
      return {
        url: chat.url ?? "",
        method: "POST",
        headers: JSON_HEADERS,
        // The circle's name as the poster, and no @mentions allowed whatever a title says.
        body: JSON.stringify({ username: plain(circle).slice(0, 80) || "Ascrivia", content: `${text}${link ? `\n${link}` : ""}`.slice(0, 2000), allowed_mentions: { parse: [] } }),
      }
    case "slack":
      return {
        url: chat.url ?? "",
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ text: `${text}${link ? `\n<${link}|Open it>` : ""}`, unfurl_links: false, unfurl_media: false }),
      }
    case "telegram":
      return {
        url: `https://api.telegram.org/bot${chat.token ?? ""}/sendMessage`,
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ chat_id: chat.chatId ?? "", text: `${text}${link ? `\n${link}` : ""}`.slice(0, 4000), disable_web_page_preview: true }),
      }
    case "json":
      return {
        url: chat.url ?? "",
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ source: "ascrivia", circle, ...json, text, link: link || null, at: at.toISOString() }),
      }
  }
}

/* ---------- what came back ------------------------------------------------------------------------- */

export interface ChatAnswer {
  status: number
  body: string
}

export type ChatResult = { ok: true } | { ok: false; words: string; retry: boolean }

/** Whether the service took the line, and if not, what to tell the owner. `retry`: worth trying again in a minute. */
export function chatResult(chat: Chat, answer: ChatAnswer): ChatResult {
  const who = `${chat.name} (${presetLabel(chat.preset)})`
  if (answer.status >= 200 && answer.status < 300) {
    // Telegram answers 200 with { ok: false } for some refusals.
    if (chat.preset === "telegram" && /"ok"\s*:\s*false/.test(answer.body)) return { ok: false, words: telegramWords(who, answer.body), retry: false }
    return { ok: true }
  }
  if (answer.status === 429) return { ok: false, words: `${who} asked Ascrivia to slow down (too many lines at once). It will try again in a minute.`, retry: true }
  if (answer.status >= 500) return { ok: false, words: `${who} is having trouble right now (it said ${answer.status}). Ascrivia will try again in a minute.`, retry: true }
  if (chat.preset === "telegram") return { ok: false, words: telegramWords(who, answer.body), retry: false }
  if (answer.status === 404 || answer.status === 410) {
    return { ok: false, words: `${who} says that web hook doesn’t exist any more (it said ${answer.status}). It may have been deleted. Make a new one, and replace the address in Chat.`, retry: false }
  }
  if (answer.status === 401 || answer.status === 403) {
    return { ok: false, words: `${who} didn’t accept the line (it said ${answer.status}). The web hook may have been turned off or its address changed. Make a new one, and replace the address in Chat.`, retry: false }
  }
  return { ok: false, words: `${who} didn’t accept the line (it said ${answer.status}).`, retry: false }
}

function telegramWords(who: string, body: string): string {
  const description = /"description"\s*:\s*"([^"]{1,200})"/.exec(body)?.[1] ?? ""
  if (/unauthorized|not found/i.test(description) && !/chat/i.test(description)) return `${who} says the bot token isn’t right. Ask @BotFather for it again (/token) and replace it in Chat.`
  if (/chat not found/i.test(description)) return `${who} can’t find that chat. Add the bot to the chat first, and check the chat’s number.`
  if (/blocked|kicked|not a member|forbidden/i.test(description)) return `${who}: the bot isn’t allowed to post in that chat. Add it to the chat again.`
  return `${who} didn’t accept the line${description ? ` (it said “${description}”)` : ""}.`
}

/* ---------- checking what the owner typed --------------------------------------------------------- */

const DISCORD_HOSTS = ["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"]
const SLACK_HOSTS = ["hooks.slack.com", "hooks.slack-gov.com"]

export const MAX_CHATS = 3

/** Whether this is the address a Discord web hook has. */
export function isDiscordHook(address: string): boolean {
  try {
    const url = new URL(address)
    return url.protocol === "https:" && DISCORD_HOSTS.includes(url.hostname) && /^\/api\/webhooks\/\d{5,25}\/[A-Za-z0-9_-]{20,120}\/?$/.test(url.pathname)
  } catch {
    return false
  }
}

/** Whether this is the address a Slack incoming web hook has. */
export function isSlackHook(address: string): boolean {
  try {
    const url = new URL(address)
    return url.protocol === "https:" && SLACK_HOSTS.includes(url.hostname) && /^\/(services|workflows)\/[A-Za-z0-9/_-]{8,120}$/.test(url.pathname)
  } catch {
    return false
  }
}

/** A Telegram bot token: the bot's number, a colon and a long secret. */
export const isBotToken = (token: string): boolean => /^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(token)

/** A Telegram chat: its number (groups have a minus sign) or a public channel's @name. */
export const isChatId = (value: string): boolean => /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(value)
