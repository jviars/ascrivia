// The first-run guide on the desk ("Getting started"), and the plain words about how paying for a circle on
// Railway works. A new owner and a new member land on the desk (/home?welcome=1) and see a short checklist
// instead of a blank page; the guide stays until every step is done or the writer hides it.
//
// Everything here is plain data and pure functions, so the screen and the tests share them: which steps a
// writer gets, when each is done, whether the guide shows at all, and the explainer's text. What the server
// knows is in GuideReply (lib/server/getting-started.ts builds it for GET /api/guide); the desk adds the
// one fact only it has, whether the writer has a project yet.
//
// A step is "done" from real state where there is some (an invite link exists, an app is on, a project
// exists). Where there isn't (looking at Appearance, reading the explainer) the server keeps a mark that
// the writer did it, per writer, so a hidden or finished guide stays that way on every device.
//
// The words about Railway's prices come from lib/hosting.ts and the README ("What it costs"), never new numbers.

import { appDef, type AppId } from "./apps/registry"
import { RAILWAY_PAGES, RAILWAY_PLANS, RAILWAY_PRICES_CHECKED, RAILWAY_PRICING_PAGE, RAILWAY_TRIAL } from "./hosting"
import type { UsagePlatform } from "./usage"

/** The steps a writer can be shown: the owner's, then the member's. */
export const GUIDE_STEP_IDS = ["keys", "costs", "invite", "apps", "write", "look", "hello", "shelf", "hear"] as const
export type GuideStepId = (typeof GUIDE_STEP_IDS)[number]

/** What the server may be told a writer did: a step, or that they've seen Settings → Usage's explainer open. */
export const GUIDE_MARKS = [...GUIDE_STEP_IDS, "usage"] as const
export type GuideMark = (typeof GUIDE_MARKS)[number]

export const isGuideMark = (value: unknown): value is GuideMark => typeof value === "string" && (GUIDE_MARKS as readonly string[]).includes(value)

/** Opening one of these Settings sections counts as visiting the step (the settings page tells the server). */
export const VISIT_MARKS: Record<string, GuideMark[]> = {
  apps: ["apps", "hear"],
  appearance: ["look"],
}

/** Steps with no state of their own to read: pressing their button counts as doing them. */
export const MARK_ON_OPEN: GuideStepId[] = ["apps", "look", "hello", "shelf", "hear"]

/** The personal apps the member's last step names, in the order it names them. */
export const HEAR_APPS: AppId[] = ["email-notifications", "push"]

/** What the server knows that steps are worked out from. */
export interface GuideFacts {
  /** The owner connected Railway in Settings → Usage. */
  railwayConnected: boolean
  /** An invite link exists, or someone besides the owner has joined. */
  invited: boolean
  /** Apps that are on for the circle. */
  appsOn: AppId[]
  /** Personal apps this writer turned on for themselves. */
  mineOn: AppId[]
  /** This writer has started a thread or replied on the board. */
  posted: boolean
}

/** What GET /api/guide says to a signed-in member of the circle. Nothing in it is secret. */
export interface GuideReply {
  /** The writer hid the guide. */
  hidden: boolean
  marks: GuideMark[]
  platform: UsagePlatform
  /** Only the owner gets the owner's steps; co-owners and members get the member's. */
  role: "owner" | "admin" | null
  /** The owner's name, for the member's "Mara runs ... and pays for it". Null when it isn't easy to say. */
  owner: string | null
  facts: GuideFacts
}

export interface GuideStep {
  id: GuideStepId
  title: string
  /** One line: why it matters. */
  why: string
  button: string
  /** Where the button goes. Null opens the explainer instead. */
  href: string | null
  done: boolean
  optional: boolean
}

export const isOwnerGuide = (role: GuideReply["role"]): boolean => role === "owner"

export interface StepInput {
  reply: GuideReply
  circleName: string
  /** The writer has a project. The desk knows it; the server doesn't. */
  hasProject: boolean
}

