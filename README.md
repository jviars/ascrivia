<p align="center">
  <img src="public/icon.svg" alt="Ascrivia" width="72">
</p>

<h1 align="center">Ascrivia</h1>

<p align="center">
  <strong>A writing and reading app for a small circle of friends, run by the circle.</strong><br>
  Manuscripts, writing together in real time, chapters shared for feedback, a board, sprints and challenges, and a library and e-reader for each other's books and your own EPUBs, PDFs and comics, in one place you own.<br>
  <a href="https://ascrivia.com">ascrivia.com</a> · <a href="https://ascrivia.com/docs/">Docs</a>
</p>

<p align="center">
  <a href="https://railway.com/deploy/ascrivia?referralCode=pQ_v0d"><img src="https://railway.com/button.svg" alt="Deploy on Railway" height="40"></a>
</p>

<p align="center">
  <a href="#what-it-looks-like">What it looks like</a> ·
  <a href="#deploy-on-railway">Deploy on Railway</a> ·
  <a href="#self-host">Self-host</a> ·
  <a href="#whats-inside">What's inside</a> ·
  <a href="#develop">Develop</a> ·
  <a href="docs/deploying.md">Running a circle</a>
</p>

Ascrivia is a place to write, for a handful of friends who want to write together. Each of you has your
own manuscripts, kept private until you share them. Together you have a **circle**: a board to talk on,
sprints to write alongside each other, challenges, and a shelf to put finished chapters on, with a small
orange cat named Lucy who brings the news.

Nobody runs Ascrivia for you, and nobody else holds your writing. One of you, the **owner**, puts it on
their own Railway account (or their own computer) and invites the rest. One deployment is one circle,
built for about three to fifteen friends. Ascrivia is free; whoever runs the circle pays Railway for the
hosting, which comes to a few dollars a month.

## What it looks like

These are screenshots of Ascrivia as it runs, from a demo circle on one computer: Settings is from 0.1.0, and
the rest from 0.1.7. The circle's writers are classic authors, and their books are their own words, from the
public domain: Mary Shelley's Frankenstein, Bram Stoker's Dracula, H. G. Wells's The Time Machine and Thoreau's
Walden.

<p align="center">
  <img src="docs/screenshots/write.webp" alt="The writing room at night: Frankenstein's binder on the left with its letters and chapters, the opening of Chapter V on the page, today's word goal above it, and the Write, Plan, Review and Publish modes along the top" width="100%">
  <br><em>The writing room: your manuscript in a binder, a chapter on the page.</em>
</p>

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/reader-page.webp" alt="The reader on a phone: the first page of Dracula's first chapter, set justified like a printed book, with the book's title above it and the page number below"></td>
    <td width="33%"><img src="docs/screenshots/reader-search.webp" alt="Search in the reader: five matches for Transylvania in Dracula, each with its chapter and the words around it, over the page"></td>
    <td width="33%"><img src="docs/screenshots/reader-settings.webp" alt="Themes and Settings over a dark page: text size, the Paper, Sepia, Night and Theme page colors, three typefaces and page turns"></td>
  </tr>
  <tr>
    <td colspan="3" align="center"><em>Reading on a phone: a chapter set like a printed page, search inside the book, and Themes &amp; Settings.</em></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/desk.webp" alt="The desk: good evening to Mary Shelley, the last lines of Frankenstein where she left off, today's word goal, and her shelf of projects"></td>
    <td width="50%"><img src="docs/screenshots/circle.webp" alt="The circle's board: threads from the writers, the members list with what each is working on, a planned sprint and the circle's pages"></td>
  </tr>
  <tr>
    <td align="center"><em>Your desk: pick up where you left off.</em></td>
    <td align="center"><em>The circle: a board, its members, and sprints to write together.</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/library.webp" alt="The Library: two books to continue reading, then every book in one place, your own EPUB and PDF beside four books the circle's writers have published and a series stacked as one card, with tabs for Reading, Want to read and Finished"></td>
    <td width="50%"><img src="docs/screenshots/book.webp" alt="A published book, Dracula by Bram Stoker: its cover, contents, and a note from a reader in the circle"></td>
  </tr>
  <tr>
    <td align="center"><em>The Library: the circle's books and your own, in one place.</em></td>
    <td align="center"><em>A friend's book, with notes from readers.</em></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/apps.webp" alt="Settings, Apps: email, notifications, automations and chat, each off until the owner turns it on"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><em>Settings → Apps, as the owner sees it: every app is off until you turn it on, and none of them gives anyone's writing to an AI service.</em></td>
  </tr>
