// Every app a circle can turn on, as plain data the browser, the server and the website's docs all read:
// its name, the words that describe it, what leaves the circle when it's on, how to set it up and the
// fields it keeps. Nothing here runs; the code for an app is in lib/server/apps/<id>.ts and its page in
// components/settings/apps/<id>-panel.tsx.
//
// Two kinds of app. A circle app is set up by the owner for everyone (Email, Chat, Backups, Word lookup,
// Grammar and spelling). A personal app is made available by the owner and then turned on by each writer
// for themselves, and it is never on for a writer who didn't. Every app is off until the owner turns it on.
//
// Every app says, in plain words, what it sends and where (`sends`). Settings → About and /about list
// the ones that are on with that line, so everyone can see where the circle's writing goes. None of
// them sends anyone's writing to an AI service.
//
// No "server-only" and no imports: the tests and the scheduler read this file too.

export type AppId =
  | "email"
  | "email-notifications"
  | "weekly-recap"
  | "push"
  | "webhook"
  | "calendar"
  | "rss"
  | "backups"
  | "kindle"
  | "dictionary"
  | "languagetool"

export type AppCategory = "Email and notifications" | "Automations" | "Calendars and feeds" | "Backups" | "Writing tools" | "Chat"

/** The order the Apps grid lists the categories in. Automations are the ones that run on their own, through another app. */
export const APP_CATEGORIES: AppCategory[] = ["Email and notifications", "Automations", "Chat", "Calendars and feeds", "Writing tools", "Backups"]

export type FieldType =
  // One line of text.
  | "text"
  // Never shown again once saved (a key, a token, a passphrase): the page shows "key ending 1a2b".
  | "secret"
  // An address; the server decides which kinds it accepts (see lib/server/outbound.ts).
  | "url"
  | "select"
  | "number"
  | "email"
  // Several of `options` at once.
  | "checks"

export interface FieldOption {
  value: string
  label: string
}

export interface FieldDef {
  key: string
  label: string
  type: FieldType
  required?: boolean
  help?: string
  placeholder?: string
  // select and checks.
  options?: FieldOption[]
  // number: the smallest and largest value. text, secret, url and email: the shortest and longest length
  // (the longest is 200 characters unless it says otherwise).
  min?: number
  max?: number
  // What a field has until someone saves another: a text, a number, or (checks) the values ticked.
  default?: string | number | string[]
  // Personal fields only: kept sealed in the database, because it's private to the writer (a Kindle address).
  private?: boolean
  // Personal fields only: the page fills it in itself (the writer's timezone, from their browser) and doesn't ask.
  hidden?: boolean
  // Secret fields only: `false` shows nothing of it once saved, not even its last four characters (a passphrase).
  hint?: false
}

export interface SetupStep {
  title: string
  text: string
  // A page to open for this step, with the words on its button.
  href?: string
  label?: string
  // Who does it: the owner (the default) when setting the app up, or each writer for themselves.
  who?: "owner" | "writer"
}

export interface AppDef {
  id: AppId
  // What the grid and the page call it.
  name: string
  category: AppCategory
  kind: "circle" | "personal"
  // A circle app each writer also turns on for themselves (Grammar and spelling).
  alsoPersonal?: true
  // Apps that have to be on first: it can't be turned on without them, and it stops when they go off.
  needs?: AppId[]
  // One line, on the card.
  summary: string
  // What it does, a paragraph at a time, on the app's page.
  about: string[]
  // What leaves the circle, and where it goes, in plain words. Shown on the card's page, in About and on /about.
  sends: string
  steps: SetupStep[]
  // The owner's settings for a circle app.
  configFields: FieldDef[]
  // Each writer's settings for a personal app.
  personalFields: FieldDef[]
  docsHref: string
  // Has a Test button for the owner: what it's called and what it checks.
  test?: { label: string; help: string }
  // Work the app does on a schedule, as a five-field cron expression in UTC (server/cron.ts). The
  // scheduler calls the app's `run` in lib/server/apps/<id>.ts then, while the app is on.
  schedule?: { cron: string; what: string }
}

const docs = (id: AppId) => `https://ascrivia.com/docs/apps/${id}/`

