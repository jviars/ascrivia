import type { AppId } from "@/lib/apps/registry"

// What picture each app has. Plain data, so a check can read it without React (scripts/app-icons-check.ts).
// The logo files are in public/apps/, with where each came from in the README beside them. They are the
// trademarks of their owners and are only here to say which service an app talks to.

export type LogoId =
  | "resend"
  | "rss"
  | "languagetool"
  | "discord"
  | "slack"
  | "telegram"
  | "google-calendar"
  | "outlook"
  | "backblaze"
  | "cloudflare"
  | "aws"
  | "wasabi"
  | "minio"

export interface Logo {
  // The service's name, for a screen reader when its logo stands alone.
  name: string
  // Where the file is served from (public/apps/).
  src: string
  // A wordmark that needs more of its tile than a round or square mark does.
  wide?: true
}

export const LOGOS: Record<LogoId, Logo> = {
  resend: { name: "Resend", src: "/apps/resend.svg" },
  rss: { name: "RSS", src: "/apps/rss.svg" },
  languagetool: { name: "LanguageTool", src: "/apps/languagetool.svg" },
  discord: { name: "Discord", src: "/apps/discord.svg" },
  slack: { name: "Slack", src: "/apps/slack.svg" },
  telegram: { name: "Telegram", src: "/apps/telegram.svg" },
  "google-calendar": { name: "Google Calendar", src: "/apps/google-calendar.svg" },
  outlook: { name: "Microsoft Outlook", src: "/apps/outlook.svg" },
  backblaze: { name: "Backblaze", src: "/apps/backblaze.svg" },
  cloudflare: { name: "Cloudflare", src: "/apps/cloudflare.svg" },
  aws: { name: "Amazon Web Services", src: "/apps/aws.svg", wide: true },
  wasabi: { name: "Wasabi", src: "/apps/wasabi.svg" },
  minio: { name: "MinIO", src: "/apps/minio.svg" },
}

// The lucide glyphs on Ascrivia's own tiles (components/settings/apps/app-icon.tsx draws them).
export type Glyph = "mailbox" | "newspaper" | "smartphone" | "backup" | "tablet" | "dictionary" | "webhook"

export type Look =
  // One service's logo on a white tile.
  | { kind: "logo"; logo: LogoId }
  // Chat posts to Discord, Slack or Telegram: all three together.
  | { kind: "chats" }
  // Today's weekday and date, like the calendar on a phone.
  | { kind: "date" }
  // One of Ascrivia's own features.
  | { kind: "glyph"; glyph: Glyph }

export const APP_LOOKS: Record<AppId, Look> = {
  email: { kind: "logo", logo: "resend" },
  "email-notifications": { kind: "glyph", glyph: "mailbox" },
  "weekly-recap": { kind: "glyph", glyph: "newspaper" },
  push: { kind: "glyph", glyph: "smartphone" },
  webhook: { kind: "chats" },
  calendar: { kind: "date" },
  rss: { kind: "logo", logo: "rss" },
  backups: { kind: "glyph", glyph: "backup" },
  kindle: { kind: "glyph", glyph: "tablet" },
  dictionary: { kind: "glyph", glyph: "dictionary" },
  languagetool: { kind: "logo", logo: "languagetool" },
}

// Chat's kinds of chat that have a logo of their own. A plain JSON web hook has none.
export const CHAT_LOGOS = ["discord", "slack", "telegram"] as const satisfies readonly LogoId[]

// Storage services the Backups app is known to work with (any S3-compatible service does), with the name each goes by.
export const STORAGE_SERVICES: { logo: LogoId; label: string }[] = [
  { logo: "backblaze", label: "Backblaze B2" },
  { logo: "cloudflare", label: "Cloudflare R2" },
  { logo: "aws", label: "Amazon S3" },
  { logo: "wasabi", label: "Wasabi" },
  { logo: "minio", label: "MinIO" },
]