</table>

## Deploy on Railway

The quickest way to start a circle, and the one that suits a group without a developer in it.

1. Press **Deploy on Railway** above. Sign in to Railway, or create an account. Railway's free trial is
   enough to try Ascrivia.
2. Press **Deploy**. Railway creates your circle: the Ascrivia app, its database, and the service that
   signs people in. Every password and key is made for you, so there's nothing to fill in.
3. After a few minutes, open the address shown on the **ascrivia** service (it ends in
   `.up.railway.app`). The first start sets up the database, so give it a moment.
4. Set up your circle: name it, add your pen name, email and a password, and agree to the Ascrivia
   Terms. Do this as soon as it opens, before you share the address: the first person to set up a new
   circle becomes its owner.
5. Save your spare keys. Ascrivia shows eight one-time keys once and asks you to download or print
   them. They're how you get back in if you forget your password and the circle can't send email.
   Then your desk shows a **Getting started** list, beginning with how paying for the circle works.
6. Invite your friends from **Settings → People**. Make an invite link, choose how long it lasts and how
   many people can use it, copy it, and send it by text or message. Each friend picks a pen name, an
   email and a password.

If something isn't ready yet, the address shows a page that says what's happening and what to do
(**Ascrivia is starting up**, or **Ascrivia needs a little help to start**), instead of an error.