/** The kinds of news a writer can choose to hear about by email, in a writer's words. The sending code maps each to notification kinds. */
export const NOTIFICATION_CHOICES: FieldOption[] = [
  { value: "shares", label: "Chapters and books shared with me, and critique swaps" },
  { value: "cowriting", label: "Asked to write in a book together" },
  { value: "shelf", label: "New chapters and new books from writers I follow" },
  { value: "followups", label: "Follow-ups on my submissions" },
  { value: "replies", label: "Replies, mentions and notes on my writing" },
]

export const APPS: AppDef[] = [
  {
    id: "email",
    name: "Email (Resend)",
    category: "Email and notifications",
    kind: "circle",
    summary: "Lets the circle send email: invites, reset links and what the apps below email to people.",
    about: [
      "The circle sends email through Resend, a service that sends it over the web. It’s how a friend who forgets their password gets a reset link, how you email an invite instead of copying a link, and how every app that emails people gets its mail out.",
      "It’s optional. Without it everything else still works: invite links and reset links are shown for you to copy and send by text.",
    ],
    sends: "Who an email is for and what it says, to Resend, which delivers it.",
    steps: [
      {
        title: "Make a free Resend account",
        text: "Sign up with your email or Google account. The free plan sends up to 100 emails a day (3,000 a month), far more than a circle needs.",
        href: "https://resend.com/signup",
        label: "Sign up for Resend",
      },
      {
        title: "Add your domain",
        text: "Open Domains, press Add Domain, and type a web address you own, like yourdomain.com. Resend lists a few records to add where you bought the domain. Then wait for Resend to show Verified, usually within 15 minutes. Free addresses like Gmail can’t be used here.",
        href: "https://resend.com/domains",
        label: "Open Domains",
      },
      {
        title: "Make an API key",
        text: "Open API keys and press Create API Key. Name it Ascrivia, choose Sending access, and leave the domain on all domains. Copy the key right away: Resend only shows it once.",
        href: "https://resend.com/api-keys",
        label: "Open API keys",
      },
      {
        title: "Paste it below",
        text: "Send from can be any address on the domain you added, like circle@yourdomain.com. It doesn’t need its own inbox.",
      },
    ],
    configFields: [
      { key: "apiKey", label: "Resend API key", type: "secret", required: true, placeholder: "re_…", help: "From step 3. It starts with re_." },
      { key: "from", label: "Send from", type: "text", required: true, placeholder: "circle@yourdomain.com", help: "An address on the domain you added in step 2." },
    ],
    personalFields: [],
    docsHref: docs("email"),
    test: { label: "Send a test email", help: "Sends a short email to the address you sign in with." },
  },
  {
    id: "email-notifications",
    name: "Email me",
    category: "Automations",
    kind: "personal",
    needs: ["email"],
    summary: "Get an email when something happens for you, as it happens or once a day.",
    about: [
      "Each writer chooses for themselves: no email, an email as things happen, or one digest a day in the morning in their own timezone. They also choose which kinds of news they want.",
      "Every email has a “Stop these emails” link that works with one click, without signing in.",
    ],
    sends: "The notification line (like “Ben shared Chapter 3 with you”) and a link, to Resend, which emails it. Never chapter text.",
    steps: [
      { title: "Turn on Email (Resend)", text: "Emails go out through it, so it has to be on first." },
      {
        title: "Turn this on",
        text: "That only makes it available. Nobody gets any email until they turn it on for themselves here, and each writer can stop it again whenever they like.",
      },
      { title: "Choose how you want it", text: "Pick as it happens or a daily digest, and which kinds of news to hear about. It’s yours alone.", who: "writer" },
    ],
    configFields: [],
    personalFields: [
      {
        key: "mode",
        label: "How often",
        type: "select",
        required: true,
        default: "instant",
        options: [
          { value: "instant", label: "As it happens" },
          { value: "daily", label: "One digest a day, in the morning" },
        ],
      },
      { key: "kinds", label: "What to email me about", type: "checks", default: NOTIFICATION_CHOICES.map((choice) => choice.value), options: NOTIFICATION_CHOICES },
      { key: "timezone", label: "Your timezone", type: "text", hidden: true, help: "Taken from your browser, so the digest comes in your morning." },
    ],
    docsHref: docs("email-notifications"),
    // Hourly, because a writer's morning is a different hour in each timezone; the app sends the daily digest to whoever's morning it is.
    schedule: { cron: "5 * * * *", what: "sends each daily digest to the writers whose morning it is" },
  },
  {
    id: "weekly-recap",
    name: "Sunday recap",
    category: "Automations",
    kind: "personal",
    needs: ["email"],
    summary: "A Sunday morning email with the circle’s week and yours.",
    about: [
      "On Sunday morning, in your own timezone, you get one email: the circle’s week (words written together, sprints, new books, new threads and who joined) and your own week.",
    ],
    sends: "Counts, names and titles from the circle, to Resend, which emails them to you.",
    steps: [
      { title: "Turn on Email (Resend)", text: "The recap goes out through it, so it has to be on first." },
      { title: "Turn this on", text: "That only makes it available. Nobody gets a recap until they turn it on for themselves here." },
    ],
    configFields: [],
    personalFields: [{ key: "timezone", label: "Your timezone", type: "text", hidden: true, help: "Taken from your browser, so the recap comes on your Sunday morning." }],
    docsHref: docs("weekly-recap"),
    // Hourly, because Sunday morning is a different hour for each timezone; the app sends to whoever's morning it is.
    schedule: { cron: "10 * * * *", what: "sends the recap to whoever’s Sunday morning it is" },
  },
  {
    id: "push",
    name: "Phone and browser notifications",
    category: "Email and notifications",
    kind: "personal",
    summary: "Notes from Lucy on this phone or browser, even when Ascrivia isn’t open.",
    about: [
      "The same notes Lucy brings you in the app can arrive as a notification on a device. You turn it on for each device you want it on: this phone, that laptop’s browser.",
      "The circle makes the keys it needs by itself the first time anyone turns it on; there’s nothing to set up anywhere else. On an iPhone, add Ascrivia to your Home Screen first (iPhone with iOS 16.4 or later): notifications only work from there.",
    ],
    sends: "The notification line and a link, through your browser maker’s push service (Apple, Google or Mozilla), which delivers it to your device.",
    steps: [
      {
        title: "Turn this on",
        text: "That only makes it available. Each writer then turns it on for each of their own devices, and nothing is sent to a device that didn’t ask.",
      },
      { title: "On an iPhone, add Ascrivia to your Home Screen", text: "Open Ascrivia in Safari, press Share, then Add to Home Screen, and open it from there. Then turn notifications on.", who: "writer" },
      { title: "Turn on for this device", text: "Your browser asks if Ascrivia may send notifications. Say yes. You can turn it off for a device here at any time.", who: "writer" },
    ],
    configFields: [],
    personalFields: [],
    docsHref: docs("push"),
  },
  {
    id: "webhook",
    name: "Chat (Discord, Slack, Telegram)",
    category: "Chat",
    kind: "circle",
    summary: "Post short lines about the circle to a Discord, Slack or Telegram chat.",
    about: [
      "Add up to three chats. For each, pick Discord, Slack, Telegram or a plain web hook, and paste what that service gave you. Then choose which things get posted: someone joined, a book or chapter on the shelf, a new post on the board, a sprint planned or starting, a challenge started.",
      "It only ever posts a line and a link. Chapter text is never sent.",
    ],
    sends: "A line like “Ben added Chapter 4 to The Long Road” and a link, to the chat service you chose. Never chapter text.",
    steps: [
      {
        title: "Make a way in at your chat",
        text: "Discord: in a channel’s settings, open Integrations, then Webhooks, and make a new one. Slack: make an app with Incoming Webhooks and add it to a channel. Telegram: ask @BotFather for a new bot, then add the bot to your chat.",
      },
      { title: "Paste the address below", text: "Discord and Slack give you a web address. Telegram gives you a bot token, and you also need the number of the chat." },
      { title: "Choose what to post", text: "Tick the things the circle should tell the chat about." },
      { title: "Send a test line", text: "Save your chats, then press Send a test line. A short test line goes to each chat so you can see it arrive." },
    ],
    configFields: [
      {
        key: "events",
        label: "What to post",
        type: "checks",
        required: true,
        default: ["joined", "shelf", "board", "sprints", "challenges"],
        options: [
          { value: "joined", label: "Someone joined the circle" },
          { value: "shelf", label: "A book or chapter on the shelf" },
          { value: "board", label: "A new post on the board" },
          { value: "sprints", label: "A sprint planned or starting" },
          { value: "challenges", label: "A challenge started" },
        ],
      },
    ],
    personalFields: [],
    docsHref: docs("webhook"),
    test: { label: "Send a test line", help: "Posts a short test line to each chat you added." },
  },
  {
    id: "calendar",
    name: "Calendar feed",
    category: "Calendars and feeds",
    kind: "personal",
    summary: "A private calendar address for the circle’s sprints and challenges, and your own follow-up dates.",
    about: [
      "You get a private address that your calendar app (Google, Apple or Outlook) checks on its own, so the circle’s sprints and challenges, and your own submission follow-ups, show up next to everything else you do.",
      "The address is a secret: anyone who has it can see those events, so don’t share it. You can make a new one whenever you like, and the old one stops working.",
    ],
    sends: "Event names and times: the circle’s sprints and challenges, and your own submission follow-ups with the book’s title and where it went. To whichever calendar app fetches your private address.",
    steps: [
      { title: "Turn this on", text: "That only makes it available. Each writer gets a private address of their own when they turn it on." },
      { title: "Add the address to your calendar", text: "Copy your address, then use the Google, Apple or Outlook button for the steps.", who: "writer" },
    ],
    configFields: [],
    personalFields: [],
    docsHref: docs("calendar"),
  },
  {
    id: "rss",
    name: "Shelf feed",
    category: "Calendars and feeds",
    kind: "personal",
    summary: "A private feed of new books and chapters on the circle’s shelf, for your feed reader.",
    about: [
      "You get a private feed address for a feed reader: every new book and chapter on the circle’s shelf, as a title and a link.",
      "The address is a secret: anyone who has it can see those titles, so don’t share it. You can make a new one whenever you like, and the old one stops working.",
    ],
    sends: "Titles and links, to whichever feed reader fetches your private address.",
    steps: [
      { title: "Turn this on", text: "That only makes it available. Each writer gets a private address of their own when they turn it on." },
      { title: "Add the address to your feed reader", text: "Copy your address and paste it into the reader’s Add feed box.", who: "writer" },
    ],
    configFields: [],
    personalFields: [],
    docsHref: docs("rss"),
  },
  {
    id: "backups",
    name: "Backups",
    category: "Backups",
    kind: "circle",
    summary: "A nightly, locked backup of the whole circle, kept in storage you own.",
    about: [
      "Every night the circle makes a copy of everything in it (writing, images and sign-ins), locks it with a passphrase you choose, and puts it in storage you own: Backblaze B2, Cloudflare R2, Amazon S3, Wasabi or any other S3-compatible service. It keeps the newest few and removes the rest. You can also press Back up now.",
      "Your passphrase is the key. Ascrivia keeps it locked inside the circle’s database so the nightly backup can run while you sleep: anyone who had this server’s secret (JWT_SECRET) and its database could open that copy, but the backup files in your storage can’t be opened without the passphrase, and the storage company only ever holds files it can’t read. If the database were ever lost, that locked copy would go with it, so keep the passphrase somewhere else too, like a password manager. Nobody can recover it for you, Ascrivia’s maker included.",
    ],
    sends:
      "The whole circle (writing, images and sign-ins), locked with your passphrase before it leaves, as one file each night to the storage you chose. The storage company sees a file it can’t read, how big it is and when it was made.",
    steps: [
      { title: "Make a private bucket", text: "In your storage service, make a bucket (a folder in the cloud) and keep it private. Backblaze B2, Cloudflare R2, Amazon S3 and Wasabi all have a free or very cheap start." },
      { title: "Make a key for that bucket", text: "Make an access key that can list, add and remove files in only that bucket, and copy its key ID and secret. The service shows the secret once." },
      { title: "Fill in the form below", text: "Add the storage address (its endpoint), region, bucket and the key. Then choose a passphrase and write it down away from this circle: without it a backup can’t be opened." },
      { title: "Test the storage", text: "Save the form, then press Test the storage. Ascrivia puts a small file in the bucket, reads it back and removes it, to check the key can do all three." },
      { title: "Turn it on and make the first backup", text: "Turn Backups on, then press Back up now. After that it runs by itself every night at 03:30 UTC." },
    ],
    configFields: [
      {
        key: "endpoint",
        label: "Storage address (endpoint)",
        type: "url",
        required: true,
        placeholder: "https://s3.us-west-004.backblazeb2.com",
        help: "Your storage service shows it with the bucket. Amazon S3 needs the address for the bucket’s region, like https://s3.us-east-1.amazonaws.com.",
      },
      { key: "region", label: "Region", type: "text", required: true, placeholder: "us-west-004", help: "Cloudflare R2 uses “auto”." },
      { key: "bucket", label: "Bucket", type: "text", required: true },
      { key: "accessKeyId", label: "Key ID", type: "text", required: true },
      { key: "secretAccessKey", label: "Secret key", type: "secret", required: true },
      {
        key: "passphrase",
        label: "Backup passphrase",
        type: "secret",
        required: true,
        min: 12,
        hint: false,
        help: "At least 12 characters. Write it down away from this circle: without it, nobody can open a backup. Changing it only affects new backups; older ones still need the old one.",
      },
      { key: "keep", label: "Backups to keep", type: "number", default: 14, min: 1, max: 365, help: "Older ones are removed after each new backup. Only the backups Ascrivia made, in its own folder, are ever removed." },
    ],
    personalFields: [],
    docsHref: docs("backups"),
    test: { label: "Test the storage", help: "Writes a small file to the bucket, reads it back and removes it." },
    schedule: { cron: "30 3 * * *", what: "backs up the whole circle" },
  },
  {
    id: "kindle",
    name: "Send to Kindle",
    category: "Writing tools",
    kind: "personal",
    needs: ["email"],
    summary: "Email a book to your Kindle from the export menu.",
    about: [
      "Save your Kindle’s email address once. Then “Send to Kindle” beside the EPUB export emails the book to your Kindle as an attachment.",
      "Amazon only takes documents from addresses you’ve approved. Before your first send, add the circle’s from address to your Approved Personal Document E-mail List. The steps are below.",
    ],
    sends: "Your book file, to Resend and Amazon, each time you send.",
    steps: [
      { title: "Turn on Email (Resend)", text: "Books go out as email, so it has to be on first." },
      { title: "Turn this on", text: "That only makes it available. Each writer saves their own Kindle address before they can send." },
      {
        title: "Find your Kindle email address",
        text: "In your Amazon account, open Manage Your Content and Devices, then Preferences, then Personal Document Settings. Under Send-to-Kindle E-Mail Settings, copy your Kindle’s email address. It looks like yourname_123@kindle.com.",
        href: "https://www.amazon.com/mycd",
        label: "Open Amazon",
        who: "writer",
      },
      {
        title: "Approve the circle’s address",
        text: "On the same page, under Approved Personal Document E-mail List, add the address the circle’s email comes from. Amazon quietly drops anything from an address that isn’t on the list.",
        who: "writer",
      },
      { title: "Save your Kindle address below", text: "Then “Send to Kindle” appears beside the EPUB export.", who: "writer" },
    ],
    configFields: [],
    personalFields: [
      {
        key: "address",
        label: "Your Kindle email address",
        type: "email",
        required: true,
        private: true,
        placeholder: "yourname_123@kindle.com",
        help: "Only you can see it. It’s kept encrypted.",
      },
    ],
    docsHref: docs("kindle"),
  },
  {
    id: "dictionary",
    name: "Word lookup",
    category: "Writing tools",
    kind: "circle",
    summary: "Select a word in the editor and look up what it means and what else you could say.",
    about: [
      "In the editor, select a word and press Look up. You see its definitions and similar words. It needs no accounts or keys.",
      "It’s the circle’s: once the owner turns it on, it’s there for everyone, and only ever for the one word someone looks up.",
    ],
    sends: "Only the word you look up, to dictionaryapi.dev and Datamuse, two free services.",
    steps: [{ title: "Turn it on", text: "There’s nothing to set up. Anyone in the circle can then look up a word." }],
    configFields: [],
    personalFields: [],
    docsHref: docs("dictionary"),
    test: { label: "Look up a word", help: "Looks up one word to make sure both services answer." },
  },
  {
    id: "languagetool",
    name: "Grammar and spelling (LanguageTool)",
    category: "Writing tools",
    kind: "circle",
    alsoPersonal: true,
    summary: "Check a scene for spelling and grammar, only when you ask.",
    about: [
      "In the editor, press Check this scene and Ascrivia lists what LanguageTool found, with suggestions, and jumps to each one. It never runs on its own and never in the background.",
      "The owner chooses which LanguageTool server the circle uses, and each writer turns it on for themselves. The best choice is your own LanguageTool service in this Railway project: scenes then travel only over Railway’s private network.",
      "That service is a Java program that keeps its dictionaries in memory and runs all the time, so it uses about half a gigabyte to a little under a gigabyte. At Railway’s price for memory that is roughly $5 to $8 a month, more than the rest of a small circle costs. Settings → Usage shows the real number once it’s running. LanguageTool’s public server costs nothing, but then every scene anyone checks is sent over the internet to the company that runs it.",
    ],
    sends: "The scene you check, to the LanguageTool server the owner chose.",
    steps: [
      {
        title: "Add LanguageTool to your Railway project",
        text: "Open your Railway project and press New (or the + Create button), then Docker Image, and enter erikvl87/languagetool. Railway adds a service and starts it.",
      },
      {
        title: "Name it, and keep it private",
        text: "Open the new service’s Settings and rename it languagetool, exactly: the name is part of its private address. Don’t add a public domain. It only needs Railway’s private network.",
      },
      {
        title: "Cap its memory",
        text: "Open the service’s Variables and add Java_Xmx with the value 512m, and Java_Xms with 256m. That keeps it near half a gigabyte of working memory. Without a cap it can use more, and you pay for what it uses.",
      },
      { title: "Wait for it to start", text: "The first start takes a minute or two. When Railway shows the service as Active, it’s ready." },
      {
        title: "Paste its private address below",
        text: "Use http://languagetool.railway.internal:8010. The address only works inside this Railway project, and plain http is fine there because it never leaves Railway’s private network.",
      },
      {
        title: "Or use LanguageTool’s public server",
        text: "Use https://api.languagetool.org if you’d rather not run your own. It costs nothing, but every scene anyone checks is sent over the internet to the company that runs it, and it limits how much it checks.",
      },
      { title: "Check a sentence", text: "Save the address, then press Check a sentence. Ascrivia sends one short test sentence to make sure the server answers." },
      { title: "Turn it on for yourself", text: "Each writer turns it on for themselves. Nothing is checked until someone presses Check this scene.", who: "writer" },
    ],
    configFields: [
      {
        key: "server",
        label: "LanguageTool server address",
        type: "url",
        required: true,
        placeholder: "http://languagetool.railway.internal:8010",
        help: "A private Railway address, or https://api.languagetool.org.",
      },
    ],
    personalFields: [
      {
        key: "language",
        label: "Language",
        type: "select",
        default: "auto",
        options: [
          { value: "auto", label: "Work it out from the scene" },
          { value: "en-US", label: "English (US)" },
          { value: "en-GB", label: "English (UK)" },
          { value: "en-CA", label: "English (Canada)" },
          { value: "en-AU", label: "English (Australia)" },
          { value: "fr", label: "French" },
          { value: "de-DE", label: "German" },
          { value: "es", label: "Spanish" },
          { value: "it", label: "Italian" },
          { value: "nl", label: "Dutch" },
          { value: "pt-PT", label: "Portuguese" },
        ],
      },
    ],
    docsHref: docs("languagetool"),
    test: { label: "Check a sentence", help: "Sends one short test sentence to the server." },
  },
]

export const APP_IDS: AppId[] = APPS.map((app) => app.id)

const BY_ID = new Map<string, AppDef>(APPS.map((app) => [app.id, app]))

export const isAppId = (value: unknown): value is AppId => typeof value === "string" && BY_ID.has(value)

export function appDef(id: AppId): AppDef {
  const found = BY_ID.get(id)
  if (!found) throw new Error(`There is no app called ${id}.`)
  return found
}

/** Whether each writer can turn the app on for themselves. */
export const hasPersonalSwitch = (app: Pick<AppDef, "kind" | "alsoPersonal">): boolean => app.kind === "personal" || app.alsoPersonal === true

/** The apps of one category, in the order they're declared. */
export const appsIn = (category: AppCategory): AppDef[] => APPS.filter((app) => app.category === category)

/** What an app works through, in words for its card and page: "Needs Email (Resend)". Null when it needs nothing. */
export const needsLine = (app: Pick<AppDef, "needs">): string | null =>
  app.needs && app.needs.length > 0 ? `Needs ${app.needs.map((id) => appDef(id).name).join(" and ")}` : null
