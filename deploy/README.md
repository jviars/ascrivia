# The Ascrivia Railway template

The **Deploy on Railway** button opens a Railway template that makes a complete circle in the
owner's own Railway account: they pay Railway directly, and nobody else ever holds their circle's
writing. This page is for whoever maintains that template and the images it runs: what it contains,
how to build it again, publishing it, the button, and releases.

The same circle is described three ways, which have to stay in step:

- [`docker-compose.yml`](../docker-compose.yml): with Docker (`npm run instance`). This is the
  tested reference: the Checks workflow starts it from scratch on every push.
- [`.railway/railway.ts`](../.railway/railway.ts): Railway Infrastructure as Code, for standing up a
  real circle from this repository (to try a change on Railway before releasing it).
- The template itself, in the Railway dashboard (below).

## What the template contains

Three services, which fits every Railway plan's limit on services per project (the Free plan
allows 3, the trial 5), and a bucket named `files` for images and books, which isn't a service and
doesn't count toward that limit. Only `ascrivia` gets a public address; it forwards sign-in (`/auth/v1`) to `auth` over
Railway's private network and talks to `db` directly. The secrets (the circle's `JWT_SECRET`, the
database password and the setup code) come from Railway's template functions, so every deploy makes
its own and the person deploying fills in nothing.

The service names must be exactly `ascrivia`, `db` and `auth`: the variables refer to each other by
name.

### ascrivia

