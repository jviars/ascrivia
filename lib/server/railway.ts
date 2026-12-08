// Railway's API, for Settings → Usage (what Railway charges for the circle, and the warnings before it
// stops). Ascrivia gets access one of two ways: Login with Railway (OAuth: each circle registers its own
// client with Railway, so nobody runs a shared app) or a project token the owner pastes. Ported from
// Crewtavo's integrations/railway.ts, without the domain steps.
//
// The project, environment and service come from the variables Railway sets on every deployment
// (RAILWAY_PROJECT_ID, RAILWAY_ENVIRONMENT_ID, RAILWAY_SERVICE_ID).
//
// No "server-only" here, so the tests can reach it.

import { toBase64Url } from "../signing"
import { BILLED, type MetricSeries, type UsageRow, type VolumeSize } from "../hosting"

const BACKBOARD = "https://backboard.railway.com"

/**
 * Member of the project: it reads the project's usage, forecast inputs and volumes too. Not the
 * workspace's billing: that takes workspace:admin, which Railway shows owners as "full control of your
 * account" in red, and a sign-in asking for both was refused the project (Crewtavo, 2026-10-20).
 */
export const SCOPE = "openid project:member offline_access"

const timeout = () => AbortSignal.timeout(15_000)

export class RailwayError extends Error {
  /** `denied`: Railway refused the call for this access (401/403, or "Not Authorized"). */
  constructor(
    message: string,
    readonly status = 0,
    readonly denied = false,
  ) {
    super(message)
  }
}

type Env = Record<string, string | undefined>

/** This circle's own OAuth client at Railway (RFC 7591 dynamic registration). */
export interface RailwayClient {
  client_id: string
  client_secret: string
  redirect_uri: string
  /** What it was registered to ask for, when that was recorded: a client made for a different SCOPE is registered again. */
  scope?: string
  registration_access_token?: string
  registration_client_uri?: string
}

export interface RailwayAccess {
  method: "oauth" | "token"
  /** OAuth access token, or the pasted project token. */
  token: string
  refresh_token?: string
  /** ms since the epoch. */
  expires_at?: number
  /** What Railway granted, from the token response: for the log when a call is refused. */
  granted?: string
}

interface Ids {
  projectId: string
  environmentId: string
  serviceId: string
}

/** The ids Railway sets on every deployment, or null when this isn't running on Railway. */
export function railwayIds(env: Env = process.env): Ids | null {
  const projectId = env.RAILWAY_PROJECT_ID?.trim()
  const environmentId = env.RAILWAY_ENVIRONMENT_ID?.trim()
  const serviceId = env.RAILWAY_SERVICE_ID?.trim()
  return projectId && environmentId && serviceId ? { projectId, environmentId, serviceId } : null
}

function ids(env: Env): Ids {
  const found = railwayIds(env)
  if (!found) throw new RailwayError("Ascrivia can’t tell which Railway project it’s in.")
  return found
}

/* ---------- Login with Railway ----------------------------------------------------------------- */

export async function registerClient(redirectUri: string, name: string): Promise<RailwayClient> {
  const res = await fetch(`${BACKBOARD}/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: name.slice(0, 80),
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_basic",
      application_type: "web",
      scope: SCOPE,
    }),
    signal: timeout(),
  }).catch(() => null)
  const json = (await res?.json().catch(() => ({}))) as Partial<RailwayClient> & { error_description?: string }
  if (!res?.ok || !json.client_id || !json.client_secret) {
    throw new RailwayError(
      `Railway didn’t let Ascrivia sign in for you${json.error_description ? ` (${json.error_description})` : ""}. Use a project token instead.`,
      res?.status ?? 0,
    )
  }
  return {
    client_id: json.client_id,
    client_secret: json.client_secret,
    redirect_uri: redirectUri,
    scope: SCOPE,
    registration_access_token: json.registration_access_token,
    registration_client_uri: json.registration_client_uri,
  }
}

/** PKCE: the verifier stays with us; Railway sees its hash first and the verifier only at the token exchange. */
export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
  return { verifier, challenge: toBase64Url(digest) }
}

export function authorizationUrl(client: RailwayClient, state: string, challenge: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: client.redirect_uri,
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    // Needed for a refresh token, and lets the owner pick the project each time.
    prompt: "consent",
  })
  return `${BACKBOARD}/oauth/auth?${params}`
}

async function tokenRequest(client: RailwayClient, form: Record<string, string>): Promise<RailwayAccess> {
  const res = await fetch(`${BACKBOARD}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      Authorization: `Basic ${Buffer.from(`${client.client_id}:${client.client_secret}`).toString("base64")}`,
    },
    body: new URLSearchParams(form),
    signal: timeout(),
  }).catch(() => null)
  const json = (await res?.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string }
  if (!res?.ok || !json.access_token) {
    throw new RailwayError(`Railway didn’t accept the sign-in${json.error ? ` (${json.error})` : ""}. Try connecting Railway again.`, res?.status ?? 0)
  }
  return { method: "oauth", token: json.access_token, refresh_token: json.refresh_token, expires_at: Date.now() + (json.expires_in ?? 3600) * 1000, granted: json.scope }
}