/** The steps this writer gets, in order, each with whether it's done. */
export function guideSteps({ reply, circleName, hasProject }: StepInput): GuideStep[] {
  const { facts, marks } = reply
  const marked = (id: GuideMark) => marks.includes(id)

  if (isOwnerGuide(reply.role)) {
    const steps: GuideStep[] = [
      {
        id: "keys",
        title: "Your spare keys are saved.",
        why: "They’re how you get back in if you forget your password.",
        button: "See your account",
        href: "/settings?tab=account",
        done: true,
        optional: false,
      },
    ]
    // Railway bills the owner; anywhere else there's nothing to explain.
    if (reply.platform === "railway") {
      steps.push({
        id: "costs",
        title: "How paying for your circle works",
        why: "Railway bills you, not your friends, and its free trial ends, so it’s worth knowing now.",
        button: "Read how it works",
        href: null,
        done: marked("costs") || facts.railwayConnected,
        optional: false,
      })
    }
    steps.push(
      {
        id: "invite",
        title: "Invite your friends.",
        why: "Make a link, choose how long it lasts, and send it by text.",
        button: "Make an invite link",
        href: "/settings?tab=people",
        done: facts.invited,
        optional: false,
      },
      {
        id: "apps",
        title: "Choose your apps",
        why: "Email lets invites and reset links be emailed, and Backups copies the circle to storage you own.",
        button: "Choose apps",
        href: "/settings?tab=apps",
        done: marked("apps") || facts.appsOn.length > 0,
        optional: true,
      },
      {
        id: "write",
        title: "Start writing.",
        why: "A project is private until you share it.",
        button: "New project",
        href: "/new",
        done: hasProject,
        optional: false,
      },
      {
        id: "look",
        title: "Make it yours",
        why: "Pick a theme for the page you write on, and visit the Stationer.",
        button: "Choose a look",
        href: "/settings?tab=appearance",
        done: marked("look"),
        optional: true,
      },
    )
    return steps
  }

  const offered = HEAR_APPS.filter((id) => facts.appsOn.includes(id))
  return [
    {
      id: "write",
      title: "Start writing: it’s private until you share it.",
      why: "Nobody sees a project until you choose to share it.",
      button: "New project",
      href: "/new",
      done: hasProject,
      optional: false,
    },
    {
      id: "hello",
      title: `Say hello to ${circleName}.`,
      why: "Tell the others what you’re working on.",
      button: "Open the board",
      href: "/community",
      done: facts.posted || marked("hello"),
      optional: false,
    },
    {
      id: "shelf",
      title: "Find the shelf.",
      why: "Chapters and books the circle has put up to read are all in the library.",
      button: "Open the library",
      href: "/library",
      done: marked("shelf"),
      optional: false,
    },
    {
      id: "hear",
      title: "Choose how you hear about things",
      why:
        offered.length > 0
          ? `Each of these is off until you turn it on: ${offered.map((id) => appDef(id).name).join(", ")}.`
          : "Pick a theme for the page you write on, and how Ascrivia looks for you.",
      button: offered.length > 0 ? "Choose" : "Choose a look",
      href: offered.length > 0 ? "/settings?tab=apps" : "/settings?tab=appearance",
      // Opening Appearance only counts when that's where this step points (it marks "look", not "hear").
      done: facts.mineOn.some((id) => HEAR_APPS.includes(id)) || (offered.length > 0 ? marked("hear") : marked("look")),
      optional: true,
    },
  ]
}

export interface GuideProgress {
  done: number
  total: number
  /** The first step still to do, which the screen makes prominent. */
  next: GuideStep | null
  complete: boolean
}

export function guideProgress(steps: GuideStep[]): GuideProgress {
  const done = steps.filter((step) => step.done).length
  return { done, total: steps.length, next: steps.find((step) => !step.done) ?? null, complete: done === steps.length }
}

/**
 * Whether the guide shows on the desk: until every step is done or the writer hides it. `forced` is a writer
 * who asked for it back (Settings → About), so it shows even when everything is done.
 */
export function guideShows(reply: Pick<GuideReply, "hidden">, steps: GuideStep[], forced = false): boolean {
  if (forced) return true
  return !reply.hidden && !guideProgress(steps).complete
}

/** The one line members see about who pays. The owner's name is left out when it isn't known. */
export function memberPaysLine(circleName: string, owner: string | null): string {
  return owner ? `${owner} runs ${circleName} and pays for it. You don’t pay anything.` : `${circleName} is run, and paid for, by its owner. You don’t pay anything.`
}

/**
 * Where the circle runs, in a line, for an owner whose circle isn't on Railway (Railway's cost step is dropped).
 * `onThisComputer` is a circle opened at localhost.
 */
export function elsewhereLine(platform: UsagePlatform, onThisComputer: boolean): string | null {
  if (platform === "railway") return null
  if (onThisComputer) return "Your circle runs on this computer, so only people who can reach it can join."
  return "Your circle runs on a computer you look after, not on Railway. Keeping it running, and backed up, is up to you."
}

