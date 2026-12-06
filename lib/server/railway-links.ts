// Railway's own pages for this circle's app, built from the ids Railway puts in every deployment's
// environment, so the owner lands on the right screen instead of searching for it. No Railway sign-in
// is involved: they're ordinary links, and Railway asks the owner to sign in when they open one.
// Null anywhere but Railway. From Crewtavo's railwayLinks().
//
// No "server-only" here, so the tests can reach it.

import { RAILWAY_PAGES, type RailwayPages } from "../hosting"

export interface RailwayLinks {
  // The app service's Settings, where Networking (the web address, and adding your own domain) is.
  settingsUrl: string
  // The same service's variables, for the rare thing that has to be set by hand.
  variablesUrl: string
  // The project's page, with every service in it.
  projectUrl: string
  // The project's Settings → Tokens, where a project token is made (Usage's way in when Login with Railway won't work).
  tokensUrl: string
}

export function railwayLinks(env: Record<string, string | undefined> = process.env): RailwayLinks | null {
  const project = env.RAILWAY_PROJECT_ID?.trim()
  const service = env.RAILWAY_SERVICE_ID?.trim()
  const environment = env.RAILWAY_ENVIRONMENT_ID?.trim()
  if (!project || !service || !environment) return null
  const projectUrl = `https://railway.com/project/${encodeURIComponent(project)}`
  const serviceUrl = `${projectUrl}/service/${encodeURIComponent(service)}`
  const query = `?environmentId=${encodeURIComponent(environment)}`
  return {
    settingsUrl: `${serviceUrl}/settings${query}`,
    variablesUrl: `${serviceUrl}/variables${query}`,
    projectUrl: `${projectUrl}${query}`,
    tokensUrl: `${projectUrl}/settings/tokens${query}`,
  }
}

/** The pages Usage opens on Railway: the account's usage, billing and plans (which don't depend on the circle), and the project's own. */
export function railwayPages(env: Record<string, string | undefined> = process.env): RailwayPages {
  const links = railwayLinks(env)
  return { ...RAILWAY_PAGES, project: links?.projectUrl ?? null, tokens: links?.tokensUrl ?? null }
}