export const exchangeCode = (client: RailwayClient, code: string, verifier: string) =>
  tokenRequest(client, { grant_type: "authorization_code", code, redirect_uri: client.redirect_uri, code_verifier: verifier })

/** A fresh access token. Railway rotates refresh tokens: keep the one that comes back. */
export async function refreshAccess(client: RailwayClient, access: RailwayAccess): Promise<RailwayAccess> {
  if (!access.refresh_token) throw new RailwayError("Ascrivia’s Railway sign-in ran out. Connect Railway again.")
  const next = await tokenRequest(client, { grant_type: "refresh_token", refresh_token: access.refresh_token })
  return { ...next, refresh_token: next.refresh_token ?? access.refresh_token }
}

/** Best effort: remove this circle's OAuth client from Railway, which ends its access too. */
export async function deleteClient(client: RailwayClient): Promise<void> {
  if (!client.registration_client_uri || !client.registration_access_token) return
  await fetch(client.registration_client_uri, { method: "DELETE", headers: { Authorization: `Bearer ${client.registration_access_token}` }, signal: timeout() }).catch(() => undefined)
}

/* ---------- GraphQL ---------------------------------------------------------------------------- */

const lostAccess = (access: RailwayAccess) =>
  access.method === "token"
    ? "Railway didn’t accept the project token. Make a new one in the project’s Settings → Tokens, for this environment."
    : "Ascrivia’s Railway access doesn’t reach this project. Connect Railway again and choose this project."

async function gql<T>(access: RailwayAccess, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" }
  if (access.method === "token") headers["Project-Access-Token"] = access.token
  else headers.Authorization = `Bearer ${access.token}`
  const res = await fetch(`${BACKBOARD}/graphql/v2`, { method: "POST", headers, body: JSON.stringify({ query, variables }), signal: timeout() }).catch(() => null)
  if (!res) throw new RailwayError("Couldn’t reach Railway. Ascrivia tries again in a few minutes.")
  if (res.status === 429) throw new RailwayError("Railway asked Ascrivia to slow down. It tries again in a few minutes.", 429)
  // The screen gets words to act on; the log keeps which call Railway refused, and why.
  const refused = (why: string) => {
    console.warn(`Railway refused ${query.match(/\{\s*(\w+)/)?.[1] ?? "a call"}: ${why}`)
    return new RailwayError(lostAccess(access), res.status, true)
  }
  if (res.status === 401 || res.status === 403) throw refused(`HTTP ${res.status}`)
  const json = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] }
  const problem = json.errors?.[0]?.message
  if (problem && /not authorized/i.test(problem)) throw refused(problem)
  if (problem) throw new RailwayError(`Railway said: ${problem}`, res.status)
  if (!res.ok || !json.data) throw new RailwayError(`Railway answered with an error (${res.status}). Ascrivia tries again in a few minutes.`, res.status)
  return json.data
}

/** Checks the access reaches this circle's project. A project token is also checked to be for this project and environment. */
export async function projectAccess(env: Env, access: RailwayAccess): Promise<{ name: string }> {
  const { projectId, environmentId } = ids(env)
  if (access.method === "token") {
    const { projectToken } = await gql<{ projectToken: { projectId: string; environmentId: string } }>(access, "query { projectToken { projectId environmentId } }")
    if (projectToken.projectId !== projectId || projectToken.environmentId !== environmentId) {
      const name = env.RAILWAY_PROJECT_NAME?.trim()
      throw new RailwayError(`That token is for a different Railway project or environment. Make one in ${name ? `the ${name} project’s` : "this project’s"} Settings → Tokens.`)
    }
  }
  const { project } = await gql<{ project: { name: string } }>(access, "query ($id: String!) { project(id: $id) { name } }", { id: projectId }).catch((error: unknown) => {
    if (error instanceof RailwayError && access.method === "oauth") {
      console.warn(`Railway didn’t show Ascrivia its project: ${error.message} (granted: ${access.granted ?? "not said"})`)
      const name = env.RAILWAY_PROJECT_NAME?.trim()
      throw new RailwayError(`Ascrivia can’t see ${name ? `the ${name} project` : "this Railway project"}. Connect Railway again and choose it on Railway’s screen.`)
    }
    throw error
  })
  return { name: project.name }
}