/* ---------- how paying for a circle on Railway works --------------------------------------------- */

export interface CostsPoint {
  id: "free" | "trial" | "plans" | "choose" | "limit" | "usage" | "chip"
  title: string
  body: string
  /** A Railway page that does what the point says. */
  link?: { label: string; href: string }
}

const dollars = (n: number) => `$${n}`

/** The pages the explainer links to: Railway's own, or the project-specific ones when the circle knows them. */
export interface CostsPages {
  usage: string
  upgrade: string
}

/**
 * "How paying for your circle works", in the order an owner needs it. The numbers are lib/hosting.ts's
 * (RAILWAY_PLANS, RAILWAY_TRIAL) and the words about a stopped circle are the docs'. `onUsagePage` reads
 * "this page" instead of "Settings → Usage" when it's shown there.
 */
export function costsExplainer(circleName: string, options: { pages?: CostsPages; onUsagePage?: boolean } = {}): CostsPoint[] {
  const pages = options.pages ?? RAILWAY_PAGES
  const { free, hobby } = RAILWAY_PLANS
  return [
    {
      id: "free",
      title: "Ascrivia is free.",
      body: `Railway runs ${circleName} in your own account, and anything there is to pay is billed to you, the owner. Nobody else pays anything unless you ask them to chip in.`,
    },
    {
      id: "trial",
      title: "The first stretch is free.",
      body: `Railway’s free trial lasts ${RAILWAY_TRIAL.days} days or ${dollars(RAILWAY_TRIAL.credit)} of credit, whichever comes first.`,
    },
    {
      id: "plans",
      title: `After that, Railway’s ${free.name} plan covers a quiet circle.`,
      body: `It includes ${dollars(free.included)} of usage a month with no card, and a quiet circle uses about $2 to $3. A month that goes past it stops the circle until the next one. ${free.name} gives the database 0.5 GB and no address of your own, and Railway may put the circle to sleep when it’s quiet. Railway’s ${hobby.name} plan is ${dollars(hobby.price)} a month and includes ${dollars(hobby.included)} of usage, so the bill is usually just the ${dollars(hobby.price)}, and it adds your own address, up to 5 GB, and a circle that stays on. A busy circle can go a little over, and you pay the difference.`,
    },
    {
      id: "choose",
      title: "Before the trial ends, choose a plan in Railway.",
      body: `Railway doesn’t choose one for you. When the trial ends it stops the circle’s services, the address stops answering, and Railway deletes a stopped trial’s data 30 days later. Open your workspace’s plans on Railway and choose ${free.name} (no card) or ${hobby.name} (with a card), then redeploy the services if Railway doesn’t start them on its own.`,
      link: { label: "Choose a plan on Railway", href: pages.upgrade },
    },
    {
      id: "limit",
      title: `On ${hobby.name}, set a spending limit.`,
      body: "Railway can switch your projects off when a month’s usage reaches an amount you choose, so a busy month never surprises you. The least it allows is $10, and it stops the circle too, so set it well above what the circle normally costs. You can also ask Railway to just email you at a lower amount.",
      link: { label: "Set a spending limit on Railway", href: pages.usage },
    },
    {
      id: "usage",
      title: "See the real numbers.",
      body: `${options.onUsagePage ? "This page shows" : "Settings → Usage shows"} what ${circleName} is using once you connect Railway. It takes one button, and Ascrivia only reads that one project’s usage, never your card or billing details. Lucy tells you when the trial is ending, the bill is heading over the plan, or the disk is filling.`,
    },
    {
      id: "chip",
      title: "Friends can chip in.",
      body: "Settings → Circle has a note where you can say how, and Usage shows each writer’s share.",
    },
  ]
}

/** Under Railway's numbers: they were right when this was written, and Railway's page has what's current. */
export const costsAsOf = {
  text: `These are Railway’s prices and plans as of ${RAILWAY_PRICES_CHECKED}, when this was written. Railway changes them from time to time, so check its pricing page for what it offers now.`,
  link: { label: "Railway’s pricing", href: RAILWAY_PRICING_PAGE },
}

/** The one paragraph a co-owner or member sees on Settings → Usage. */
export function memberCostsParagraph(circleName: string, owner: string | null): string {
  const who = owner ?? "the owner"
  return `${owner ?? "The owner"} runs ${circleName} on Railway and pays Railway for it. Ascrivia is free, so you don’t pay anything unless ${who} asks the friends to chip in. This page shows what the circle is using.`
}
