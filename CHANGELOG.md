# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Changed
- A project downloads as a `.ascrivia` file that holds all of it, so it can be imported into another Ascrivia circle, on another Railway account, and come back as it was. Beside the writing (its pages, binder, notes, research, story bible, collections, settings, book design and writing record, and every page's snapshots) it carries the cover picture, the series the book is in with that series' story bible and the book's place in it, when the draft was marked complete, and the words the project held when it first came into an account. Importing one puts the book back in its series: the same series, one of the writer's with the same name (so a series' books brought into a new circle one by one gather in one series, in their order), or a new one. A part that can't be read or put back just then is named in the notice, and the rest still comes.
- **Download a backup (.ascrivia)** is in the project's **…** menu, **Download backup (.ascrivia)** in Settings → Your projects, and **An Ascrivia backup (.ascrivia)** in Projects → Import, with **Import a backup (.ascrivia)** in the project's menu and on a phone. The import pickers take only `.ascrivia` files, and a file that isn't one says so: "That isn't an Ascrivia project file."
- The README and docs/deploying.md say what a `.ascrivia` file holds, and that it moves a project to another circle.

## [0.1.81] - 2026-12-10

### Added
- Print layout. The sheet of paper in the writing toolbar (or the switch beside the page count, or Settings → Appearance) sets the page you're writing on the PDF manuscript's own sheets, letter size with a desk between them: the same margins, type and spacing, so each sheet ends on the word the PDF's page does, and a scene that starts partway down a page starts there, under the titles the PDF prints above it. Type, select, copy and click across a page end as on one long page; the caret stays in sight as words move onto the next sheet, and a friend typing in the same scene never moves the page you're reading. Blank lines, which the PDF leaves out, fold away too, except the one you're on. In a narrower window the sheets shrink to fit, and where even that's too wide, as on a phone, the page shows as it always has until there's room.

### Changed
- The manuscript PDF sets its type without ligatures (fi, fl), as the page you write on does, so its lines end where Print layout's do. A designed, print-ready book keeps them.
- Lines in the manuscript PDF end where a browser ends them: after a hyphen or a dash as well as between words, and the rest of a word too long for a line shares the next line with the words after it.
- Page lines are for when Print layout is off; with it on, the sheets show where pages end.

## [0.1.8] - 2026-12-09

### Added
- Listen in the e-reader. The headphones above the page read the book aloud from the top of the page you're on, a sentence at a time, lighting the sentence being read and turning the pages and chapters as it goes. Turn to another page and it carries on from there. Previous, next, pause and stop are in its panel, with the voice and the speed.
- A new voice for Listen, in the reader and the writing room: choose Female or Male. It's made on your device, so the words never leave it. The first time, your browser downloads about 14 MB of it from your circle, and the next sentences are made while one is read. The voice comes in the circle's image (about 14 MB more), so the circle never fetches it from anywhere. A browser that can't run it reads with the device's own voice instead.
- Listen in the reader picks up where it stopped. Close the book in the middle of a chapter and come back, and it starts at the sentence it was about to read, on any device the book is in your Library on. Turn to another page first and it reads from the top of that one, as before.
- A sleep timer for Listen in the reader: stop at the end of the chapter, or after 15, 30 or 45 minutes or an hour, always at the end of a sentence. And on a phone, the lock screen and headphones can play, pause and skip a sentence, and show the chapter and book being read.
- Highlights, notes and bookmarks in the Library's books. Select words on the page to highlight them or add a note to them, and bookmark a page to come back to; a bookmarked page wears a ribbon. The bookmark button above the page lists them all in the book's order and goes to each, at any text size. They're kept with the book, so they're on all your devices, only you see them, and the Library's export brings them as highlights.md.
- A note for next time. The sticky note beside a project's name (or "A note for next time…" in its menu on a phone) leaves yourself a line like "Next: the fight in the barn", and it's pinned over the page the next time you open the project, until you're done with it. Each writer's note is their own, in a project written together too.
- A timeline of the story, in Plan beside Index cards and Goals (and in More on a phone). Put each scene on a day of the story, with a time and a name for the moment if you like, and the timeline lays them out in the order they happen, a column a day, saying when days pass between. Each card says where it comes in the story and in the book, in red when the two differ, so a flashback stands out. Days before Day 1 are for what happened before the story starts.
- A moment for The End. Marking a draft complete now fills the screen with "The End.", written out a letter at a time, with the draft's words and the day it was begun, and Lucy, delighted. Read it like a book from there, or go back to the page, and then Lucy brings The End keepsake if it's your first.
- Lucy on the desk. She sits in the corner of the writing room while you write, naps on a book once you've stopped for a few minutes (sooner late at night) and wakes when you type again, peeks over the page during a sprint, and beams when a sprint ends or a goal is met; tap her and she's pleased. In the reader she's asleep in the corner at night and while Listen reads. She only knows that you're typing, never what. Turn her off in Settings → Companion, and she's still for anyone who asks for less motion.
- Book clubs, in the Library. Start one from any book on the circle's shelf: pick the day the first chapter is read by and how many chapters a week, and the circle can join. Each chapter has its own thread, and it opens for each reader only once they've read that far, whether they finished the chapter in the reader or said so, so nobody is spoiled by readers ahead of them; until then they see only how many notes wait there. The one who started a club can take posts down and end it. A club goes with its book, and a reader's posts go with their account.
- Critique swaps, in the circle (from Together, beside the board). Put a piece up with what it is and what you'd like from a reader, and writers offer one of theirs in return. Pick an offer and each piece is shared with the other writer as Can comment, on the project's own share, so they read what it shares; nothing is shared before you pick. Each of you says when your notes are done. Lucy brings an offer, a pick, and finished notes, and the Email notifications app sends them with shares. Blocked writers don't see each other's swaps, and swaps go with an account.
- Round-robin stories, in the circle (from Together, beside the board). Start one with a title, an opening and how many passages it runs to. Anyone in the circle adds the next passage seeing only the one before it, and nobody writes two in a row; if someone else got there first, you see their passage and keep your draft. When the last passage is in, or its starter finishes it early, the whole story is shown with who wrote what, and Lucy tells everyone who wrote in it. Its starter can take it down, and a writer's passages go with their account.

### Changed
- What you take from Lucy is read everywhere. Saying "Thanks, Lucy" (or following her note) now marks it read on the server, so your other devices don't bring it again. And when Ascrivia updates more than once before you see her, she brings only the newest version's note: the older ones are read along with it, on the server too.
- What Ascrivia promises about AI is said the same way everywhere: "No AI writes or changes anyone's words, and no writing is given to an AI service." On About, in Settings → About, in the README and in CONTRIBUTING.md.
- Listen's voice is Female or Male instead of a list of every voice the device has. When it reads with the device's own voice, it's one that reads on the device, never one that sends the text to a company's server to be read (some of Chrome's and Edge's do).
- Ascrivia calls itself a writing and reading app: in the README, in the title and description a browser and a phone's home screen show, on About, and on the Docker image the next release publishes.
- The README says what's new to write and read with: the timeline of the story, a note for next time, Listen in the reader, and Lucy on the desk.
- The README's screenshot of the Library is from 0.1.7: Continue reading, the tabs, your own books beside the circle's and a series stacked as one card.
- The README's screenshots show real books. The demo circle's writers are classic authors (Mary Shelley, Bram Stoker, H. G. Wells, Thoreau, Wilkie Collins and Jane Austen), their books are their own public-domain words, and the writing room, the reader, the desk, the circle's board and a published book are new screenshots from 0.1.7. A long word on a book's cover ("Frankenstein") is set a little smaller rather than broken at the edge.

## [0.1.7] - 2026-12-08

### Added
- The Library bundles a series. Two or more books of one series show as one card, their covers stacked; open it for the series in its order, by number, with any unnumbered books last. An EPUB's series and number come from the book (EPUB 3 or calibre), a comic's from its ComicInfo.xml, and you can set or change them from the ⋯ beside a book you added. A published book in one of its writer's series is bundled with the rest.
- **Export** on the Library downloads Library.zip: library.csv lists every book with its series, status, progress, shelves and dates, and books/ holds the EPUBs, PDFs and comics you added.
- The PDF reader has an Appearance menu (the T) with the page colors and page turns, as the other readers do.
- Search inside a book. In the e-reader, the magnifying glass (or ⌘F / Ctrl+F) finds words anywhere in the book and lists each match with its chapter and the words around it. Choose one to turn to it, marked on the page.

### Changed
- The e-reader reads more like a printed book. Lines run to both edges and break long words, more of them fit a page, and a chapter's heading shows once, centred, even when the book sets its own. The book's title sits above the page and the page number below it.
- Tap the middle of the page for round buttons that float over it, instead of bars: close and contents at the top, with where you are in the chapter between them, and search, the progress slider and **AA** at the bottom. **AA** opens Themes & Settings, a sheet with the text size, the page colors, the typeface and page turns. The text size now goes up and down a step at a time.

### Removed
- The dark mode button (the moon) in the readers' top bars. Night is under Appearance with the other page colors, and the readers still remember it.

### Fixed
- An EPUB added before 0.1.6 shows its pictures. Those versions left a book's pictures out, and the pages that were only a picture (color inserts, a map); now the first time you open one you added, Ascrivia reads its file again and keeps them, and you stay where you were in it. A book someone shared gets them once they open it.

## [0.1.6] - 2026-12-08

### Added
- Pages turn like paper. In the e-reader, the comic reader and the PDF reader, a page curls over as you tap, swipe or press a key, its back showing faintly through. In the e-reader and the comic reader you can drag it over with your finger, and it falls back if you let go early. Choose **Curl**, **Slide** or **None** under Appearance (the comic reader's settings). If your device asks for less motion, pages start without moving. In all three readers a tap in the middle of the page shows or hides the bars, and a tap at either side turns the page.
- Tap the page count at the bottom to switch between pages left in the chapter, pages left in the book, and the page you're on. While the bars are hidden it stays quietly under the page.
- EPUBs keep their pictures. Illustrations sit in the text, as large as the page allows, and a picture on a page of its own (a map, a plate, a light novel's color pages) gets a page of its own.
- Comics and manga. Add a CBZ, or an EPUB whose pages are each a picture, and it opens in a reader made for pictures: each page as large as the screen allows, two side by side on a wide screen held sideways, the cover on its own. Manga turn right to left, as the book says or as you choose for that book. A comic's title, writer and reading direction come from its ComicInfo.xml, and its first page is its cover.

### Fixed
- Escape closes a reader's open panel first, instead of the whole book.

## [0.1.5] - 2026-12-07

### Added
- A dark mode button (the moon) in the top bar of the e-reader and the PDF reader. It turns the page dark, and back to the page you had, and remembers your choice. PDF pages go dark too.
- A reader who hasn't picked a page color yet starts dark when Ascrivia is in dark mode.

### Fixed
- The Library's ⋯ sits beside each book's title instead of over its cover, and EPUB or PDF is marked under the title, so a cover's own lettering is never hidden. Small covers fit their whole title.
- The e-reader's page stops above its bottom bar, so the last line isn't half hidden, and clears the top bar beside a phone's notch.
- The e-reader's panels blur the page behind them, so its words don't show through.

### Removed
- The public-domain classics. The Library holds what the circle publishes and the EPUBs and PDFs readers add, and the app is about 50 MB smaller to download and deploy. Old links to a classic, or to Library → Classics, open the Library.

## [0.1.4] - 2026-12-07

### Added
- Adding a book to the Library shows its progress: when it's being read, how much has been uploaded, and when it's being saved.

### Fixed
- A circle connected to Railway finishes setting up its bucket for images and books. 0.1.2 and 0.1.3 made the bucket for the project but never put it in the circle's environment, so Settings → Usage → Storage said "BucketInstance not found". Ascrivia now puts it there, near the app, and points the app's `FILES_` variables at it the way the template does, so Railway redeploys the app once and its keys are never copied. A circle that already has its bucket keeps using it.

## [0.1.3] - 2026-12-07

### Added
- One Library for every book you can read here: what the circle has published, the classics, your own EPUBs and PDFs, and the ones others shared. Search it, filter it by where a book is from, its format or its genre, and sort it by when it was added or read, its title or its author.
- Mark any book Want to read, Reading or Finished, and see the ones you're partway through under Continue reading. Ascrivia keeps your place on the server, so a book opens at the same page on every device you sign in on, and reaching the end marks it Finished.
- Shelves of your own, for any book from any source: Research for book 2, Comfort reads. Only you see them.
- Edit your own uploads' title, author, genres and cover. An EPUB's own cover comes with it.
- Share an upload with everyone in the circle, once you say you wrote it, it's in the public domain or you're allowed to. The circle's owners can take a shared book down.
- Report a problem can also post the report on Ascrivia's GitHub once it has gone to the circle's owners, and Settings → Inbox has **Post on GitHub** on each problem and error. GitHub opens with the words, the version, the browser and any errors filled in, without names, emails, ids or the circle's address, for the person to check and submit themselves; the circle never posts anything on its own.
- Bug report and feature request forms on GitHub, and **Request a feature** opens the feature request form.

### Changed
- Library → Your books and Library → Classics are now part of the one Library; their old addresses open it with that source chosen.
- Setting up a new circle no longer asks for a setup code: the first person to open it sets it up, so open your circle's address as soon as it's running. `ASCRIVIA_SETUP_CODE` does nothing now and can be deleted.

### Security
- A password reset link only works if this circle made it: its code is signed by the circle, so it can't be found by trying codes, and the sign-in service is never asked about one that isn't.
- Wrong passwords and reset codes are counted for the account as well as for each visitor, so trying from many addresses pauses the account too, whatever spelling of the email is used.
- Getting back in with a spare key is limited for each account too, not only for each visitor.
- A writer can no longer read someone else's book by sending something other than a book's id.
- An editor's saves change the writing but can't remove pages, rename the book or change who only suggests.
- Someone removed from the circle can't make their account again with a sign-in still open, can't do anything else with it, and leaves every writing room they were in, even with a room ticket they already held.
- A writing room hears that the project was saved from the server, never from a browser, and a connection can't fill the room with made-up writers.
- The server reads only so much of any request (a form, a book, an image, an error report), so nobody can fill its memory with one.
- Error reports from people not signed in no longer email the owners, and only so many are kept.

### Fixed
- A picture picked and then cancelled (a cover, an avatar, a banner, a moodboard image) no longer stays stored for good: once it's a week old and nothing in the circle uses it, the housekeeping deletes it, giving the writer back the room.
- A page a co-writer just added kept its text only if you didn't type in the moment before it reached you; now it always does.
- Two servers moving files into the bucket at once (during a redeploy) could lose a file. Now nothing is lost, and a file deleted on its way leaves nothing behind.
- A bucket that refuses a file (its keys were reset on Railway, say) keeps the file in the database until the bucket works again, picks up its new keys by itself, and Settings → Usage → Storage says what's wrong with a button to check it.
- Without a bucket, books are limited to 100 MB together, so they can't fill the database's disk, and adding images is no longer slowed by books.
- One broken challenge or shared book no longer breaks the whole list, and a project can't be saved without its settings.
- A profile change and a suspension made at the same moment both stay.
- An email to a writer is tried again later when the sign-in service doesn't answer, instead of being dropped.
- A chat that stays down holds the circle's news back for an hour at most, then the owner is told.
- A writing room whose note that it was filled didn't get stored still knows it was, so a saved copy never replaces what's in it.
- The checks run the database tests against a real Postgres on every push.

## [0.1.2] - 2026-12-07

### Added
- Library → Your books: add an EPUB or a PDF of your own and read it in the circle, on any device you sign in on. EPUBs open in the e-reader, PDFs page by page, and only you can see them.
- On Railway, images and books are kept in a bucket of the circle's own, made by itself once Railway is connected (or by the template), so they don't fill the database's disk.
- The Backups app copies the bucket's files too, and a restored circle gets them back from the backup as they're opened.

### Changed
- Settings → Usage → Storage shows books, says where images and books are kept, and has a button to make the bucket now.

## [0.1.1] - 2026-12-07

### Changed
- How paying for your circle works has Railway's December 2026 prices: after the trial, Railway's Free plan ($5 of usage a month, no card) covers a quiet circle, and Hobby adds your own address, more room and a circle that stays on.
- Railway's prices in Settings → Usage say when they were checked, with a link to Railway's pricing page for what's current. A circle on the Free plan is warned only when a month is heading past its $5.
- The docs say a stopped trial's data is deleted 30 days after it ends, that Railway blocks mail servers on the Free plan too, and what Railway's own volume backups can and can't do.

## [0.1.0] - 2026-12-06

### Added
- Ascrivia for circles: a writing app for a small circle of friends, run by the circle. One deployment is one circle.
- Set it up on Railway with the one-click template or `.railway/railway.ts`, or anywhere Docker runs with `npm run instance`.

### Changed
- Writing, images and sign-ins live in the circle's own database, on the owner's own account. The README says what's inside, and docs/deploying.md covers running a circle.
- Settings → Apps has an Automations group for Email me and Sunday recap, and every app that works through another says which on its card and page.