/* ---------- Usage. These queries are the ones Railway's own dashboard uses; they aren't in Railway's
   API docs, so lib/server/hosting.ts treats each as optional. -------------------------------------- */

export interface RailwayProject {
  name: string
  /** trial, free, hobby or pro. */
  plan: string | null
  createdAt: string | null
  services: { id: string; name: string }[]
}

export async function projectDetails(env: Env, access: RailwayAccess): Promise<RailwayProject> {
  const { project } = await gql<{
    project: { name: string; subscriptionType: string | null; createdAt: string | null; services: { edges: { node: { id: string; name: string } }[] } }
  }>(
    access,
    "query ($id: String!) { project(id: $id) { name subscriptionType createdAt services(first: 50) { edges { node { id name } } } } }",
    { id: ids(env).projectId },
  )
  return { name: project.name, plan: project.subscriptionType, createdAt: project.createdAt, services: project.services.edges.map((edge) => edge.node) }
}

/** This project's usage between two times, per service. */
export async function projectUsage(env: Env, access: RailwayAccess, start: Date, end: Date): Promise<UsageRow[]> {
  const { usage } = await gql<{ usage: Array<{ measurement: UsageRow["measurement"]; value: number; tags: { serviceId: string | null } }> }>(
    access,
    `query ($projectId: String!, $start: DateTime!, $end: DateTime!, $measurements: [MetricMeasurement!]!) {
      usage(projectId: $projectId, startDate: $start, endDate: $end, measurements: $measurements, groupBy: [SERVICE_ID]) { measurement value tags { serviceId } }
    }`,
    { projectId: ids(env).projectId, start: start.toISOString(), end: end.toISOString(), measurements: BILLED },
  )
  return usage.map((row) => ({ measurement: row.measurement, serviceId: row.tags?.serviceId ?? null, value: row.value }))
}

/** Memory (GB) and CPU (vCPUs) per service since `start`, a sample every `stepSeconds`. */
export async function usageMetrics(env: Env, access: RailwayAccess, start: Date, stepSeconds: number): Promise<MetricSeries[]> {
  const { projectId, environmentId } = ids(env)
  const { metrics } = await gql<{ metrics: Array<{ measurement: MetricSeries["measurement"]; tags: { serviceId: string | null }; values: { ts: number; value: number }[] }> }>(
    access,
    `query ($projectId: String!, $environmentId: String!, $start: DateTime!, $step: Int!) {
      metrics(projectId: $projectId, environmentId: $environmentId, startDate: $start, measurements: [MEMORY_USAGE_GB, CPU_USAGE], groupBy: [SERVICE_ID], sampleRateSeconds: $step, averagingWindowSeconds: $step) {
        measurement tags { serviceId } values { ts value }
      }
    }`,
    { projectId, environmentId, start: start.toISOString(), step: stepSeconds },
  )
  return metrics.map((series) => ({ measurement: series.measurement, serviceId: series.tags?.serviceId ?? null, values: series.values }))
}

/** The volumes in the circle's environment: how full each is. */
export async function volumeSizes(env: Env, access: RailwayAccess): Promise<VolumeSize[]> {
  const { projectId, environmentId } = ids(env)
  const { environment } = await gql<{
    environment: { volumeInstances: { edges: { node: { serviceId: string | null; currentSizeMB: number | null; sizeMB: number | null } }[] } }
  }>(
    access,
    "query ($id: String!, $projectId: String!) { environment(id: $id, projectId: $projectId) { volumeInstances { edges { node { serviceId currentSizeMB sizeMB } } } } }",
    { id: environmentId, projectId },
  )
  return environment.volumeInstances.edges
    .map((edge) => edge.node)
    .filter((volume) => volume.sizeMB)
    .map((volume) => ({ serviceId: volume.serviceId, usedMb: volume.currentSizeMB ?? 0, sizeMb: volume.sizeMB ?? 0 }))
}

