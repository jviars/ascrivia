"use client"

import { Suspense, useEffect } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowRight, BellRing, ChevronDown, Plus, Send, Timer } from "lucide-react"
import { useSignedInUser } from "@/components/account/session-provider"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { ActivityFeed } from "@/components/community/activity-feed"
import { BadgeMedal } from "@/components/community/badge-icon"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { localStatus, useChallengeSync } from "@/components/community/challenges"
import { SectionTitle } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { GettingStarted } from "@/components/guide/getting-started"
import { BookCover, GoalBar, WeekChart, coverColorFor } from "@/components/lamplight"
import { ProjectCover } from "@/components/project-cover"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { STREAK_WORDS_PER_DAY } from "@/lib/appearance/writing-streak"
import { getCommunity, getProjectStore } from "@/lib/cloud/client"
import { BADGES, badgeProgress } from "@/lib/community/badges"
import { formatRelativeTime } from "@/lib/community/text"
import { whereYouLeftOff } from "@/lib/desk"
import { submissionStats, WAITING } from "@/lib/submissions"
import { DAILY_WORD_GOALS } from "@/lib/user-preferences"

const greeting = (hour: number) => {
  if (hour < 5) return "Writing late"
  if (hour < 12) return "Good morning"
  if (hour < 18) return "Good afternoon"
  return "Good evening"
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`

// One line under the greeting, about showing up rather than output.
function streakLine(days: number, todayCounts: boolean): string {
  if (days === 0) return "Every book starts with a single sitting. Tonight’s a good one."
  if (todayCounts) return days === 1 ? "You’ve written today. That’s how streaks start." : `${plural(days, "day", "days")} in a row, today included.`
  return `${plural(days, "day", "days")} in a row. Today makes ${(days + 1).toLocaleString()}.`
}

function HomeContent() {
  const user = useSignedInUser()
  const params = useSearchParams()
  const celebrate = useBadgeCelebration()
  const { streak, dailyWordGoal, setDailyWordGoal } = useAppearance()
  const community = getCommunity()
  const circleName = useCircleName()
  const { data: projects } = useCloudQuery(() => getProjectStore().list(), [], { collections: ["projects"] })
  const { data: shared } = useCloudQuery(() => community.listSharedWithMe(), [], { collections: ["shares", "projects", "users"] })
  const { data: stats } = useCloudQuery(() => community.getMyStats(), [], { collections: ["projects", "badgeAwards", "threads", "sprints", "shares"] })
  const { data: awards } = useCloudQuery(() => community.listAwards(), [], { collections: ["badgeAwards"] })
  useChallengeSync()
  const { data: challenges } = useCloudQuery(() => community.listChallenges(), [], { collections: ["challenges", "challengeEntries"] })
  const myChallenges = (challenges ?? []).filter((view) => view.mine && localStatus(view.challenge) === "running")
  const latest = projects?.[0]
  const { data: latestRecord } = useCloudQuery(
    () => (latest ? getProjectStore().get(latest.id) : Promise.resolve(null)),
    [latest?.id, latest?.revision],
    { collections: ["projects"], enabled: Boolean(latest) },
  )
  const leftOff = latestRecord ? whereYouLeftOff(latestRecord.project) : null
  // Where books are out on submission, and follow-ups that are due (lib/submissions.ts).
  const { data: submissions } = useCloudQuery(() => community.listSubmissions(), [], { collections: ["submissions"] })
  const todayKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`
  const followUpsDue = (submissions ?? []).filter((submission) => WAITING.has(submission.status) && submission.followUpOn && submission.followUpOn <= todayKey).length
  const latestOut = latest ? submissionStats((submissions ?? []).filter((submission) => submission.projectId === latest.id)) : null

  // Catch up on keepsakes earned elsewhere (for example, words written before this visit).
  useEffect(() => {
    celebrate()
  }, [celebrate])

  // /home?guide=1 brings the first-run guide back (Settings → About). Once it has, the address is just /home again.
  const bringingGuideBack = params.get("guide") === "1"
  useEffect(() => {
    if (!bringingGuideBack) return
    const url = new URL(window.location.href)
    url.searchParams.delete("guide")
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`)
  }, [bringingGuideBack])

  const earned = new Set((awards ?? []).map((award) => award.badgeId))
  const nextBadges = stats
    ? BADGES.filter((badge) => !earned.has(badge.id) && !badge.secret)
        .map((badge) => ({ badge, progress: badgeProgress(badge, stats), detail: badge.progress(stats) }))
        .sort((left, right) => right.progress - left.progress)
        .slice(0, 3)
    : []
  const now = new Date()
  const firstName = user.displayName.split(" ")[0]
  const goal = dailyWordGoal
  const toGo = Math.max(0, goal - streak.todayWords)

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          <UserAvatar user={user} size="lg" className="hidden sm:inline-flex" />
          <div>
            <div className="text-sm text-muted-foreground">{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div>
            <h1 className="mt-1 font-serif text-[2.6rem] font-medium leading-[1.04] tracking-[-0.015em] sm:text-[2.9rem]">
              {greeting(now.getHours())}, {firstName}.
            </h1>
            <p className="mt-1.5 text-base text-muted-foreground">{streakLine(streak.days, streak.todayCounts)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {followUpsDue > 0 ? (
            <Button variant="outline" asChild>
              <Link href="/submissions">
                <BellRing />
                {plural(followUpsDue, "follow-up due", "follow-ups due")}
              </Link>
            </Button>
          ) : null}
          <Button variant="bookcloth" className="rounded-xl" asChild>
            <Link href="/new">
              <Plus />
              New project
            </Link>
          </Button>
        </div>
      </header>

      <GettingStarted
        name={firstName}
        circleName={circleName}
        hasProject={projects ? projects.length > 0 : null}
        welcome={params.get("welcome") === "1"}
        bringBack={bringingGuideBack}
      />

      <div className="flex flex-wrap gap-5">
        <section
          aria-labelledby="continue-title"
          className="flex min-w-0 flex-[2_1_520px] flex-col gap-6 rounded-[22px] bg-card p-6 shadow-[0_0_0_1px_hsl(var(--border)),0_20px_40px_-28px_rgb(60_40_20/0.35)] sm:flex-row sm:p-7"
        >
          {latest ? (
            <>
              <ProjectCover size="md" projectId={latest.id} coverMediaId={latest.coverMediaId} title={latest.name} author={user.displayName} className="hidden sm:flex" />
              <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                <div className="text-xs font-semibold uppercase tracking-[0.1em] text-primary">Pick up where you left off</div>
                <h2 id="continue-title" className="font-serif text-[1.9rem] font-medium leading-tight">
                  {latest.name}
                </h2>
                <div className="text-sm text-muted-foreground">
                  {leftOff ? (
                    <>
                      {leftOff.parentTitle ? `${leftOff.parentTitle} · ` : ""}
                      {leftOff.documentTitle} · edited {formatRelativeTime(leftOff.lastModified)}
                    </>
                  ) : (
                    <>
                      {plural(latest.wordCount, "word", "words")} · edited {formatRelativeTime(latest.updatedAt)}
                    </>
                  )}
                </div>
                {leftOff ? (
                  <p className="font-serif text-[19px] leading-relaxed text-foreground/85">
                    {leftOff.closingLines}
                    <span aria-hidden="true" className="ml-1 inline-block h-[1em] w-0.5 translate-y-[0.15em] bg-primary" />
                  </p>
                ) : (
                  <p className="font-serif text-lg text-muted-foreground">A blank page, waiting.</p>
                )}
                {latestOut && latestOut.waiting > 0 ? (
                  <Link href="/submissions" className="flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Out with {plural(latestOut.waiting, "agent or magazine", "agents and magazines")}
                    {latestOut.requests > 0 ? `, ${latestOut.requests} asked for more` : ""}
                  </Link>
                ) : null}
                {leftOff && leftOff.wordTarget > leftOff.wordCount ? (
                  <p className="text-sm text-muted-foreground">
                    {plural(leftOff.wordTarget - leftOff.wordCount, "word", "words")} from this scene’s target.
                  </p>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-2.5">
                  <Button size="lg" asChild>
                    <Link href={`/write/${latest.id}`}>
                      Keep writing
                      <ArrowRight />
                    </Link>
                  </Button>
                  {projects && projects.length > 1 ? (
                    <Button size="lg" variant="ghost" asChild>
                      <Link href="/projects">Something else</Link>
                    </Button>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <div className="text-xs font-semibold uppercase tracking-[0.1em] text-primary">Your desk is ready</div>
              <h2 id="continue-title" className="font-serif text-[1.9rem] font-medium leading-tight">
                What are you working on?
              </h2>
              <p className="text-muted-foreground">Start a project. It stays private until you decide to share it.</p>
              <Button size="lg" asChild>
                <Link href="/new">Start your first project</Link>
              </Button>
            </div>
          )}
        </section>

        <section aria-labelledby="today-title" className="flex min-w-0 flex-[1_1_300px] flex-col gap-3.5 rounded-[22px] bg-secondary p-6 shadow-[0_0_0_1px_hsl(var(--border))]">
          <div className="flex items-baseline justify-between">
            <h2 id="today-title" className="text-[15px] font-semibold">
              Today
            </h2>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="-mr-2 inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[12.5px] text-muted-foreground hover:bg-overlay/5 hover:text-foreground"
                  aria-label={goal > 0 ? `Daily goal: ${plural(goal, "word", "words")}. Change it` : "Set a daily goal"}
                >
                  {goal > 0 ? `Goal: ${plural(goal, "word", "words")}` : "Set a daily goal"}
                  <ChevronDown className="h-3 w-3" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">New words each day, across every project</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={String(goal)} onValueChange={(value) => setDailyWordGoal(Number(value))}>
                  {DAILY_WORD_GOALS.map((option) => (
                    <DropdownMenuRadioItem key={option} value={String(option)}>
                      {option === 0 ? "No daily goal" : plural(option, "word", "words")}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex items-baseline gap-2.5">
            <span className="font-serif text-[3.25rem] leading-none tabular-nums">{streak.todayWords.toLocaleString()}</span>
            <span className="text-muted-foreground">
              {streak.todayWords === 1 ? "word" : "words"} so far{goal > 0 && toGo > 0 ? ` · ${toGo.toLocaleString()} to go` : goal > 0 ? " · goal met" : ""}
            </span>
          </div>
          {goal > 0 ? <GoalBar value={streak.todayWords} goal={goal} /> : null}
          <WeekChart week={streak.week} goal={goal} className="mt-1.5" />
          {myChallenges.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-2.5 border-t border-border p-0 pt-3.5">
              {myChallenges.slice(0, 3).map(({ challenge, mine }) => (
                <li key={challenge.id}>
                  <Link href={`/challenges/${challenge.id}`} className="block space-y-1.5 rounded-lg hover:opacity-80">
                    <span className="flex items-baseline justify-between gap-2 text-[13px]">
                      <span className="truncate font-semibold">{challenge.title}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {(mine?.words ?? 0).toLocaleString()} / {challenge.goal.target.toLocaleString()}
                      </span>
                    </span>
                    <GoalBar value={mine?.words ?? 0} goal={challenge.goal.target} tone={mine?.finishedAt ? "sage" : "spine"} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <Button variant="outline" className="mt-auto rounded-xl" asChild>
            <Link href={latest ? `/write/${latest.id}?sprint=1` : "/new"}>
              <Timer />
              Start a writing sprint
            </Link>
          </Button>
          <p className="text-xs text-muted-foreground">A day counts toward your streak at {STREAK_WORDS_PER_DAY} new words.</p>
        </section>
      </div>

      {projects && projects.length > 0 ? (
        <section aria-labelledby="shelf-title">
          <SectionTitle action={<Link href="/projects">All projects</Link>}>
            <span id="shelf-title">Your shelf</span>
          </SectionTitle>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4">
            {projects.slice(0, 3).map((project) => (
              <Link
                key={project.id}
                href={`/write/${project.id}`}
                className="group flex gap-3.5 rounded-[18px] bg-card p-3.5 shadow-[0_0_0_1px_hsl(var(--border))] transition-transform duration-200 hover:-translate-y-0.5"
              >
                <ProjectCover size="sm" projectId={project.id} coverMediaId={project.coverMediaId} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-serif text-[19px] font-medium">{project.name}</span>
                  <span className="text-[13px] text-muted-foreground">{plural(project.wordCount, "word", "words")}</span>
                  <span className="mt-auto text-[12.5px] text-muted-foreground">Edited {formatRelativeTime(project.updatedAt)}</span>
                </span>
              </Link>
            ))}
            <Link
              href="/new"
              className="flex min-h-[112px] items-center justify-center gap-2 rounded-[18px] text-muted-foreground shadow-[inset_0_0_0_1.5px_hsl(var(--input))] transition-colors hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
              Start something new
            </Link>
          </div>
        </section>
      ) : null}

      <div className="flex flex-wrap items-start gap-5">
        <section aria-labelledby="people-title" className="min-w-0 flex-[2_1_520px] rounded-[22px] bg-card px-6 pb-3 pt-5 shadow-[0_0_0_1px_hsl(var(--border))]">
          <SectionTitle className="mb-2">
            <span id="people-title">What {circleName} has been up to</span>
          </SectionTitle>
          <ActivityFeed />
        </section>

        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-5">
          {shared && shared.length > 0 ? (
            <section aria-labelledby="waiting-title" className="rounded-[22px] bg-ribbon-draft/15 p-5 shadow-[0_0_0_1px_hsl(var(--ribbon-draft)/0.35)]">
              <h2 id="waiting-title" className="text-[15px] font-semibold">
                Waiting on you
              </h2>
              <ul className="mt-3 flex flex-col gap-3">
                {shared.slice(0, 3).map((entry) => (
                  <li key={entry.shareId}>
                    <Link href={entry.projectId ? `/write/${entry.projectId}` : `/read/${entry.shareId}`} className="group flex items-center gap-3">
                      <BookCover size="xs" color={coverColorFor(entry.shareId)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-serif text-[17px] font-medium group-hover:underline">{entry.projectName}</span>
                        <span className="block truncate text-[13px] text-muted-foreground">
                          {entry.owner.displayName} {entry.projectId ? "writes it with you" : "shared it"} · {formatRelativeTime(entry.updatedAt)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Button variant="bookcloth" className="mt-4 w-full rounded-xl" asChild>
                <Link href={shared[0].projectId ? `/write/${shared[0].projectId}` : `/read/${shared[0].shareId}`}>
                  {shared[0].projectId ? "Write together" : "Start reading"}
                </Link>
              </Button>
            </section>
          ) : null}

          {nextBadges.length > 0 ? (
            <section aria-labelledby="keepsakes-title" className="rounded-[22px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))]">
              <div className="mb-3 flex items-baseline justify-between">
                <h2 id="keepsakes-title" className="text-[15px] font-semibold">
                  Next keepsakes
                </h2>
                <Link href="/badges" className="text-sm font-semibold">
                  All keepsakes
                </Link>
              </div>
              <ul className="flex flex-col gap-3">
                {nextBadges.map(({ badge, progress, detail }) => (
                  <li key={badge.id} className="flex items-center gap-3">
                    <BadgeMedal badgeId={badge.id} earned={false} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{badge.name}</p>
                      <GoalBar value={progress * 100} goal={100} tone="sage" className="mt-1" />
                    </div>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {detail.current.toLocaleString()}/{detail.target.toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <HomeContent />
    </Suspense>
  )
}
