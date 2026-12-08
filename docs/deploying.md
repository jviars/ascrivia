# Running a circle

Every circle of friends gets its **own Ascrivia**: the app, its own database and its own sign-in, in
an account the owner holds. Nobody else keeps a copy of your writing, Ascrivia's maker included. There
are two ways to run one:

- **On Railway**, with one click. This is how most circles will run it.
- **With Docker** on any computer or server (`npm run instance`), to self-host or to try it out.

Both run the same three services (the Railway template on Railway, `docker-compose.yml` with Docker):

| Service | What it does | Reachable from |
| --- | --- | --- |
| `ascrivia` | The app: pages, the writing rooms, email and the housekeeping that runs every few minutes. It is also the front door to the sign-in service. | The internet |
| `db` | Postgres, made from Supabase's image with the roles the sign-in service uses (`deploy/postgres`). Holds everything: writing, images, writing rooms and sign-ins, on one volume. On Railway, images and books move to the circle's bucket once it has one (see [Images and books](#images-and-books)). | Inside the circle |
| `auth` | Sign-in: accounts, passwords and reset links (Supabase's sign-in service). | Inside the circle |

Only `ascrivia` is public. It forwards `/auth/v1` to `auth` (`server.ts`), talks to `db` directly,
makes every key from one secret, and brings the database up to date each time it starts. Nobody has to
copy keys or run commands.

---

## On Railway

**For an owner:** press **Deploy on Railway** in the [README](../README.md), sign in to Railway (or
create an account), and press **Deploy**. After a few minutes, open the address shown on the
**ascrivia** service, set up your circle with the setup code from its **Variables** (see
[First run](#first-run)), save your spare keys, and invite your friends from **Settings → People**.

In Railway, a circle is one project with three boxes. Click a box to open the service. Its
**Deployments** tab shows what's running and has a **Redeploy** button, **Variables** holds its
settings, and **Settings → Networking** shows its address. A healthy service says **Active**.

The hosting is Railway's, on your own account. After its free 30-day trial, Railway's Free plan ($5 of
usage a month, no card) covers a quiet circle, which uses about $2 to $3 (the README has the numbers);
its Hobby plan ($5 a month, including $5 of usage) adds your own address and more room. Settings →
Usage shows the real figure. See [Usage and the Railway connection](#usage-and-the-railway-connection).

Making or changing the template is for whoever maintains Ascrivia: see [deploy/README.md](../deploy/README.md).

## With Docker

You need [Docker](https://docs.docker.com/get-docker/) and [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/jviars/ascrivia.git
cd ascrivia
npm run instance
```

The first run writes `.env.instance` with new secrets (keep it: the database is locked with them),
builds Ascrivia, starts the three services and prints the address, http://localhost:8080, with a link
to set the circle up (it has your setup code in it; see [First run](#first-run)). Then:

```bash
npm run instance -- logs    # follow what's happening
npm run instance -- stop    # stop it; everything written stays in a Docker volume
npm run instance            # start again, or update after a git pull
docker compose --env-file .env.instance down -v   # delete the circle and everything in it
```

To look at one service, give Docker Compose the same settings file, for example
`docker compose --env-file .env.instance ps` or `docker compose --env-file .env.instance restart ascrivia`.

**On a server:** set `APP_URL=https://your-domain` in `.env.instance`, run `npm run instance` again, and
put a web server with HTTPS in front of port 8080 (`ASCRIVIA_PORT`) on the same server, since the port
only answers there. With Caddy, this `Caddyfile` does it, and passes WebSockets (the writing rooms) and
each visitor's address on by itself:

```
your-domain {
  reverse_proxy localhost:8080
}
```

With nginx, add the same pieces by hand:

```
location / {
  proxy_pass http://127.0.0.1:8080;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
}
```

### Visitors' addresses

Some things limit how often each visitor can try them (signing in, joining, getting back in), by
address. Anyone can send their own `X-Real-IP` or `X-Forwarded-For` header, so Ascrivia only goes by
what the circle's own proxy sets (`server/visitor.ts`):

- **On Railway:** `X-Real-IP`, which Railway's edge sets on every request in place of anything the
  visitor sent.
- **With Docker or on your own server:** the last `X-Forwarded-For` entry, which the web server in
  front adds, but only on connections from the same machine or a private network (where that web
  server connects from). A connection from anywhere else counts by its own address.

So that the web server is the only way in, Docker publishes port 8080 only on the server itself
(`ASCRIVIA_BIND`, `127.0.0.1` by default). If your web server runs on another machine, set
`ASCRIVIA_BIND` in `.env.instance` to this server's address on the private network between them, not
`0.0.0.0`. Without Docker, close port 8080 to other computers with the server's firewall.

---

## Settings and variables

Everything a circle needs is made for it, and nothing needs editing in Railway's Variables after the
first deploy. These are all the settings the circle reads. [`.env.example`](../.env.example) lists them
for local use.

### The `ascrivia` service

| Name | What it does | Set by |
| --- | --- | --- |
| `PORT` | The port the server listens on: `8080` on Railway and in Docker, `3000` for `npm run dev`. | The template; `docker-compose.yml` |
| `APP_URL` | The circle's public address, without a trailing slash. Links the server writes into emails (a password reset) use it, and it tells the sign-in service where the circle lives. When it isn't set, the server uses `https://` plus `RAILWAY_PUBLIC_DOMAIN`, then the address a request came to. | The template (`https://${{RAILWAY_PUBLIC_DOMAIN}}`); `.env.instance` (`http://localhost:8080` unless you chose another) |
| `JWT_SECRET` | The circle's one secret, 64 hex characters. The keys the app uses, the check on every sign-in, the room tickets, the server's own signed calls and what is stored encrypted (the email key, the Railway connection) all come from it. **Never change it:** that signs everyone out, makes the saved email key and Railway connection unreadable, and stops the owner's spare keys working. Keep a copy somewhere safe. | The template makes one for each circle; `npm run instance` writes it to `.env.instance` |
| `ASCRIVIA_SETUP_CODE` | The code that sets up a new circle, twelve letters and numbers like `7K4M-PQ2X-9DRF` (capitals or not, with or without dashes; O reads as 0, I and L as 1). Only someone with it can become the owner, so a stranger who finds a new circle's address first can't claim it. It does nothing once the circle has an owner. Without this variable (a circle made from an older template, or Docker, or `npm run dev`), the server makes one from `JWT_SECRET` instead, so there is nothing to add; either way it is printed in the server's log, in a link, until the circle has an owner. | The template makes one for each circle; optional with Docker (`.env.instance`) |
| `DATABASE_URL` | The database's address on the private network, with its password. | The template; `docker-compose.yml` |
| `SUPABASE_AUTH_URL` | Where the sign-in service answers on the private network (`http://auth:9999` with Docker). | The template; `docker-compose.yml` |
| `RAILWAY_HEALTHCHECK_TIMEOUT_SEC` | Railway's own setting: how long it waits for the first health check. `600`, because a new circle waits for its database and sign-in service and then sets up the database. | The template |

### Optional, on the `ascrivia` service

Add these under **Variables** on Railway, or to `.env.instance` with Docker. Most circles add none.

| Name | What it does |
| --- | --- |
| `RESEND_API_KEY`, `EMAIL_FROM` | Email through Resend. What the owner saves in **Settings → Apps → Email (Resend)** is used first; these are the fallback, and need no change in the app. `EMAIL_FROM` must be on a domain verified in Resend. See [Email](#email). |
| `ASCRIVIA_ADMIN_IDS` | A way back in: ids of accounts (the `id` column of `auth.users`), separated by commas, that are always owners, even if the owners in the database were lost by mistake. |
| `ASCRIVIA_RECOVERY_EMAIL`, `ASCRIVIA_RECOVERY_CODE` | A last resort for an owner who lost their password and their spare keys. The code is a phrase of at least 12 characters you make up. See [Getting back in](#getting-back-in). |
| `SUPPORT_EMAIL_TO` | An address that problem reports and browser errors are emailed to, instead of the circle's owners. They are kept in Settings → Inbox either way. Needs email. |
| `COLLAB_SECRET` | Signs room tickets and the server's own calls instead of secrets derived from `JWT_SECRET`. Leave it unset unless you have a reason. |
| `ASCRIVIA_SCHEDULER` | `off` stops the background work (the five-minute housekeeping and the cost check) in this process. |
| `ASCRIVIA_MIGRATE_WAIT` | How many seconds the first start waits for the database and sign-in service before giving up. `180` by default. |
| `FILES_BUCKET`, `FILES_ENDPOINT`, `FILES_ACCESS_KEY_ID`, `FILES_SECRET_ACCESS_KEY`, `FILES_REGION`, `FILES_URL_STYLE` | A bucket of your own for images and books, instead of the one Ascrivia makes on Railway. `FILES_REGION` is `auto` unless you set it, and `FILES_URL_STYLE` is `virtual` (the bucket's name in the address's host, as Railway's buckets are) unless you set `path` (MinIO and most self-hosted storage). The address has to be https and on the public internet, as for the Backups app. See [Images and books](#images-and-books). |

### The `db` service

| Name | What it does |
| --- | --- |
| `POSTGRES_PASSWORD` | The database's password, and the password of the roles the sign-in service uses. Made once for each circle. Postgres only sets it the first time its volume starts, so **don't change it later**: the app then can't get into its database (see [When Ascrivia needs help to start](#when-ascrivia-needs-help-to-start)). |
| `POSTGRES_HOST`, `POSTGRES_PORT`, `PGPORT`, `POSTGRES_DB` | Fixed by the template: leave them. |

### The `auth` service

The template sets about twenty `GOTRUE_*` settings, and there's nothing to edit. The ones that matter
to know about: `GOTRUE_JWT_SECRET` is the circle's `JWT_SECRET`; `API_EXTERNAL_URL` and
`GOTRUE_SITE_URL` are its `APP_URL`; `GOTRUE_DISABLE_SIGNUP` is `true`, because the circle's server
makes each account itself when the owner sets the circle up or a friend joins by invite; and
`GOTRUE_MAILER_AUTOCONFIRM` is `true` with no mail server of its own, because the app sends the
circle's email itself. The sign-in service reads the circle's address once, as it starts, so after
`APP_URL` changes, redeploy `auth` too.

### Set by Railway, Docker or the build

| Name | What it is |
| --- | --- |
| `RAILWAY_PUBLIC_DOMAIN`, `RAILWAY_PROJECT_ID`, `RAILWAY_ENVIRONMENT_ID`, `RAILWAY_SERVICE_ID`, `RAILWAY_PROJECT_NAME` | Railway adds these to every service. Ascrivia uses them to know it's on Railway and to read this one project in Settings → Usage. |
| `ASCRIVIA_PORT`, `ASCRIVIA_BIND` | Docker only, in `.env.instance`: the port (`8080`) and the address (`127.0.0.1`, this computer alone) the circle answers on. |
| `ASCRIVIA_PLATFORM` | `compose`, set by `docker-compose.yml`, so the help pages name the right place. |
| `ASCRIVIA_VERSION`, `ASCRIVIA_COMMIT` | Build arguments: which release and commit an image is, for `/api/health`, Settings → About and problem reports. |
| `COLLAB_ALLOWED_ORIGINS`, `ASCRIVIA_DEV_DB_PORT`, `ASCRIVIA_DEV_AUTH_PORT`, `TEST_DATABASE_URL` | Development and tests only (see the README). |

---

## First run

A new circle has no accounts, so its first visitor sets it up, if they have its **setup code**. Railway
gives a new circle a public address that others can find, so the code is what makes sure only the person
who put the circle online can become its owner. Open the circle's address yourself before you share it
with anyone.

Where to find the setup code:

- **Railway, a circle made from the current template:** the **ascrivia** service, then **Variables**.
  Find **ASCRIVIA_SETUP_CODE** and press the eye to show it.
- **Railway, a circle without that variable** (made from an older template): the **ascrivia** service,
  then **Deployments → View logs**. Look for the line that starts "This circle has no owner yet". It ends
  in a link, and the code is in it, after `code=`.
- **Docker (`npm run instance`):** it was printed when you ran it, as a link to the setup page with the
  code in it. Run `npm run instance` again to see it again.
- **Anywhere else, and `npm run dev`:** the server prints the same "This circle has no owner yet" line
  when it starts.

The line is printed each time the server starts while the circle has no owner, and never once it has
one. The setup link doesn't send the code anywhere: the browser keeps what comes after the `#` to
itself, and the page takes it out of the address as soon as it opens.

1. Open the link from the log, or the circle's address (every page sends you to **Set up your
   circle**). Enter the setup code if the page hasn't filled it in. Give the circle a name (everyone you
   invite sees it and you can change it later), your pen name, your email, a password of at least 8
   characters, and agree to the Ascrivia Terms. Nobody is emailed to set up.
2. **Save your spare keys.** Ascrivia shows eight one-time keys, once. Download the file or print them,
   and keep them somewhere you won't lose them. You can't continue until you've done one or said you
   saved them another way. They are the way back in if you forget your password and the circle can't
   send email. **Settings → Your account** shows how many are left and makes a new set.
3. You land on your desk, where a **Getting started** list walks you through the rest. On Railway it
   starts with how paying for the circle works (the free trial, then Railway's Free plan or the $5
   Hobby plan, a spending limit and Settings → Usage); members get their own shorter list. Hide it whenever you like, and
   bring it back from **Settings → About**. Invite your friends from **Settings → People**: make an invite link (it
   lasts a day, a week or 30 days, and lets in one, up to five or up to 15 people), copy it, and send
   it. A friend opens `/join/<code>`, sees who invited them, and picks a pen name, an email and a
   password. Make them as many links as you like, and take one back any time.
4. Optional, in **Settings**: **Email** (so links can be emailed), **Circle** (a note across the top of
   every page, and how friends can chip in toward hosting), **Usage** (connect Railway to see the real
   cost), and **Web address**.

Owners and co-owners make invites, reset links and remove people. The owner can also promote someone
to co-owner and hand the circle over to someone else. Everyone else is a member.

## When Ascrivia needs help to start

Instead of an error, the circle's address shows a page when something isn't ready. It checks again by
itself and goes away once everything is running, or you can press **Check again**. Most fixes happen in
your project on Railway: sign in to [Railway](https://railway.com), open the project, and click a
service to open it. With Docker, run the commands from the Ascrivia folder.

### "Ascrivia is starting up"

Nothing is wrong. It's getting its database ready, and the first start takes a minute or two. The page
moves on by itself.

### "The database or the sign-in service didn't start in time." and "Ascrivia can't reach its database."

1. On Railway, check that `db` and `auth` both say **Active**. If one has crashed, open it and
   choose **Redeploy**.
2. Then open the **ascrivia** service, then **Deployments**, and choose **Redeploy**.

With Docker: `docker compose --env-file .env.instance ps` shows what's running, and `npm run instance`
starts anything that stopped.

### "Ascrivia can't reach its database or its sign-in service."

The same fix: check that `db` and `auth` are **Active**, redeploy any that crashed, then redeploy
**ascrivia**.

### "Ascrivia couldn't get into its database."

The database password was changed after the first start.

1. On Railway, open the **db** service's **Variables** and put back the original `POSTGRES_PASSWORD`.
   The other services read it from there.
2. Redeploy **ascrivia**.

With Docker: put the original `POSTGRES_PASSWORD` back in `.env.instance`, then run `npm run instance`.

### "The database address Ascrivia was given isn't valid."

1. On the **ascrivia** service, open **Variables** and check `DATABASE_URL`. The template sets it; if it
   was edited, put the template's value back (the pattern is in [deploy/README.md](../deploy/README.md)).
2. Redeploy **ascrivia**.

With Docker: the right value is in `docker-compose.yml`.

### "Ascrivia is running on its own, without its database and sign-in service."

Only the app was deployed, not the rest of the circle. Deploy Ascrivia from its Railway template, which
includes everything, or run `npm run instance` to start all three services with Docker.

### "Setting up the database failed."

This is a problem in Ascrivia itself, not in anything you did. The page shows a short error message:
send it in a [GitHub issue](https://github.com/jviars/ascrivia/issues). Once it's fixed, redeploy. Your
writing is safe: each step of the update either finishes completely or not at all, and a failed update
leaves a circle that was running on its previous version.

---

## Getting back in

Nobody is ever locked out for good, and nothing here needs email.

- **A friend forgot their password.** On the sign-in page they choose **Forgot your password?** and type
  their email. If the circle has email, a link to choose a new one is emailed (it works once and lasts a
  day). If it doesn't, the page says so and tells them who to ask.
- **The owner or a co-owner makes them a link.** In **Settings → People**, press **Reset link** next to
  their name, copy the link, and send it in a text or message. It works once and lasts a day, and making
  a new one ends the old. The owner can do this for co-owners and members, and a co-owner for members.
  Nobody can make one for an owner or for themselves, so an account can't be taken over by someone with
  no more access than its owner.
- **The owner forgot their password.** On the same page, **Use a spare key**: type the account's email
  and one of the eight keys saved at setup (dashes and capital letters don't matter), then choose a new
  password. Each key works once. **Settings → Your account → Spare keys** shows how many are left and
  makes a new set (it asks for the password; the old keys stop working). Keys are stored only as keyed
  hashes, and tries are limited per visitor, per account and overall.
- **The owner lost the spare keys too.** Whoever helps them proves they control the circle's server:
  1. On Railway, open the **ascrivia** service, then **Variables**. (With Docker, open `.env.instance`.)
  2. Add `ASCRIVIA_RECOVERY_EMAIL` with the owner's email, and `ASCRIVIA_RECOVERY_CODE` with a phrase
     you make up, at least 12 characters. Redeploy (with Docker, run `npm run instance`).
  3. Within the next hour, the owner chooses **Forgot your password?**, then **Use a spare key**, and
     types their email and that phrase where the key goes, then chooses a new password.
  4. Delete both variables.

  The phrase never appears in the logs and works once, even across restarts, and only in the hour after
  the server starts with it. Anyone who can change those variables already controls the circle, so it
  opens no new way in.
- **No owner is left at all.** If the owners in the database were emptied by mistake, add the owner's
  account id to `ASCRIVIA_ADMIN_IDS` (the `id` of their row in `auth.users`), and redeploy. Accounts
  listed there are always owners.

After 10 wrong passwords for one email in 15 minutes, password sign-in for that email pauses for 15
minutes. Reset links still work, so a stranger can't lock anyone out of their own account.

---

## Email

Email is optional, and the circle works without it. Until it's on, an invite or a password reset shows a
link to copy and send by text instead, and nothing pretends to email. With email on, the circle can:

- email an invite link (an **Email it** button appears next to **Copy** in Settings → People),
- email password reset links to anyone who asks for one,
- and email the owners the problems friends report and the errors their browsers hit (they are kept in
  **Settings → Inbox** either way, and never leave the circle).

**Why not Gmail?** Railway blocks outgoing mail servers (SMTP) on its trial, Free and Hobby plans, so a
mailbox can't send from there. Ascrivia sends through [Resend](https://resend.com)'s web API, which
works on every plan and with Docker. Resend can only send from a domain you've verified in it, so the
sender can't be a Gmail, Yahoo, Outlook or iCloud address.

### Turn it on

Open **Settings → Apps** and choose **Email (Resend)** (only the owner can change it; everyone can see whether it's on). It walks through four steps, each with a
button to the right page in Resend:

1. **Create a free Resend account.** Sign up with your email or Google account. The free plan sends up
   to 100 emails a day (3,000 a month), far more than a circle needs.
2. **Add your domain.** In Resend, open **Domains**, press **Add Domain** and type a web address you
   own, like `yourdomain.com`. Resend lists a few DNS records; add them where you manage your domain
   (GoDaddy, Namecheap, Cloudflare and so on), then wait for Resend to show **Verified**, usually within
   15 minutes.
3. **Create an API key.** Open **API keys** and press **Create API Key**. Name it Ascrivia, choose
   **Sending access**, and leave the domain on all domains. Copy the key at once: Resend shows it only
   once.
4. **Paste it into Ascrivia.** Fill in **API key** (it starts with `re_`) and **Send from**, which can be
   any address on the domain you added, like `circle@yourdomain.com`. It doesn't need its own inbox.
   Press **Send a test email to me**, which goes to the address you sign in with, then **Save and turn
   on email**. Saving is only offered after a test with exactly those details has gone through, so a
   saved key is one that works.

The key is kept encrypted in the circle's database and is never sent back to a browser. Once email is
on, the same page has **Send a test email**, **Change** and **Disconnect**. If you added a subdomain in
Resend, like `mail.yourdomain.com`, send from an address on that exact subdomain: Resend treats each one
as a separate domain.

If Resend refuses a key, Ascrivia says what Resend said and what to change: a key limited to another
domain, a domain that isn't verified yet, a sender on a free mailbox provider, a key that was deleted or
only partly copied, or the daily limit.

You can instead set `RESEND_API_KEY` and `EMAIL_FROM` on the **ascrivia** service. They're the fallback
when nothing is saved in the app, and disconnecting in Settings goes back to them.

## Your own web address

The address Railway gives a circle is long and random. If you own a domain, you can use part of it, like
`write.yourdomain.com`. **Settings → Web address** (the owner sees it) has the same steps with a button
to the right page on Railway:

1. Pick the address. A part of a domain you own is easiest to set up.
2. On Railway, open the **ascrivia** service, then **Settings → Networking → Custom Domain**, and type
   the address. Railway lists the DNS records to add where you manage your domain.
3. Add those records and wait. Railway shows a green tick when it works, usually within a few minutes
   and at most an hour or so.
4. Open the circle at the new address and sign in. Tell everyone.

Nothing else needs changing. The old address keeps working until you remove it on Railway, so links
already shared still open the circle. Each person signs in once more on the new address, because
browsers keep sign-ins one address at a time, and new invite links use the address you were on when you
copied them. Sign-in and the writing rooms follow whatever address the page was opened on.

One optional step: the reset links the circle emails use `APP_URL`, which is still the Railway address.
They work from either address. To have them show your own, set `APP_URL` on the **ascrivia** service to
`https://write.yourdomain.com` and let it redeploy, then redeploy **auth** so it reads the new address.

With Docker, point your domain at the server, set `APP_URL` in `.env.instance`, run `npm run instance`
again, and put a web server in front (see [With Docker](#with-docker)).

## Usage and the Railway connection

**Settings → Usage** is for everyone in the circle: a circle that chips in together should see what it
costs. It shows:

- **What the circle costs**: this month so far, about how much a day lately, and where that's heading by
  the end of the month, on a meter against what the plan includes. On Railway's trial, how many days
  and how much of the $5 credit are left. What Railway's bill comes to, and (if there are several of
  you) about what each writer's share is, plus the owner's note on how to chip in.
- **What it's used for**: what each part has used so far, in plain words: the app, your writing (the
  database), and sign-in.
- **The last 7 days**: memory and processor use.
- **Storage**: how full the disk is, how much room your writing, images, books and writing rooms take,
  and whether images and books are in the circle's bucket yet.
- **Your share**: your projects, words and images. The owner and co-owners also see everyone's.

Warnings come first, each with the button that fixes it. Lucy brings the owner and co-owners the same
warnings, each at most once in 90 days: the trial is about to end (7, 3 or 1 days before) or its credit
is nearly gone, the month is on track to go over what the plan includes, a disk is over 85% full, or
Railway stopped accepting the circle's connection. Ascrivia works out the cost from Railway's usage at
Railway's published prices, so these are close estimates, and **Railway's bill is the final word**.

### Connecting Railway

Railway is the only one who knows what a circle costs, so the owner connects it: **Settings → Usage →
Connect Railway**. The owner is still logged in to Railway after deploying, so Railway's own screen
needs one press of **Authorize**. Railway offers all your projects by default; to give Ascrivia only
this one, choose **Change**, then **Selected projects**, first. Back in Ascrivia, the page now shows
the real numbers.

What it asks for, and why:

- It asks Railway for `project:member` access (and `offline_access`, so the connection can refresh
  itself), which is membership of the one project the circle runs in. That is enough to read the
  project's usage, charts and disk sizes. It doesn't ask for any access to your workspace or its
  billing, so it **never sees your card or your billing details**. Plans, credit, the card and the
  spending limit stay on Railway's own pages, and Usage links to them.
- It reads, and makes one thing: a bucket named `files` in the circle's project, for images and books
  (see [Images and books](#images-and-books)). Apart from that, it never deploys, changes or deletes
  anything on Railway.
- Each circle registers its own app with Railway when you connect, so there's no shared app and
  nobody else is involved. What Railway hands back is kept encrypted in the circle's database and is
  never sent to a browser. A daily check refreshes the connection if nobody has used it for a month, so
  it doesn't run out.
- If Railway won't take the circle's registration, or you'd rather not log in, **Can't log in with
  Railway?** takes a **project token** instead: in your Railway project, open **Settings → Tokens**,
  make a token for the environment the circle runs in (usually production), and paste it. It does the
  same job and reaches the same one project.

**Remove access** (the owner, at the bottom of the page) forgets the connection here and removes the
circle's app from Railway. The page keeps showing how much room the circle takes, but the cost, the
trial and the warnings stop. Nothing on Railway changes, and you can connect again any time. If Railway
ever stops accepting the connection, the page says **Connect Railway again**.

Until Railway is connected, and with Docker or anywhere that isn't Railway, Usage still measures what
the circle can see itself (the database's size, writing, images, memory, and each writer's share) and,
on Railway, gives a rough guess of the monthly cost, labelled as a guess.

**Spending limits.** Railway can switch your projects off when a month's usage reaches an amount you
choose. The least it allows is $10, and when it's reached everything on your Railway account stops,
including the circle, so set it well above what the circle normally costs. A lower amount can instead
just email you. Usage links to the page where you set either.

## Images and books

The pictures writers add (avatars, banners, covers, moodboards) and the EPUBs and PDFs they add to read in
**Library → Your books** are kept in a **Railway bucket** of the circle's own, named `files`, in the
circle's project. The database keeps a note of each one and the bucket keeps the bytes, so they don't fill
the database's disk (0.5 GB on Railway's Free plan). The bucket is private: files only leave it through the
circle, and a writer's own books only ever reach that writer.

- **It's made for you.** Once Railway is connected, the five-minute housekeeping makes the bucket, checks it
  with a small test file, and keeps its keys encrypted under `JWT_SECRET`. Then it moves what's already in
  the database into the bucket, a few files at a time, reading each one back before the database lets its
  copy go. **Settings → Usage → Storage** says where files are kept, and has a **Make it now** button for an
  owner who doesn't want to wait.
- **Before there's a bucket**, and with Docker, files stay in the database as they always have. Books can be
  up to 50 MB with a bucket and 15 MB without.
- **If Railway won't let Ascrivia make it**, Storage says so. On the project's canvas choose **Create →
  Bucket** and name it `files`; Ascrivia uses it the next time it tries (or press **Try again**). If the
  canvas shows changes waiting after the bucket was made, press **Deploy** there.
- **A bucket of your own.** Set the `FILES_*` variables (see [Optional](#optional-on-the-ascrivia-service))
  to use any S3 bucket instead, on Railway or with Docker. On Railway they can point at a bucket in the
  project: `${{files.BUCKET}}`, `${{files.ENDPOINT}}`, `${{files.ACCESS_KEY_ID}}`,
  `${{files.SECRET_ACCESS_KEY}}` and `${{files.REGION}}`.
- **What it costs.** Railway charges $0.015 per GB a month for what a bucket holds. A circle's images and a
  shelf of books come to well under a gigabyte, so cents. A bucket isn't a service, so it doesn't count
  toward the Free plan's three; on the Free plan a bucket holds up to 10 GB, and if the month's $5 runs out
  Railway stops handing out its files until the next month, but keeps them.
- **Backups.** Railway's own volume backups are of the database's disk and don't include the bucket. The
  [Backups app](#the-backups-app) does: see below.

## One copy only

A circle runs exactly **one** copy of the `ascrivia` service. Writing rooms (several writers in one
chapter at once) live in the server's memory, and so do the sign-in guard's counts and the background
work's schedule. Two copies would split a room between writers who can't see each other's typing, and
run the housekeeping twice. Leave **Replicas** at 1. A circle is a few friends, and one small server is
plenty. (`db` can't have replicas anyway, since it has a volume.)

**Writing together** needs nothing to set up. The writing rooms are WebSockets at `/collab/<projectId>` on
the circle's own address, served by the same server as the app. Every edit is kept in the circle's
database (the `ascrivia_private` schema), so a restart or an update loses nothing typed. When the
server stops, each room stores what it holds and closes its connections, and writers' browsers
reconnect on their own. If you put a web server in front, it has to pass WebSockets.

## Updates

A circle updates itself. When a new version is released, Railway installs it within several hours, with
no downtime for pages: the new version starts next to the old one, brings the database up to date, and
takes over only once it's working. If something goes wrong, the old one keeps running. Railway notifies
your workspace's admins after each update, and writers in a writing room reconnect to the new version
on their own.

- `ascrivia` runs the image `ghcr.io/jviars/ascrivia:latest`, and updates as soon as Railway sees a
  release.
- `db` runs `ghcr.io/jviars/ascrivia-db:pg17` and changes only when its setup does, overnight
  (02:00 to 06:00 UTC), with about a minute of downtime while Postgres restarts. A move to a new major
  version of Postgres is the one change a circle can't take unattended, so it comes as a new tag
  (`pg18`), circles stay on `pg17` until their owner upgrades, and the release notes say how.
- `auth` stays on the version the template pins.
- To see which version a circle runs, open **Settings → About**, or `https://your-address/api/health`. About also
  lists what changed in that version (from the CHANGELOG), and each time the circle starts on a newer version Lucy
  brings everyone a note, "Ascrivia was updated to 0.5.0", that opens it. (The note comes from the server's
  background work, so it's skipped while `ASCRIVIA_SCHEDULER` is `off`.)
- To change when updates install, or to turn them off, open the service's **Settings → Source →
  Configure auto updates**. To stay on one version, change the image there from
  `ghcr.io/jviars/ascrivia:latest` to that version, such as `ghcr.io/jviars/ascrivia:0.5.0`.

With Docker: `git pull`, then `npm run instance`. It rebuilds what changed and restarts it, and the
database keeps running unless its own image changed.

## Backups and restoring

Your writing lives in the circle's own database, in your account. Nobody else holds a copy, Ascrivia's
maker included, so backups are yours to keep. Be clear about what protects what:

- **The Backups app** (Settings → Apps → Backups) copies the whole circle every night to storage you
  own, locked with a passphrase, and keeps the newest few. It is the one that needs no remembering,
  and it works on every Railway plan and with Docker. See [The Backups app](#the-backups-app).
- **Railway's own volume backups** (open the volume on the `db` service and choose **Backups**) can be
  made by hand or on a schedule. They stay in the same Railway project and restore only into it, so
  they're no help if the project or the account is lost. Without the Backups app, a deleted project
  takes the writing with it.
- **Every writer can keep their own copies**, on any plan: in the editor's settings, under **Your
  projects**, **Download backup** saves a project and its history as a `.quill` file, and it can be
  imported again from the same place. Ask everyone to do this for what matters, now and then.
- **The owner can copy the whole database by hand** with `pg_dump`, below. That holds every writer's
  writing and images, and the accounts.

### The Backups app

Every night at 03:30 UTC the circle runs `pg_dump` on its own database, locks the result with a passphrase
you chose, and uploads it to a bucket in storage you own: Backblaze B2, Cloudflare R2, Amazon S3, Wasabi,
MinIO or anything else that speaks S3. Then it removes the oldest, keeping the newest 14 (you choose how
many). **Back up now** does the same whenever you like, and the page lists what's stored. If a backup
fails, the app shows **Needs attention** with the reason in plain words, and Lucy brings the owner a note
(at most once a day). Nothing leaves the circle until the owner turns it on.

**Set it up** in Settings → Apps → Backups; the page has the steps and buttons:

1. Make a **private bucket** at your storage service, and an **access key** that can list, add and remove
   files in only that bucket. Use an account that isn't the circle's own hosting, so one lost login
   doesn't take both. The addresses look like `https://s3.us-west-004.backblazeb2.com` (Backblaze B2),
   `https://<account id>.r2.cloudflarestorage.com` with the region `auto` (Cloudflare R2),
   `https://s3.us-west-1.wasabisys.com` (Wasabi) and `https://s3.us-east-1.amazonaws.com` (Amazon S3).
   The address has to be https and on the public internet: Ascrivia won't send anything to this
   computer or a private network.
2. Fill in the form: the address, the region, the bucket, the key and secret, and a passphrase of at least
   12 characters. **Write the passphrase down away from the circle.**
3. Press **Test the storage**. It puts a small file in the bucket, reads it back, removes it, lists the
   folder and checks that `pg_dump` is on the server.
4. Turn it on, and press **Back up now** to make the first one.

**The passphrase.** The server must be able to use it at 03:30 while you sleep, so it keeps it the way it
keeps every secret you give it (the Resend key, the storage key): encrypted with AES-256-GCM in the
database, under a key made from `JWT_SECRET`, and never sent back to a browser. Plainly, that means
anyone who has *both* the circle's `JWT_SECRET` and its database can open it. The backup files in your
bucket can't be opened without the passphrase itself: they hold no key, and the storage company only
ever sees a file it can't read, its size and when it was made. It also means the passphrase is lost
along with the database, which is exactly when you'd need it, so **keep your own copy** (a password
manager is ideal). Changing it later only locks new backups; older ones still need the one they were made
with, so keep that for as long as you keep them.

**What's in a backup.** The `public`, `auth` and `ascrivia_private` schemas: every writer's writing,
images, notes and history, the circle's board and settings, the accounts (passwords hashed) and the
writing rooms' edits. Settings you saved in the app (the email key, the storage key and passphrase) are in
there too, but sealed under `JWT_SECRET`, which a backup never holds. **Keep `JWT_SECRET` with your
passphrase**: with it a restored circle carries on as it was, including the Backups app; without it
everyone signs in again and those settings are entered again. A backup doesn't hold `POSTGRES_PASSWORD`
or `.env.instance` either.

**Images and books in the bucket.** They aren't in the database, so each backup also copies the ones it
hasn't copied before into `ascrivia/<circle>/files/`, each locked with the same passphrase, one file to one
copy. A copy stays while its file is in the circle, and for as many days as you keep backups after it's
deleted. A circle restored from a backup gets them back by itself: when it's asked for a file its bucket
doesn't have, it takes the backup's copy (with the Backups app set up as it was, which needs the old
`JWT_SECRET`) and puts it in its own bucket. Each copy also opens like a backup, with the backup tool below.

**Where the files go.** `ascrivia/<circle>/<time>.dump.enc` in your bucket, where `<circle>` is ten
letters and digits made from the circle's secret, so two circles can share a bucket and neither removes
the other's backups. Ascrivia only ever removes files named exactly like that in its own folder: anything
else you keep in the bucket is left alone. A circle's backup is a few megabytes to a few hundred, so a
month of them costs cents. If a restart interrupts an upload, your storage may keep the unfinished
pieces; a lifecycle rule that aborts incomplete multipart uploads after a day clears them (most services
have one in the bucket's settings).

**The server needs `pg_dump` 17.** The Docker image has it (`postgresql17-client`, about 6 MB, 2 MB
compressed). If you run Ascrivia some other way, install the PostgreSQL 17 client tools; the page says so
if they're missing.

### Opening a backup

`scripts/backup-tool.mjs` opens a backup on your own computer. It needs only [Node.js](https://nodejs.org)
22 or newer, nothing from Ascrivia's servers, and no internet. It's a single file: from a checkout of the
repository it's `scripts/backup-tool.mjs`, or fetch just that file:

```bash
curl -O https://raw.githubusercontent.com/jviars/ascrivia/main/scripts/backup-tool.mjs
```

Download the backup from your storage service's page (or its own tools). It's named by when it was made,
like `20261030T033000Z.dump.enc` (30 October 2026, 03:30:00 UTC). Then:

```bash
node backup-tool.mjs verify 20261030T033000Z.dump.enc    # checks every part, writes nothing
node backup-tool.mjs decrypt 20261030T033000Z.dump.enc   # writes 20261030T033000Z.dump
pg_restore --list 20261030T033000Z.dump | head           # a list of what's inside
```

Both ask for the passphrase, typed without showing it (a script can set `ASCRIVIA_BACKUP_PASSPHRASE`, or
pipe it in). `decrypt` writes the dump under a temporary name and only gives it its real one once the
whole file has checked out, so a backup that was cut short, damaged or changed never leaves a dump
behind that looks good, and it says which part failed. `--out <name>` chooses the name of the dump and
`--force` replaces one that's there. `info` shows what a file says about itself and needs no passphrase.
The layout of the file is written out in [backup-format.md](backup-format.md), for anyone who wants to
open a backup without this tool.

### Copy the database by hand (Railway)

You need `pg_dump` version 17 or newer on your computer (it comes with PostgreSQL; an older one refuses
a newer server). The database isn't reachable from the internet, so open it for a few minutes:

1. On Railway, open the **db** service, then **Settings → Networking → TCP Proxy**, and add one for
   port `5432`. Railway shows an address and a port, like `something.proxy.rlwy.net:12345`.
2. Open **Variables** and copy `POSTGRES_PASSWORD`.
3. On your computer, run (with your own password, host and port):

   ```bash
   pg_dump "postgres://postgres:PASSWORD@HOST:PORT/postgres" \
     --format=custom --schema=public --schema=auth --schema=ascrivia_private \
     --file=ascrivia-backup.dump
   ```

4. **Remove the TCP proxy** again. While it's on, the database is open to the internet, guarded only
   by its password. Railway counts what the dump sends out as network usage, which for a circle's
   database costs next to nothing.
5. Also copy `JWT_SECRET` from the **ascrivia** service's **Variables**, and keep it with the dump.

Keep the dump and the secret somewhere other than Railway. The dump holds the writing, the images still
in the database and the accounts (with their passwords hashed). It doesn't hold the images and books in
the circle's bucket: for those, use the Backups app (see [Images and books](#images-and-books)).
It doesn't hold the secrets that make the circle's keys, so
without `JWT_SECRET` a restored circle works, but everyone signs in again, and the email key, the
Railway connection and the owner's spare keys have to be set up again.

### Copy the database by hand (Docker)

```bash
docker compose --env-file .env.instance exec -T db \
  pg_dump -U postgres --format=custom --schema=public --schema=auth --schema=ascrivia_private > ascrivia-backup.dump
```

Or stop the circle (`npm run instance -- stop`) and copy the Docker volume `ascrivia_db-data`, along
with `.env.instance`: the database is locked with the secrets in that file, so a backup without it can't
be opened.

### Restoring

Ascrivia doesn't automate restoring, and it's a job for someone comfortable with a terminal. **Try it on
a throwaway circle before you need it.** It works the same for a backup from the Backups app (open it
first, above) and for one you made by hand with `pg_dump`. You need:

- the dump (`.dump`), opened if it came from the Backups app;
- the old circle's **`JWT_SECRET`**, if you have it (see [What's in a backup](#the-backups-app));
- a **new circle** of the same Ascrivia version as the backup or a newer one (it brings the database up to
  date as it starts), made the usual way: **Deploy on Railway** again, or `npm run instance` on a computer
  that has no circle yet. Don't open its address or set it up: the restore replaces whatever is in it.

The restore has to be done as `supabase_admin`, not `postgres`. The sign-in service's tables belong to a
role of their own, and `postgres` isn't allowed to replace them (`must be owner of table`); `supabase_admin`
is the database's superuser and has the same password as `postgres` (`POSTGRES_PASSWORD`). The flags make it
all or nothing: if anything goes wrong it changes nothing and says what.

#### Into a new circle on Railway

You need `pg_restore` version 17 or newer on your computer (it comes with PostgreSQL).

1. Wait until the new project's three services say **Active**. Then stop `ascrivia` and `auth` so nothing
   writes while you restore: open each one, find the running deployment in **Deployments**, and in its
   `⋯` menu choose **Remove**. `db` stays running.
2. On the **db** service, open **Settings → Networking → TCP Proxy** and add one for port `5432`. Railway
   shows an address and a port, like `something.proxy.rlwy.net:12345`. Open **Variables** and copy
   `POSTGRES_PASSWORD`.
3. On your computer, with your own password, host, port and file:

   ```bash
   pg_restore --clean --if-exists --exit-on-error --single-transaction \
     --schema=public --schema=auth --schema=ascrivia_private \
     --dbname="postgres://supabase_admin:PASSWORD@HOST:PORT/postgres" \
     20261030T033000Z.dump
   ```

   It prints nothing when it works. If the password has characters like `@` or `/`, write them as `%40`
   and `%2F`.
4. **Remove the TCP proxy.** While it's on, the database is open to the internet, guarded only by its
   password.
5. On the **ascrivia** service, open **Variables** and set `JWT_SECRET` to the old circle's. (`auth` follows
   it, since its `GOTRUE_JWT_SECRET` refers to that variable.) Then, on `ascrivia` and on `auth`, open
   **Deployments** and press **Redeploy**.
6. Open the new circle's address and sign in with your old account. The writing, the board and everyone's
   accounts are there. People sign in once more on the new address if it isn't the old one.

Without the old `JWT_SECRET`, skip step 5. The restored circle works, but everyone signs in again, and
the email key, the Backups settings, the Railway connection and the owner's spare keys are set up again.
New backups then go to a new folder in your bucket, because the folder's name is made from the secret,
and the images and books from the old circle's bucket don't come back by themselves: their copies are in
the old folder's `files/`, and each opens with the backup tool.

#### Into a new circle with Docker (`npm run instance`)

On the computer that will run it, from a checkout of the repository (the circle's own `pg_restore` is
inside the `db` container, so there's nothing to install):

1. `npm run instance` starts a new, empty circle and writes `.env.instance`. Don't open it.
2. Stop the app and the sign-in service:

   ```bash
   docker compose --env-file .env.instance stop ascrivia auth
   ```

3. Restore the dump into the database, reading it from the file:

   ```bash
   docker compose --env-file .env.instance exec -T db pg_restore \
     -U supabase_admin -d postgres --clean --if-exists --exit-on-error --single-transaction \
     --schema=public --schema=auth --schema=ascrivia_private < 20261030T033000Z.dump
   ```

4. In `.env.instance`, set `JWT_SECRET` to the old circle's (and `APP_URL` to the address the circle will
   have, if it isn't `http://localhost:8080`), then run `npm run instance` again.
5. Open the circle and sign in with your old account.

#### Checking it, and when it doesn't work

`pg_restore --list` on the dump shows what it holds before you restore anything. After a restore, the
circle's own pages are the check: sign in, open a project, open Settings → Apps → Backups.

| What it says | What to do |
| --- | --- |
| `must be owner of table …` | The restore ran as `postgres`. Use `supabase_admin`, as above. |
| `password authentication failed` | The password is `POSTGRES_PASSWORD` of the **new** circle's `db` service, not the old one's. |
| `unsupported version … in file header` | Your `pg_restore` is older than 17. Install PostgreSQL 17's tools, or use the Docker steps, which use the database's own. |
| Anything else | Nothing was changed (`--single-transaction`). Open an [issue](https://github.com/jviars/ascrivia/issues) and say what the restore printed, with the passwords left out. |

## Moving off Railway

Because the circle is a standard Postgres database and a Docker image, it can leave Railway whenever you
like, to Docker on your own computer or any server.

1. Take a copy of the database (a backup from the Backups app, opened, or a `pg_dump` by hand) and keep
   `JWT_SECRET`, as above. Images and books in the circle's bucket come with a backup from the Backups
   app, and the new circle takes them from it as they're opened; a `pg_dump` by hand doesn't hold them.
2. On the new computer, `git clone` the repository and follow *Into a new circle with Docker* under
   [Restoring](#restoring): it starts a new, empty circle, stops the app and the sign-in service, restores
   the dump and sets `JWT_SECRET` and `APP_URL` before starting everything again.
3. Everyone signs in once more at the new address. Email and the Backups settings carry over if you kept
   `JWT_SECRET`; if not, the owner sets them up again.
4. When you've checked everything is there, delete the Railway project (its **Settings → Danger**,
   **Delete Project**) so that Railway stops billing for it. That deletes the circle's writing on
   Railway for good, so only do it once the new one has been checked.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| The address shows a page about starting up, or needing a little help | See [When Ascrivia needs help to start](#when-ascrivia-needs-help-to-start). |
| Railway says the deployment's health check failed | The first start waits for the database, then brings it up to date, and Railway gives it ten minutes. Open the **ascrivia** service's logs, and check that `db` and `auth` are **Active**. A failed update leaves the previous version serving. |
| "Set up your circle" asks for a setup code and you can't find it | See [First run](#first-run) for where it is on Railway, with Docker and anywhere else. On Railway it is the **ascrivia** service's **Variables**, **ASCRIVIA_SETUP_CODE** (press the eye), or the line starting "This circle has no owner yet" in **Deployments → View logs**. With Docker, run `npm run instance` again. |
| "That setup code isn't right" | Check it against the one in Variables or the log. Capitals, spaces and dashes don't matter, and O reads as 0, I and L as 1. If you changed `ASCRIVIA_SETUP_CODE` since you copied the link, use the new code. Ten tries an hour are allowed. |
| An invite link says it can't be used | It may have run out of time or people. Make a new one in Settings → People. |
| "Too many tries" or sign-in pauses | Ten wrong passwords for one email pause it for 15 minutes. Wait, or use a reset link. |
| Emails aren't arriving | In Settings → Apps → Email (Resend), press **Send a test email**. Check the domain says **Verified** in Resend and the key isn't limited to another domain, then look in spam. The free plan sends 100 emails a day. Until email works, copy the links from Settings → People instead. |
| Writing together shows "reconnecting" | A restart or update closes the rooms for a moment, and browsers reconnect on their own. If it stays, check **Replicas** is 1, and, behind your own web server, that WebSockets pass through. |
| Everyone was signed out, or email and Railway stopped working | `JWT_SECRET` changed. Put the old one back on the **ascrivia** service and redeploy. If you have no copy, you have to sign in again, and set up email and the Railway connection again. |
| The circle stopped on Railway | The trial may have ended, or a month on the Free plan used more than its $5. Choose a plan on Railway at once (Usage links to it) and redeploy; a stopped trial's data is deleted 30 days after it ends. Lucy warns the owner and co-owners 7, 3 and 1 days before, once Railway is connected. |
| A disk is nearly full | Make the volume on the `db` service bigger in Railway. Volumes go up to 0.5 GB on the trial and Free plans, 5 GB on Hobby and 1 TB on Pro. |
| Usage says **Connect Railway again** | Railway stopped accepting the connection (it was removed there, or expired). Press the button again. |
| You don't know what version is running | `https://your-address/api/health`, or Settings → About. |

To report a bug, open an [issue](https://github.com/jviars/ascrivia/issues) and leave out anything
private.