- **Source:** Docker image `ghcr.io/jviars/ascrivia:latest`, which always points at the newest
  release (built from the root `Dockerfile`; see [Updates](#updates)). **Auto updates:** on, as soon
  as ready.
- **Networking:** public HTTP on port **8080**, with a generated `*.up.railway.app` domain.
- **Deploy:** healthcheck path `/api/health`, and the variable `RAILWAY_HEALTHCHECK_TIMEOUT_SEC` =
  `600` (a brand-new circle waits for its database and sign-in service, then sets up the database;
  the template editor has no timeout field). Replicas: **1** (see [One copy](#one-copy-only)).
  Serverless: off (the server does the circle's housekeeping every five minutes, and holds the
  writing rooms).
- **Variables** (Raw Editor):

```
PORT=8080
APP_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}
JWT_SECRET=${{secret(64, "abcdef0123456789")}}
ASCRIVIA_SETUP_CODE=${{secret(12, "0123456789ABCDEFGHJKMNPQRSTVWXYZ")}}
DATABASE_URL=postgres://postgres:${{db.POSTGRES_PASSWORD}}@${{db.RAILWAY_PRIVATE_DOMAIN}}:5432/postgres
SUPABASE_AUTH_URL=http://${{auth.RAILWAY_PRIVATE_DOMAIN}}:9999
RAILWAY_HEALTHCHECK_TIMEOUT_SEC=600
FILES_BUCKET=${{files.BUCKET}}
FILES_ENDPOINT=${{files.ENDPOINT}}
FILES_ACCESS_KEY_ID=${{files.ACCESS_KEY_ID}}
FILES_SECRET_ACCESS_KEY=${{files.SECRET_ACCESS_KEY}}
FILES_REGION=${{files.REGION}}
```

`JWT_SECRET` is the circle's one secret: the server mints the keys from it, checks every sign-in
against it, and derives its other secrets (room tickets, its own signed calls, what it stores
encrypted) from it. Changing it later signs everyone out and loses anything stored encrypted, so it
is made once, by the template.

`ASCRIVIA_SETUP_CODE` is the code that sets up the circle, so that a stranger who finds the new
circle's `*.up.railway.app` address (new certificates are public, and scanners probe new hosts)
can't set it up before its owner does. Railway's `secret(length, alphabet)` makes twelve characters
from Crockford's base32 (no I, L, O or U), which the app shows as `XXXX-XXXX-XXXX`
(`lib/server/setup-code.ts`). The owner reads it from the `ascrivia` service's **Variables** (the
eye shows it), and the server prints it in a link in its Deploy Logs while the circle has no owner.
A circle without the variable (one made from an older template) works the same, with a code the
server makes from `JWT_SECRET`, so the variable can be added or left out without a release.

Nothing else belongs in the template. The owner connects email in the app (Settings → Apps → Email (Resend)), so
`RESEND_API_KEY` and `EMAIL_FROM` stay out, and the ways back in are for an owner to add by hand
only when they need one; `.env.example` lists them. Visitors' addresses need nothing either: on
Railway the server reads the `X-Real-IP` header Railway's edge sets (`server/visitor.ts`). Railway adds
`RAILWAY_PROJECT_ID`, `RAILWAY_ENVIRONMENT_ID`, `RAILWAY_SERVICE_ID`, `RAILWAY_PROJECT_NAME` and
`RAILWAY_PUBLIC_DOMAIN` by itself, and the Usage screen uses them.

The `FILES_*` variables point the app at the template's bucket (`lib/server/files.ts`), so a new
circle keeps images and books there from its first upload. A circle made without them (an older
template) makes the same bucket itself once its owner connects Railway, so either works without a
release.

### files (bucket)

- **Add New → Bucket**, named exactly `files`: the variables above refer to it by name. Railway's
  buckets are private and named in the address's host, which is what the app expects unless
  `FILES_URL_STYLE=path` says otherwise.

### db

- **Source:** Docker image `ghcr.io/jviars/ascrivia-db:pg17`, which always points at the newest
  database image for Postgres 17 (built from `deploy/postgres/Dockerfile`: Supabase's Postgres
  image plus the role passwords). **Auto updates:** on, overnight.
- **Volume:** `db-data`, mounted at `/var/lib/postgresql/data`. Everything a circle writes lives
  here: writing, images, writing rooms and sign-ins.
- **Variables** (Raw Editor):

```
POSTGRES_PASSWORD=${{secret(32, "abcdef0123456789")}}
POSTGRES_HOST=/var/run/postgresql
POSTGRES_PORT=5432
PGPORT=5432
POSTGRES_DB=postgres
```

### auth

- **Source:** Docker image `public.ecr.aws/supabase/gotrue:v2.197.0` (Supabase's sign-in service).
  No auto updates: Railway can't watch that registry. Keep the version in step with
  `docker-compose.yml`, and test a change there first.
- **Networking:** none public.
- **Variables** (Raw Editor). Nobody signs up on their own: the circle's server makes each account,
  already confirmed, when the owner sets the circle up or a friend joins by invite, so the sign-in
  service needs no email of its own.

```
GOTRUE_API_HOST=::
GOTRUE_API_PORT=9999
API_EXTERNAL_URL=${{ascrivia.APP_URL}}/auth/v1
GOTRUE_DB_DRIVER=postgres
GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin:${{db.POSTGRES_PASSWORD}}@${{db.RAILWAY_PRIVATE_DOMAIN}}:5432/postgres
GOTRUE_SITE_URL=${{ascrivia.APP_URL}}
GOTRUE_URI_ALLOW_LIST=${{ascrivia.APP_URL}}/**
GOTRUE_DISABLE_SIGNUP=true
GOTRUE_EXTERNAL_EMAIL_ENABLED=true
GOTRUE_MAILER_AUTOCONFIRM=true
GOTRUE_MAILER_OTP_EXP=86400
GOTRUE_PASSWORD_MIN_LENGTH=8
GOTRUE_EXTERNAL_PHONE_ENABLED=false
GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED=false
GOTRUE_JWT_SECRET=${{ascrivia.JWT_SECRET}}
GOTRUE_JWT_EXP=3600
GOTRUE_JWT_AUD=authenticated
GOTRUE_JWT_ADMIN_ROLES=service_role
GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated
```

`GOTRUE_API_HOST=::` listens on IPv6 as well as IPv4: Railway's private network is IPv6 in older
environments. `docker-compose.yml` takes the same image from Docker Hub (`supabase/gotrue`, same
digest), because anonymous pulls from `public.ecr.aws` fail on GitHub's runners with "Data limit
exceeded". If Railway ever hits that limit too, switch `auth` to the Docker Hub name here and in
`.railway/railway.ts`, with its auto updates off (Railway can watch Docker Hub, and would otherwise
move it to versions nobody tested).

## What a circle costs to run

Measured on 2026-10-22 on a brand-new circle started with `npm run instance` (`docker stats`, two
quiet minutes after starting, nobody signed in), and the images' download sizes:

| Service | Memory at rest | Image to download |
| --- | --- | --- |
| ascrivia | 56 MB | 138 MB (about 540 MB unpacked: Node 22 on Alpine, the app's packages, and 50 MB of classics) |
| db | 56–66 MB | 365 MB (Supabase's Postgres) |
| auth | 10 MB | 29 MB |

That's about 0.12 GB in all, or roughly $1.20 a month at Railway's $10 per GB a month for memory,
before CPU, disk and traffic. Railway's own graphs will likely show more than a laptop does
(Crewtavo's Postgres, the same image, sits at about 136 MB there), so plan on $2–3 a month for a
quiet circle: inside the $5 of usage that Railway's Free and Hobby plans each include. Railway's trial
($5 of credit for 30 days) runs one for the month; after that the Free plan covers it, with 0.5 GB for
the database, and Hobby adds a custom domain and up to 5 GB (Railway's prices as of December 2026).
The app's memory grows with use (a
writing room open, a book export), so the circle's Usage screen, once the owner connects Railway,
is the real number.

## The live template

**https://railway.com/deploy/ascrivia?referralCode=pQ_v0d**

Template code `ascrivia` is a placeholder until the template is published: a new template gets a
random code (Crewtavo's was `Chzzxj`), and publishing it to Railway's marketplace is what gives it
the name. Links with the random code stop deploying once it's published, so only ever share the
published one. Edit the template under **Workspace → Templates → Ascrivia**. It names the moving
tags, so a release doesn't need a template change; the exception is a new Postgres major version
(point `db` at its new tag, `pg18`, so new circles start on it).

`?referralCode=pQ_v0d` is the maintainer's Railway referral code, on every link to the template.

## Building the template

**Generate Template from Project** refused Crewtavo's project, built from its repository with
`.railway/railway.ts` ("Service crewtavo does not have a source that can be used to generate a
template"), so build Ascrivia's by hand in the template editor too:

1. Railway → **Workspace → Templates → New**.
2. **Add New → Docker Image** three times, with the images above, renamed to exactly `ascrivia`,
   `db` and `auth`.
3. Right-click `db` → **Attach Volume**, mounted at `/var/lib/postgresql/data`, named `db-data`.
   Then **Add New → Bucket**, named `files`.
4. On `ascrivia` and `db`: **Settings → Source → Configure auto updates**, as listed above (a tag
   that isn't a version number has no patch or minor choice: Railway redeploys whenever a new image
   is pushed to it).
5. Paste each service's variables into its **Variables → Raw Editor**, from the blocks above. Each
   `${{...}}` stays as it is: Railway fills in the references, and `secret(...)` makes a new value
   for every deploy. Check that `JWT_SECRET`, `ASCRIVIA_SETUP_CODE` and `POSTGRES_PASSWORD` show as
   generated; if the editor took the quotes or the space in `secret(64, "abcdef0123456789")`
   differently, add those three with **New Variable** instead.
6. On `ascrivia`: **Settings → Networking → HTTP Proxy** on port `8080` (a generated domain),
   healthcheck path `/api/health` under **Deploy**, replicas left at 1, Serverless off.
7. **Apply** the changes. Under the template's settings, set the name (Ascrivia), the icon, a
   description (for example: a private place for a small circle of writers to write, share drafts
   and write together), and the source repository, `https://github.com/jviars/ascrivia`.
8. Deploy it once into a fresh project and check, at the new domain, that `/api/setup` answers
   `"ready":true` and `"needsOwner":true` (with `"codeSource":"variable"`), then that `/setup` refuses
   a wrong setup code and sets up a circle with the one in the `ascrivia` service's Variables (and
   that the same code is in its Deploy Logs, in the "This circle has no owner yet" link). Delete the
   test project afterwards: a trial account counts every project against its limits. Also check
   that Settings → Usage → Storage says images and books are kept in the bucket, from the template
   (it reads the `FILES_*` variables).

## Publishing it

From the template's page, **Publish**, and fill in the form (category, a longer description, the
repository, a demo project if you like). Publishing gives the template its code (`ascrivia`), makes
it findable in Railway's marketplace, and makes it eligible for Railway's template kickbacks (a share
of what circles spend on Railway, paid as Railway credits unless you ask for cash). After publishing, deploy from the button once
more to check the published code works, and update any links that used the random one.

## The button

```html
<a href="https://railway.com/deploy/ascrivia?referralCode=pQ_v0d"><img src="https://railway.com/button.svg" alt="Deploy on Railway"></a>
```

## The images on GitHub's registry

[`.github/workflows/release.yml`](../.github/workflows/release.yml) publishes
`ghcr.io/jviars/ascrivia` and `ghcr.io/jviars/ascrivia-db`. The first push of each makes a
**private** package, and Railway pulls without credentials, so after the first release:

1. GitHub → your profile → **Packages** → `ascrivia` → **Package settings**.
2. **Change visibility → Public**, and confirm.
3. The same for `ascrivia-db`.

Both are linked to the repository by the `org.opencontainers.image.source` label, so they show on
its page. Nothing about them costs anything while they're public. A circle stuck at "image not found"
or "unauthorized" after a release almost always means a package went private.

## Updates

Circles update themselves to every release. `ascrivia` and `db` run images that the release
workflow publishes when a version tag is pushed. Each image gets its version tag (`0.5.0`) and, when
it's the highest version so far, the moving tag the template points at: `ascrivia:latest`, and
`ascrivia-db:pg17` for the database. The template turns on Railway's
[image auto updates](https://docs.railway.com/deployments/image-auto-updates) for both. Railway can
take several hours to notice (it caches what it finds in the registry), then redeploys the service
and tells the workspace's admins. The owner does nothing, and nothing is paid for: the images are
public, and GitHub Actions and the registry are free for public repositories.

- **ascrivia** updates as soon as Railway sees a release, with no downtime for pages: the new
  version brings the database up to date as it starts and only takes over once `/api/health`
  answers 200, so a failed update leaves the previous version serving. Writers in a writing room
  reconnect to the new version on their own when the old one stops.
- **db** gets a new image only when `deploy/postgres` changed since the previous release, so most
  releases don't touch it. It updates overnight and is down for about a minute while Postgres
  restarts. Its tag names the Postgres major version because that's the one change a circle can't
  take unattended: Postgres 18 can't open Postgres 17's data until it's upgraded. A release that
  moves to a new major publishes `pg18`, circles stay on `pg17` until their owner upgrades, and the
  release notes say how.
- **auth** stays on the version the template pins.
- **Opting out:** an owner can turn updates off, or change when they install, in the service's
  **Settings → Source → Configure auto updates**. To stay on one version, they set the image to its
  version tag there (`ghcr.io/jviars/ascrivia:0.5.0`).

`https://<circle>/api/health` shows the version a circle runs, for example
`{"ok":true,"version":"0.5.0"}`; Railway itself only shows the tag, `latest`. The service's
**Deployments** list shows each update with the reason "autoupdate".

### Releasing

On a commit of `main` whose Checks passed:

```bash
git tag v0.5.0
git push origin v0.5.0
```

The workflow publishes `ghcr.io/jviars/ascrivia:0.5.0` (and `ascrivia-db:0.5.0` when
`deploy/postgres` changed) within about ten minutes, moves the moving tags to it, and circles pick it up
over the next several hours. The version tag's number is the one circles report (package.json's is
only for builds without one). Write release notes on GitHub for anything an owner should know.

Every release reaches every circle unattended, so it has to work without anyone doing anything:

- **Migrations stay backwards compatible.** The previous version keeps serving while the new one
  brings the database up to date, and keeps serving if the update fails, so after a migration the
  database still has to work for the previous version: add first, and remove or rename only in a
  later release, once nothing reads the old shape. Never edit, rename or renumber a migration
  that's been released; add a new one (the next number in `supabase/migrations`). Each one runs in
  its own transaction, once (`public.schema_migrations`), so it doesn't need to guard against
  running twice, but it must work on an empty circle as well as a busy one.
- **Settings:** a new variable needs a default. If the new version can't start without it, every
  circle stays on the previous version until its owner adds it, and most owners never open
  Railway's variables.
- **Fixing a bad release:** release a fix as a new version. Moving `latest` back to an older image
  would run old code against a database the newer one has already updated.

To publish a fix for owners who stayed on an older version, tag it from that version's code
(`v0.4.9` after `v0.5.0`). It gets its version tag only: the moving tags stay on the highest
version.

## One copy only

A circle runs exactly **one** copy of the `ascrivia` service. Writing rooms (several writers in one
chapter at once) live in the server's memory, and so do the sign-in guard's counts and the background
work's schedule. Two copies would split a room between writers who can't see each other's typing,
and run the housekeeping twice. Leave **Replicas** at 1, and say so to anyone who asks about scaling
a circle: a circle is a few friends, and one small server is plenty. (`db` can't have replicas
anyway, since it has a volume.)

## Running a circle elsewhere

`npm run instance` (Docker) runs the same three services on one computer: see
[`docker-compose.yml`](../docker-compose.yml). The images are published for `linux/amd64` only,
which is what Railway runs; on other machines `npm run instance` builds them from the checkout.