> [!NOTE]
> **Cost.** Ascrivia is free; the hosting is Railway's, on your own account. Measured on a new circle
> with nobody writing, its three services hold about 0.12 GB of memory (ascrivia 56 MB, db 56 to 66 MB,
> auth 10 MB), roughly $1.20 a month at Railway's $10 per GB-month. Railway's own graphs usually show
> more, so plan on $2 to $3 a month of usage for a quiet circle. Railway's free trial (30 days or $5 of
> credit) covers trying Ascrivia. After that, Railway's Free plan ($5 of usage a month, no card) covers
> a quiet circle: it gives the database 0.5 GB, allows no custom domain, may put the circle to sleep when
> it's quiet, and stops it until the next month if a month uses more than $5. Railway's Hobby plan ($5 a
> month, including $5 of usage) adds your own address, up to 5 GB and a circle that stays on. These are
> Railway's prices as of December 2026. Memory grows when people write together or export a book, so
> check [Railway's pricing](https://railway.com/pricing) for current numbers.
>
> **Settings → Usage** shows the real figure to everyone in the circle: this month so far, where it's
> heading, what each part used, how full the disk is, and what the bill comes to for each writer if you
> chip in. The owner connects Railway there with one press of **Authorize** (or a pasted project
> token), and Ascrivia reads only that one project's usage, never your card or billing. Lucy warns the
> owner and co-owners before the trial ends, the bill goes over the plan, or the disk fills. Railway
> can also stop everything at a spending limit you choose; Usage links to that page and explains the
> catch.

**Email** is optional. Without it, invite links and password reset links are shown for you to copy and
send by text, and nothing pretends to email. Railway blocks outgoing mail servers (SMTP) on its trial,
Free and Hobby plans, so Ascrivia sends through [Resend](https://resend.com)'s web API instead: make a free
Resend account, verify a domain you own, and paste its API key into **Settings → Apps → Email (Resend)**. Ascrivia
sends you a test email first and saves the key only once that has gone through. A Gmail address can't
be the sender, because Resend only sends from a domain you've verified. [docs/deploying.md](docs/deploying.md#email) has the steps.

**Your own web address:** the one Railway gives is long and random. If you own a domain, **Settings →
Web address** walks you through using part of it, like `write.yourdomain.com`: add it to the **ascrivia**
service on Railway (Settings → Networking → Custom Domain), add the DNS records Railway shows, and open
the circle there. The old address keeps working, and each person signs in once more on the new one.

**Updates:** a circle updates itself. When a new version is released, Railway installs it within
several hours without taking the circle down: the new version starts beside the old one, brings the
database up to date, and takes over only once it works. **Settings → About** shows which version you
run, and the service's **Settings → Source → Configure auto updates** turns updates off or pins a
version.

**Backups:** Railway's own volume backups stay in the same Railway project as the circle, so they're
no help if the project or the account is lost. The **Backups** app (Settings → Apps) keeps a copy
elsewhere: every night it copies the whole
circle, locked with a passphrase only you know, to a storage account you own (Backblaze B2, Cloudflare R2,
Amazon S3, Wasabi or any S3-compatible service, usually a few cents a month), and keeps the newest 14.
Every writer can also download any project as a `.ascrivia` file (in the editor's settings, under **Your
projects**, press **Download backup**): the whole project, with its history, story bible, series and
cover, which imports again here or into any other Ascrivia circle as it was. Ask everyone to keep
copies of what matters. [docs/deploying.md](docs/deploying.md#backups-and-restoring) has the steps for setting up
Backups, opening a backup on your own computer and restoring it into a new circle, and says plainly what
a copy does and doesn't hold.

## Self-host

Ascrivia runs anywhere Docker does: your laptop, a home server or a VPS. It's the same three services
the Railway template creates, described in [`docker-compose.yml`](docker-compose.yml).

You need [Docker](https://docs.docker.com/get-docker/) and [Node.js](https://nodejs.org) 22 or newer
(only to make the secrets and start Docker; there's nothing to install).

```bash
git clone https://github.com/jviars/ascrivia.git
cd ascrivia
npm run instance
```

The first run writes `.env.instance` with fresh secrets, builds Ascrivia, starts everything and
prints the address: **http://localhost:8080**, and the link to its setup page. Open the link, set up
your circle and save your spare keys.

> [!IMPORTANT]
> Keep `.env.instance`. The database is locked with the secrets inside it.

```bash
npm run instance -- logs                           # follow what's happening
npm run instance -- stop                           # stop it; everything written is kept
npm run instance                                   # start again, or update after a git pull
docker compose --env-file .env.instance down -v    # delete the circle and everything in it
```

<details>
<summary><strong>On a server with your own domain</strong></summary>

**Settings → Web address** explains the idea; for a server, the steps are:

1. Point a DNS record for your domain (say `write.example.com`) at the server.
2. In `.env.instance`, set `APP_URL=https://write.example.com`, then run `npm run instance` again.
3. Put a web server with HTTPS in front of port 8080, on the same server. With
   [Caddy](https://caddyserver.com), this whole `Caddyfile` gets a certificate and forwards everything
   (Caddy passes each visitor's address on in `X-Forwarded-For`, which Ascrivia's rate limits go by;
   see [docs/deploying.md](docs/deploying.md#visitors-addresses) for other web servers):

   ```
   write.example.com {
     reverse_proxy localhost:8080
   }
   ```

Only the `ascrivia` container is published, and only on the server itself (port `ASCRIVIA_PORT`,
default 8080, on `ASCRIVIA_BIND`, default `127.0.0.1`), so visitors come in through the web server. It
forwards sign-in to the other containers over Docker's private network.

**Backups:** everything is in one Docker volume, `ascrivia_db-data` (the database). The **Backups** app
(Settings → Apps) copies it every night, locked with a passphrase, to storage you own. Or back the volume
up along with `.env.instance`, or take a `pg_dump` (see
[docs/deploying.md](docs/deploying.md#backups-and-restoring), which also has the restore steps).

</details>

<details>
<summary><strong>On Railway, without the template</strong></summary>

[`.railway/railway.ts`](.railway/railway.ts) describes the same circle as Railway Infrastructure as
Code, built from this repository. In an empty Railway project:

```bash
cd .railway && npm install
railway link
railway config apply
```

Then set the two secrets it marks `preserve()` in the dashboard (`JWT_SECRET` on `ascrivia`,
`POSTGRES_PASSWORD` on `db`) and generate a domain for the `ascrivia` service. The comments at the top
of that file say how, and [`deploy/README.md`](deploy/README.md) covers the template itself.

</details>

Everything else is optional and set in the app: email (and the other apps) in **Settings → Apps**, the circle's name and
a note about chipping in under **Settings → Circle**. The few settings that live outside the app, such
as ways back in, are in [Configuration](#configuration).

## What's inside

**Write.** Manuscripts with a binder (with a Trash), pages, notes and research, a series bible, a
timeline of the story's days, a note to yourself for next time, and history you can compare and go back to. Write on
the manuscript's own pages in Print layout, each sheet ending where the PDF's will. Compile to Word, PDF (print-ready, with your book's design)
or EPUB, or to Markdown and plain text. Bring in a Scrivener project, a Word file or RTF.

**Write together, live.** Share a project with anyone in the circle, as someone who can read, comment,
edit or write with you. A co-writer opens it in a writing room and sees friends' carets and words as
they type; an editor's changes arrive as suggestions for you to accept or reject. Every edit is kept in
the circle's database, so a restart loses nothing.

**Ask friends to read.** Readers see your latest saved draft as a book, as it grows, and commenters
leave notes and reactions on the lines. Your notes and research stay yours. Or swap: put a piece up
with what you'd like from a reader, take an offer of someone's piece in return, and read each other's.

**The circle.** A board with threads and replies, sprints to write beside each other, the circle's own
pages, round-robin stories written a passage at a time (each writer sees only the one before theirs),
an activity feed with cheers, and a members list. Everyone in the circle is a friend of
everyone else. The owner and co-owners invite people, remove what shouldn't be there, and can leave a
note across the top of every page.

**The shelf.** Publish a finished book or chapter to the circle's Library as a whole book, an
excerpt or unlisted, with hearts, notes and follows. Following a book brings its new chapters from
Lucy. The Library also holds the EPUBs, PDFs and comics (CBZ) each reader adds, kept to themselves or shared with
the circle, and reads them like a printed page, with a dark mode for night, page turns that curl or slide, pictures in place, search inside a book, highlights, notes and bookmarks of your own, and Listen, which reads a book aloud in a voice made on your device, with a sleep timer and the phone's lock screen. Search, filter and sort it all in one place, see a series as one stack, put books on
shelves of your own, pick up where you left off on any device, and export the lot (a spreadsheet and your files).
Read a book from the shelf together in a book club, at a pace you set, with a thread for each chapter that
opens for each reader once they've read it.

**Keep going.** Word goals, challenges the circle runs together, a submissions tracker, a
year in writing, and keepsakes for showing up. Lucy brings them, and the news, to the writer, and
keeps them company on the desk while they write.

**Make the desk yours.** The Stationer is a free catalogue of looks: themes, companions, atmosphere,
typing sounds, page fonts and profile looks. Everything in it is free for everyone in the circle.

**Look after it.** One **Settings** page holds your account and appearance, the circle's people and
invite links, its name and note, email, an inbox for problems friends report (which never leave the
circle), a guide to using your own web address, what it all costs, and About.

## How it fits together

```
One circle per deployment: a Railway project, or docker compose on your own machine

Browser: React app (desktop and phone layouts)
  └──► ascrivia  (the only public service: server.ts, one Node process)
         ├── the pages, and /api/* (Next.js), acting as the signed-in writer
         ├── writing rooms: WebSockets at /collab/<projectId>, held in this process's memory
         ├── background work every few minutes, and a cost check twice a day on Railway
         ├── database updates, applied each time it starts (/api/health says 503 until done)
         ├── email through Resend, and the Railway connection, if the owner turns them on
         └── forwards sign-in (/auth/v1) to the circle's own service over the private network:
               auth  (Supabase's sign-in service: accounts, passwords, reset links)
               db    (Postgres: your writing, images, rooms and sign-ins, on one volume)
```

The `ascrivia` service reads and writes `db` directly and makes every key from one secret,
`JWT_SECRET`, so a new circle needs nothing copied by hand. A circle runs exactly one copy of it,
because writing rooms live in its memory.

## Configuration

Everything a circle needs is made for it. [`.env.example`](.env.example) lists the settings, and
[docs/deploying.md](docs/deploying.md#settings-and-variables) says what each one does. The ones owners
are likely to want:

| Name | What it does |
| --- | --- |
| `RESEND_API_KEY`, `EMAIL_FROM` | Email through Resend, as a fallback for anything not set in **Settings → Apps → Email (Resend)**. Most circles set it in the app instead. |
| `ASCRIVIA_ADMIN_IDS` | A way back in: accounts that are always owners, even if the owners in the database were lost. |
| `ASCRIVIA_RECOVERY_EMAIL`, `ASCRIVIA_RECOVERY_CODE` | A last resort for an owner with no password and no spare keys. Works once, within an hour of the server starting with them. |
| `APP_URL` | The circle's address. Railway sets it; change it only to put reset links on your own domain. |

On Railway, add them to the **ascrivia** service's **Variables**. With Docker, add them to
`.env.instance`.

## Develop

You need Node 22 (see `.node-version`) and Docker. The quick loop runs the app on your machine against
a circle's database and sign-in service in Docker:

```bash
npm install
npm run dev:stack      # starts the database and sign-in service, and writes .env.local
npm run dev            # the app on http://localhost:3000, restarting on changes
```

Open http://localhost:3000 and set up a circle, as an owner would. `npm run dev:stack -- down` stops
the stack and keeps the database; `npm run dev:stack -- reset` deletes it.

```bash
npm run lint           # ESLint
npm run typecheck      # Next's types, then tsc
npm test               # every check below, in memory, as GitHub runs them on each push
npm run test:postgres  # the database, project, community and usage checks against a real Postgres
npm run build          # next build, then the server (dist/server.mjs)
```

`npm test` runs the editor, compile and save checks, the server, access and usage checks, the Stationer
packs, the circle's rules, the Library, how projects are stored, Scrivener and RTF import, the writing
rooms, and the writing tools (book design, comparing drafts, suggestions and the year in writing).
`npm run test:postgres` needs `TEST_DATABASE_URL`: the database `npm run dev:stack` starts works, and
`scripts/test-database.ts` says how to start another. Never point it at a circle people use. Each suite
also has its own script (`npm run test:community`, `npm run test:collab`, and so on; `package.json`
lists them).

### Repository layout

| Path | What's there |
| --- | --- |
| [`app`](app) | The pages and `/api/*` routes (Next.js App Router) |
| [`components`](components) | The screens, including Settings (`components/settings`) and Usage (`components/usage`) |
| [`lib`](lib) | The app's logic: the editor and compile pipeline, the circle's rules (`lib/community`), project storage (`lib/cloud`), writing together (`lib/collab`), and server-only code (`lib/server`) |
| [`server.ts`](server.ts), [`server`](server) | The Node server in front of Next: sign-in gateway, writing rooms (`server/rooms`), the scheduler and security headers |
| [`supabase/migrations`](supabase/migrations) | The database's tables and functions, applied once each as the server starts |
| [`deploy`](deploy) | The database image and the [Railway template guide](deploy/README.md) |
| [`.railway`](.railway) | The circle as Railway Infrastructure as Code |
| [`scripts`](scripts) | The server build, migrations, `npm run instance` and `dev:stack`, and the test suites |
| [`docs`](docs) | The [guide to running a circle](docs/deploying.md) and the [pack format](docs/creator-packs.md) |

## License

Ascrivia is free and open source under the [GNU Affero General Public License, version 3](LICENSE)
(AGPL-3.0-only), with the additional terms in [NOTICE](NOTICE): no warranty, no responsibility for
your data or for what you do with Ascrivia, and no rights to the Ascrivia name or logo for modified
versions. If you run a modified Ascrivia for other people, the AGPL asks you to offer them its
source code.

Whoever sets up a circle in Ascrivia agrees to the [Ascrivia Terms](TERMS) during setup: they run
Ascrivia on their own accounts and are responsible for their circle's data and its members.

Copyright (C) 2026 Joshua Viars.

## Contributing

Contributions are welcome. Open a pull request against `main`, or an issue first to talk a bigger
change through. [CONTRIBUTING.md](CONTRIBUTING.md) says how to run the checks and what makes a change
easy to take. Bug reports and ideas are welcome as [issues](https://github.com/jviars/ascrivia/issues).
