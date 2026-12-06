"use client"

import type { ReactNode } from "react"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { Button } from "@/components/ui/button"
import type { SetupStatus } from "@/hooks/use-setup-status"

const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-secondary px-1.5 py-0.5 text-[13px]">{children}</code>

interface Explained {
  title: string
  summary: string
  steps: ReactNode[]
}

// What's wrong and what to do about it, in words for whoever put the circle online, and for the Railway
// project or docker compose folder they'd do it in (from Crewtavo's setup page).
function explain(status: SetupStatus): Explained {
  const railway = status.platform === "railway"
  const compose = status.platform === "compose"
  const restart = railway ? (
    <>
      In your Railway project, open the <strong>ascrivia</strong> service, then <strong>Deployments</strong>, and choose <strong>Redeploy</strong>.
    </>
  ) : compose ? (
    <>
      In the Ascrivia folder, run <Code>npm run instance -- stop</Code>, then <Code>npm run instance</Code>.
    </>
  ) : (
    <>Stop Ascrivia and start it again.</>
  )
  const services = railway ? (
    <>
      Open your Railway project and check that the <strong>db</strong> and <strong>auth</strong> services both say <strong>Active</strong>. If one has crashed, open it and choose <strong>Redeploy</strong>.
    </>
  ) : compose ? (
    <>
      In the Ascrivia folder, run <Code>npm run instance</Code>, which starts any service that stopped. <Code>npm run instance -- logs</Code> shows what each one says.
    </>
  ) : (
    <>
      Check that the circle&rsquo;s database and sign-in service are running (<Code>npm run dev:stack</Code> starts them on this computer).
    </>
  )
  const fail = (summary: string, steps: ReactNode[]): Explained => ({ title: "Ascrivia needs a little help to start", summary, steps })

  if (status.database === "starting") {
    return {
      title: "Ascrivia is starting up",
      summary: "It's getting its database ready. The first start takes a minute or two, and this page moves on by itself.",
      steps: [],
    }
  }

  if (status.database === "migration_failed") {
    switch (status.migration?.problem) {
      case "services_not_ready":
        return fail("The database or the sign-in service didn't start in time.", [services, restart])
      case "wrong_password":
        return fail("Ascrivia couldn't get into its database. This happens when the database password was changed after the first start.", [
          railway ? (
            <>
              In Railway, open the <strong>db</strong> service&rsquo;s <strong>Variables</strong> and put back the original <Code>POSTGRES_PASSWORD</Code>. The other services read it from there.
            </>
          ) : (
            <>
              Put the original <Code>POSTGRES_PASSWORD</Code> back in the <Code>.env.instance</Code> file next to <Code>docker-compose.yml</Code>.
            </>
          ),
          restart,
        ])
      case "unreachable":
        return fail("Ascrivia can't reach its database.", [services, restart])
      case "bad_url":
        return fail("The database address Ascrivia was given isn't valid.", [
          railway ? (
            <>
              On the <strong>ascrivia</strong> service, check <Code>DATABASE_URL</Code> under <strong>Variables</strong>. The template sets it; if it was edited, put the template&rsquo;s value back.
            </>
          ) : (
            <>
              Check <Code>DATABASE_URL</Code> in <Code>docker-compose.yml</Code>.
            </>
          ),
          restart,
        ])
      default:
        return fail("Setting up the database failed. That's a problem in Ascrivia itself, not in anything you did.", [
          <>
            Send this to whoever helps with your circle: <Code>{status.migration?.detail ?? "unknown error"}</Code>
          </>,
          <>Once it&rsquo;s fixed, redeploy. Your writing is safe: each step either finishes completely or not at all.</>,
        ])
    }
  }

  if (status.database === "not_connected") {
    return fail("Ascrivia is running on its own, without its database and sign-in service.", [
      railway ? (
        <>Deploy Ascrivia from its Railway template, which includes everything it needs.</>
      ) : (
        <>
          Run <Code>npm run instance</Code> in the Ascrivia folder.
        </>
      ),
    ])
  }

  return fail("Ascrivia can't reach its database or its sign-in service.", [services, restart])
}

// What people see instead of a page while the circle isn't ready: that it's starting up, or what's
// wrong and the steps to fix it. It covers the whole window, so it reads the same wherever they were
// going, and it goes away by itself once everything runs (hooks/use-setup-status.ts).
export function SetupProblem({ status, onCheck, checking }: { status: SetupStatus; onCheck: () => void; checking: boolean }) {
  const { title, summary, steps } = explain(status)
  const starting = status.database === "starting"
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 px-5 py-12">
        <AscriviaWordmark className="self-start text-xl" markClassName="h-7 w-7" />
        <div className="space-y-2">
          <h1 className="font-serif text-[2rem] font-medium leading-tight">{title}</h1>
          <p className="text-muted-foreground">
            {summary}
            {steps.length > 0 ? " Whoever put the circle online can fix this in a few minutes:" : ""}
          </p>
        </div>
        {steps.length > 0 ? (
          <ol className="m-0 grid list-decimal gap-3 pl-6 leading-relaxed marker:font-semibold">
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{starting ? "Checking every few seconds…" : "This page goes away by itself once everything is running."}</p>
          {starting ? null : (
            <Button className="min-h-11" disabled={checking} onClick={onCheck}>
              {checking ? "Checking…" : "Check again"}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