/* ---------- The circle's bucket, for its files (lib/server/files.ts). In Railway's public API. ------ */

/** What the circle's bucket is named on Railway's canvas. */
export const FILES_BUCKET_NAME = "files"

// The regions a bucket can be in. One is made in the region the circle's app runs in, when that's one of them.
const BUCKET_REGIONS = ["sjc", "iad", "ams", "sin"]

// What Railway's environment config says about buckets and the app (the same JSON its CLI reads).
interface EnvironmentConfig {
  buckets?: Record<string, { region?: string; isDeleted?: boolean } | undefined>
  services?: Record<string, { deploy?: { multiRegionConfig?: Record<string, unknown> | null } } | undefined>
}

/**
 * The project's bucket named `name`, made if there isn't one, and put in the circle's environment if it isn't
 * there yet: Railway makes a bucket for the project, and only a second step (as Railway's CLI does it) gives
 * an environment its own. `placed` is false when that step is waiting with other changes on Railway's canvas.
 */
export async function findOrCreateBucket(env: Env, access: RailwayAccess, name = FILES_BUCKET_NAME): Promise<{ id: string; created: boolean; placed: boolean }> {
  const { projectId, environmentId, serviceId } = ids(env)
  const { project } = await gql<{ project: { buckets: { edges: { node: { id: string; name: string } }[] } } }>(
    access,
    "query ($id: String!) { project(id: $id) { buckets { edges { node { id name } } } } }",
    { id: projectId },
  )
  let id = project.buckets.edges.find((edge) => edge.node.name === name)?.node.id
  const created = !id
  if (!id) {
    const { bucketCreate } = await gql<{ bucketCreate: { id: string } }>(access, "mutation ($input: BucketCreateInput!) { bucketCreate(input: $input) { id } }", {
      input: { projectId, name },
    })
    id = bucketCreate.id
  }
  const { environment } = await gql<{ environment: { unmergedChangesCount: number | null; config: EnvironmentConfig } }>(
    access,
    "query ($id: String!) { environment(id: $id) { unmergedChangesCount config(decryptVariables: false) } }",
    { id: environmentId },
  )
  const here = environment.config.buckets?.[id]
  if (here && !here.isDeleted) return { id, created, placed: true }
  const near = Object.keys(environment.config.services?.[serviceId]?.deploy?.multiRegionConfig ?? {}).find((region) => BUCKET_REGIONS.includes(region))
  const patch = { buckets: { [id]: { region: near ?? "sjc", isCreated: true } } }
  // Committing now would also deploy what the owner has waiting, so then it waits with it, as Railway's CLI does.
  if ((environment.unmergedChangesCount ?? 0) > 0) {
    await gql(access, "mutation ($id: String!, $input: EnvironmentConfig!) { environmentStageChanges(environmentId: $id, input: $input, merge: true) { id } }", {
      id: environmentId,
      input: patch,
    })
    return { id, created, placed: false }
  }
  await gql(access, "mutation ($id: String!, $patch: EnvironmentConfig!, $message: String) { environmentPatchCommit(environmentId: $id, patch: $patch, commitMessage: $message) }", {
    id: environmentId,
    patch,
    message: "Ascrivia: a bucket for the circle's images and books",
  })
  return { id, created, placed: true }
}

/**
 * Points the circle's own app at the bucket named `name`: its FILES_ variables become references Railway
 * fills in with the bucket's address and keys, as the template's are, and Railway redeploys the app with
 * them. Ascrivia never reads the keys itself (Railway doesn't give a bucket's secret key to an app signed in
 * with Login with Railway), and the references follow the keys if they're reset.
 */
export async function pointAppAtBucket(env: Env, access: RailwayAccess, name = FILES_BUCKET_NAME): Promise<void> {
  const { projectId, environmentId, serviceId } = ids(env)
  const from = (field: string) => `\${{${name}.${field}}}`
  const variables = {
    FILES_BUCKET: from("BUCKET"),
    FILES_ENDPOINT: from("ENDPOINT"),
    FILES_ACCESS_KEY_ID: from("ACCESS_KEY_ID"),
    FILES_SECRET_ACCESS_KEY: from("SECRET_ACCESS_KEY"),
    FILES_REGION: from("REGION"),
  }
  await gql(access, "mutation ($input: VariableCollectionUpsertInput!) { variableCollectionUpsert(input: $input) }", {
    input: { projectId, environmentId, serviceId, variables },
  })
}
